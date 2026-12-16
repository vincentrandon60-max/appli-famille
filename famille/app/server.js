'use strict';
// Appli Famille — serveur de l'add-on Home Assistant.
// Aucune dépendance externe : HTTP natif + SQLite intégré à Node.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const shop = require('./shop');
const notify = require('./notify');
const chores = require('./chores');
const ha = require('./ha');

const PORT = Number(process.env.PORT || 8099);
const DEV = process.env.DEV === '1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const CHANGELOG = [path.join(__dirname, 'CHANGELOG.md'), path.join(__dirname, '..', 'CHANGELOG.md')].find((f) => fs.existsSync(f));
const VERSION = readVersion();
const INGRESS_IP = '172.30.32.2';
const SUPERVISOR_TOKEN = process.env.SUPERVISOR_TOKEN || '';

function readVersion() {
  try {
    const txt = fs.readFileSync(CHANGELOG, 'utf8');
    const m = txt.match(/^##\s+([0-9][0-9.]*)/m);
    return m ? m[1] : '0.0.0';
  } catch { return '0.0.0'; }
}

// ---------- Temps réel (Server-Sent Events) ----------
const clients = new Set();
function broadcast(topic) {
  const msg = `data: ${JSON.stringify({ topic, at: Date.now() })}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch { /* client parti */ } }
}
setInterval(() => { for (const res of clients) { try { res.write(': ping\n\n'); } catch {} } }, 25000);

// ---------- Utilitaires HTTP ----------
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const data = (typeof body === 'string' || Buffer.isBuffer(body)) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(data);
}
function fail(res, status, message) { send(res, status, { error: message }); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) { reject(new Error('Requête trop grosse')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}

function currentUser(req) {
  const id = req.headers['x-remote-user-id'] || (DEV ? (req.headers['x-dev-user'] || 'dev-vincent') : null);
  if (!id) return null;
  const name = req.headers['x-remote-user-name'] || id;
  let display = req.headers['x-remote-user-display-name'] || name;
  try { display = decodeURIComponent(display); } catch {}
  if (DEV && !req.headers['x-remote-user-display-name']) display = id === 'dev-laura' ? 'Laura' : 'Vincent';
  return db.touchUser(String(id), String(name), String(display));
}

// ---------- Météo depuis Home Assistant ----------
let weatherCache = { at: 0, data: null };
const CONDITIONS = {
  'clear-night': 'Nuit claire', cloudy: 'Nuageux', exceptional: 'Exceptionnel', fog: 'Brouillard',
  hail: 'Grêle', lightning: 'Orage', 'lightning-rainy': 'Orage et pluie', partlycloudy: 'Éclaircies',
  pouring: 'Forte pluie', rainy: 'Pluie', snowy: 'Neige', 'snowy-rainy': 'Pluie et neige',
  sunny: 'Ensoleillé', windy: 'Venteux', 'windy-variant': 'Venteux et nuageux',
};
async function getWeather() {
  if (!SUPERVISOR_TOKEN) return null;
  if (Date.now() - weatherCache.at < 10 * 60 * 1000) return weatherCache.data;
  try {
    const r = await fetch('http://supervisor/core/api/states', {
      headers: { Authorization: `Bearer ${SUPERVISOR_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(String(r.status));
    const states = await r.json();
    const w = states.find((s) => s.entity_id.startsWith('weather.'));
    const outdoor = states.find((s) => /ext[ée]rieur/i.test(s.attributes?.friendly_name || '')
      && s.attributes?.device_class === 'temperature' && !isNaN(parseFloat(s.state)));
    const data = w ? {
      condition: CONDITIONS[w.state] || w.state,
      temperature: w.attributes.temperature,
      unit: w.attributes.temperature_unit || '°C',
      outdoor: outdoor ? { name: outdoor.attributes.friendly_name, value: parseFloat(outdoor.state) } : null,
    } : null;
    weatherCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    console.warn('Météo indisponible :', e.message);
    weatherCache = { at: Date.now() - 8 * 60 * 1000, data: null };
    return null;
  }
}

// ---------- Routes API ----------
const routes = [];
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
}

