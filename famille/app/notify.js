'use strict';
// Notifications via Home Assistant (services notify.mobile_app_*), regroupées pour ne pas spammer.

const db = require('./db');
const TOKEN = process.env.SUPERVISOR_TOKEN || '';
const HA = 'http://supervisor/core/api';
const DELAY_MS = 90 * 1000; // on attend 1 min 30 pour regrouper les ajouts

async function haFetch(path, opts = {}) {
  const r = await fetch(HA + path, {
    ...opts,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HA ${r.status}`);
  return r.json().catch(() => ({}));
}

async function listNotifyServices() {
  if (!TOKEN) return [];
  try {
    const all = await haFetch('/services');
    const n = all.find((d) => d.domain === 'notify');
    return n ? Object.keys(n.services).filter((s) => s.startsWith('mobile_app_')).sort() : [];
  } catch (e) { console.warn('Services de notification indisponibles :', e.message); return []; }
}

function prefs(userId) {
  return { service: null, shopping: true, morning: null, ...db.getSetting('notify:' + userId, {}) };
}
function setPrefs(userId, p) {
  const cur = prefs(userId);
  if (p.service !== undefined) cur.service = p.service ? String(p.service).replace(/[^a-z0-9_]/gi, '') : null;
  if (p.shopping !== undefined) cur.shopping = !!p.shopping;
  if (p.morning !== undefined) cur.morning = /^\d{2}:\d{2}$/.test(p.morning || '') ? p.morning : null;
  db.setSetting('notify:' + userId, cur);
  return cur;
}

async function send(service, title, message) {
  if (!TOKEN || !service) return false;
  try { await haFetch('/services/notify/' + service, { method: 'POST', body: JSON.stringify({ title, message }) }); return true; }
  catch (e) { console.warn('Notification non envoyée :', e.message); return false; }
}

// ---------- Regroupement des ajouts de courses ----------
const pending = new Map(); // clé auteur|liste → { names, listName, authorId, authorName, timer }
function queueShoppingAdd(author, list, itemName) {
  const key = author.id + '|' + list.id;
  let p = pending.get(key);
  if (!p) {
    p = { names: [], listName: list.name, authorId: author.id, authorName: author.display_name };
    p.timer = setTimeout(() => flush(key), DELAY_MS);
    pending.set(key, p);
  }
  if (!p.names.includes(itemName)) p.names.push(itemName);
}
async function flush(key) {
  const p = pending.get(key);
  pending.delete(key);
  if (!p || !p.names.length) return;
  const shown = p.names.slice(0, 6).join(', ') + (p.names.length > 6 ? `… (+${p.names.length - 6})` : '');
  const title = `${p.listName} : ${p.names.length} article${p.names.length > 1 ? 's' : ''} ajouté${p.names.length > 1 ? 's' : ''}`;
  for (const u of db.listUsers()) {
    if (u.id === p.authorId) continue;
    const pr = prefs(u.id);
    if (pr.shopping && pr.service) await send(pr.service, title, `${p.authorName} a ajouté : ${shown}`);
  }
}

module.exports = { listNotifyServices, prefs, setPrefs, send, queueShoppingAdd };