route('GET', '/api/me', (req, res, user) => {
  const showNews = user.last_seen_version !== VERSION;
  send(res, 200, { user, version: VERSION, showNews });
});
route('PUT', '/api/me', async (req, res, user) => {
  const body = await readBody(req);
  const updated = db.updateUser(user.id, body);
  broadcast('users');
  send(res, 200, { user: updated });
});
route('POST', '/api/me/news-seen', (req, res, user) => {
  db.setSeenVersion(user.id, VERSION);
  send(res, 200, { ok: true });
});
route('GET', '/api/users', (req, res) => send(res, 200, { users: db.listUsers() }));

route('GET', '/api/today', async (req, res, user) => {
  send(res, 200, {
    weather: await getWeather(),
    feedbackOpen: db.countOpenFeedback(),
    shopping: shop.summary(),
    tasks: await myPlan(user.id),
  });
});

route('GET', '/api/feedback', (req, res, user, params, url) => {
  send(res, 200, { items: db.listFeedback(url.searchParams.get('filtre') || 'ouverts', user.id) });
});
route('POST', '/api/feedback', async (req, res, user) => {
  const body = await readBody(req);
  if (!body.description || !String(body.description).trim()) return fail(res, 400, 'La description est vide.');
  const item = db.createFeedback(user.id, body);
  broadcast('feedback');
  send(res, 201, { item });
});
route('PATCH', '/api/feedback/:id', async (req, res, user, p) => {
  const body = await readBody(req);
  const item = db.updateFeedback(Number(p.id), body, user.id);
  if (!item) return fail(res, 404, 'Retour introuvable.');
  broadcast('feedback');
  send(res, 200, { item });
});
route('POST', '/api/feedback/:id/vote', (req, res, user, p) => {
  const item = db.toggleVote(Number(p.id), user.id);
  if (!item) return fail(res, 404, 'Retour introuvable.');
  broadcast('feedback');
  send(res, 200, { item });
});
route('DELETE', '/api/feedback/:id', (req, res, user, p) => {
  db.deleteFeedback(Number(p.id));
  broadcast('feedback');
  send(res, 200, { ok: true });
});
route('GET', '/api/feedback/export', (req, res) => {
  send(res, 200, { text: db.exportFeedbackText(VERSION) });
});

// ---------- Courses ----------
route('GET', '/api/shop/lists', (req, res) => send(res, 200, { lists: shop.listLists(), aisles: shop.listAisles() }));
route('POST', '/api/shop/lists', async (req, res, user) => {
  const list = shop.createList(user.id, await readBody(req));
  broadcast('shop'); send(res, 201, { list });
});
route('PATCH', '/api/shop/lists/:id', async (req, res, user, p) => {
  const list = shop.updateList(Number(p.id), await readBody(req));
  if (!list) return fail(res, 404, 'Liste introuvable.');
  broadcast('shop'); send(res, 200, { list });
});
route('DELETE', '/api/shop/lists/:id', (req, res, user, p) => {
  shop.deleteList(Number(p.id)); broadcast('shop'); send(res, 200, { ok: true });
});
route('GET', '/api/shop/lists/:id/items', (req, res, user, p) => {
  const list = shop.getList(Number(p.id));
  if (!list) return fail(res, 404, 'Liste introuvable.');
  send(res, 200, { list, items: shop.listItems(list.id), suggestions: shop.suggestions(list.id) });
});
route('GET', '/api/shop/lists/:id/suggest', (req, res, user, p, url) => {
  send(res, 200, { suggestions: shop.suggestions(Number(p.id), url.searchParams.get('q') || '') });
});
route('POST', '/api/shop/lists/:id/items', async (req, res, user, p) => {
  const body = await readBody(req);
  const r = shop.addItem(user.id, Number(p.id), body);
  if (!r) return fail(res, 400, 'Article vide ou liste introuvable.');
  const list = shop.getList(Number(p.id));
  if (!r.duplicate && !list.is_template) notify.queueShoppingAdd(user, list, r.item.name);
  broadcast('shop'); send(res, 201, r);
});
route('POST', '/api/shop/lists/:id/clear', (req, res, user, p) => {
  const n = shop.clearChecked(Number(p.id)); broadcast('shop'); send(res, 200, { removed: n });
});
route('POST', '/api/shop/lists/:id/copy-to/:target', (req, res, user, p) => {
  const n = shop.copyList(Number(p.id), Number(p.target), user.id); broadcast('shop'); send(res, 200, { copied: n });
});
route('PATCH', '/api/shop/items/:id', async (req, res, user, p) => {
  const item = shop.updateItem(Number(p.id), await readBody(req), user.id);
  if (!item) return fail(res, 404, 'Article introuvable.');
  broadcast('shop'); send(res, 200, { item });
});
route('DELETE', '/api/shop/items/:id', (req, res, user, p) => {
  shop.deleteItem(Number(p.id)); broadcast('shop'); send(res, 200, { ok: true });
});
route('POST', '/api/shop/aisles/:id/move', async (req, res, user, p) => {
  const { dir } = await readBody(req);
  const aisles = shop.moveAisle(Number(p.id), dir === 'up' ? 'up' : 'down');
  broadcast('shop'); send(res, 200, { aisles });
});

// ---------- Tâches ----------
async function myPlan(userId) {
  const p = await chores.planAll();
  const mine = p.plan[userId] || { items: [], used: 0, capacity: 0 };
  const late = p.overflow.filter((c) => c.status === 'late' && (!c.assignee_id || c.assignee_id === userId)).length;
  return { capacity: mine.capacity, used: mine.used, items: mine.items.map((c) => ({ id: c.id, title: c.title, duration_min: c.duration_min, status: c.status, label: c.label })), overflowLate: late };
}
route('GET', '/api/chores', async (req, res) => {
  const { ctx, chores: list } = await chores.listAll();
  send(res, 200, { chores: list, categories: chores.listCategories(), users: db.listUsers(), today: ctx.today, rain: ctx.rain });
});
route('POST', '/api/chores', async (req, res, user) => {
  const id = chores.create(user.id, await readBody(req));
  if (!id) return fail(res, 400, 'Il faut au moins un nom de tâche.');
  broadcast('chores'); send(res, 201, { chore: await chores.getOne(id) });
});
route('POST', '/api/chores/starters', (req, res, user) => {
  const n = chores.addStarters(user.id); broadcast('chores'); send(res, 200, { added: n });
});
route('GET', '/api/chores/plan', async (req, res) => send(res, 200, await chores.planAll()));
route('GET', '/api/chores/balance', (req, res) => send(res, 200, chores.balance()));
route('POST', '/api/chores/log/:id/undo', (req, res, user, p) => {
  if (!chores.undo(Number(p.id))) return fail(res, 404, 'Rien à annuler.');
  broadcast('chores'); send(res, 200, { ok: true });
});
route('GET', '/api/chores/:id', async (req, res, user, p) => {
  const c = await chores.getOne(Number(p.id));
  c ? send(res, 200, { chore: c }) : fail(res, 404, 'Tâche introuvable.');
});
route('PATCH', '/api/chores/:id', async (req, res, user, p) => {
  if (!chores.update(Number(p.id), await readBody(req))) return fail(res, 404, 'Tâche introuvable.');
  broadcast('chores'); send(res, 200, { chore: await chores.getOne(Number(p.id)) });
});
route('DELETE', '/api/chores/:id', (req, res, user, p) => { chores.remove(Number(p.id)); broadcast('chores'); send(res, 200, { ok: true }); });
route('POST', '/api/chores/:id/done', (req, res, user, p) => {
  const logId = chores.complete(Number(p.id), user.id);
  if (!logId) return fail(res, 404, 'Tâche introuvable.');
  broadcast('chores'); send(res, 200, { log_id: logId });
});
route('POST', '/api/chores/:id/snooze', async (req, res, user, p) => {
  const { days } = await readBody(req);
  chores.snooze(Number(p.id), Number(days) || 1); broadcast('chores'); send(res, 200, { ok: true });
});
route('PUT', '/api/chores/:id/pref', async (req, res, user, p) => {
  const { pref } = await readBody(req);
  chores.setPref(Number(p.id), user.id, pref); broadcast('chores'); send(res, 200, { ok: true });
});
route('GET', '/api/me/availability', (req, res, user) => {
  const d = ha.today();
  send(res, 200, { week: chores.availability(user.id), today: chores.minutesToday(user.id, d) });
});
route('PUT', '/api/me/availability', async (req, res, user) => {
  const b = await readBody(req);
  if (Array.isArray(b.week)) chores.setAvailability(user.id, b.week);
  if (b.today !== undefined) chores.setMinutesToday(user.id, ha.today(), b.today);
  broadcast('chores');
  send(res, 200, { week: chores.availability(user.id), today: chores.minutesToday(user.id, ha.today()) });
});

// Résumé du matin : une notification par personne, à l'heure qu'elle a choisie
async function morningTick() {
  const now = ha.nowHM(); const d = ha.today();
  for (const u of db.listUsers()) {
    const pr = notify.prefs(u.id);
    if (!pr.service || !pr.morning || now < pr.morning) continue;
    if (db.getSetting('morning_sent:' + u.id) === d) continue;
    db.setSetting('morning_sent:' + u.id, d);
    try {
      const p = await myPlan(u.id);
      if (!p.items.length && !p.overflowLate) continue;
      const names = p.items.slice(0, 5).map((c) => c.title).join(', ');
      const msg = p.items.length ? `${p.items.length} tâche${p.items.length > 1 ? 's' : ''} (${p.used} min) : ${names}` : 'Rien de prévu pour vous aujourd\'hui.';
      await notify.send(pr.service, 'Aujourd\'hui à la maison', msg + (p.overflowLate ? ` — ${p.overflowLate} en retard sans créneau` : ''));
    } catch (e) { console.warn('Résumé du matin :', e.message); }
  }
}
setInterval(morningTick, 60 * 1000).unref();

// ---------- Notifications ----------
route('GET', '/api/me/notify', async (req, res, user) => {
  send(res, 200, { prefs: notify.prefs(user.id), services: await notify.listNotifyServices() });
});
route('PUT', '/api/me/notify', async (req, res, user) => {
  const b = await readBody(req);
  if (b.morning !== undefined) db.setSetting('morning_sent:' + user.id, null);
  send(res, 200, { prefs: notify.setPrefs(user.id, b) });
});
route('POST', '/api/me/notify/test', async (req, res, user) => {
  const pr = notify.prefs(user.id);
  if (!pr.service) return fail(res, 400, 'Choisissez d\'abord votre téléphone.');
  const ok = await notify.send(pr.service, 'Appli Famille', 'Test réussi : les notifications fonctionnent.');
  ok ? send(res, 200, { ok }) : fail(res, 502, 'Home Assistant n\'a pas pu envoyer la notification.');
});

route('GET', '/api/changelog', (req, res) => {
  let txt = '';
  try { txt = fs.readFileSync(CHANGELOG, 'utf8'); } catch {}
  send(res, 200, { text: txt, version: VERSION });
});

route('GET', '/api/export', (req, res) => {
  const day = new Date().toISOString().slice(0, 10);
  send(res, 200, JSON.stringify({ app: 'appli-famille', version: VERSION, exportedAt: new Date().toISOString(), data: db.dumpAll() }, null, 2),
    'application/json; charset=utf-8', { 'Content-Disposition': `attachment; filename="famille-export-${day}.json"` });
});

route('GET', '/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 5000\n\n');
  clients.add(res);
  req.on('close', () => clients.delete(res));
});

// ---------- Fichiers statiques ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return fail(res, 403, 'Interdit');
  fs.readFile(file, (err, data) => {
    if (err) return fail(res, 404, 'Introuvable');
    send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
  });
}

// ---------- Serveur ----------
const server = http.createServer(async (req, res) => {
  try {
    const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
    if (!DEV && ip !== INGRESS_IP) return fail(res, 403, 'Accès uniquement via Home Assistant');

    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);

    const user = currentUser(req);
    if (!user) return fail(res, 401, 'Utilisateur Home Assistant inconnu');

    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return await r.handler(req, res, user, params, url);
    }
    fail(res, 404, 'Route inconnue');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) fail(res, 500, e.message || 'Erreur interne');
  }
});

server.listen(PORT, () => console.log(`Appli Famille ${VERSION} prête sur le port ${PORT}${DEV ? ' (mode dev)' : ''}`));

function stop() {
  console.log('Arrêt propre…');
  for (const res of clients) { try { res.end(); } catch {} }
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => { db.close(); process.exit(0); }, 3000).unref();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
