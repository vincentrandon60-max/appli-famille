'use strict';
// Tâches dynamiques : récurrences, urgence, saisons, météo, plan du jour, répartition.

const dbm = require('./db');
const { db } = dbm;
const ha = require('./ha');

const MODES = ['once', 'fixed', 'flex', 'float'];
const EFFORT_FACTOR = { 1: 1, 2: 1.5, 3: 2 };
const DEFAULT_AVAIL = [30, 30, 30, 30, 30, 120, 120]; // minutes par jour, lundi → dimanche
const MONTHS = ['janv.', 'févr.', 'mars', 'avril', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

// ---------- Lecture ----------
const SELECT = `SELECT c.*, cat.name AS category_name, cat.position AS category_pos,
    u.display_name AS assignee_name, u.color AS assignee_color,
    lu.display_name AS last_done_name,
    (SELECT COUNT(*) FROM chores k WHERE k.parent_id=c.id) AS children,
    (SELECT COUNT(*) FROM chores k WHERE k.parent_id=c.id AND k.done=1) AS children_done
  FROM chores c LEFT JOIN chore_categories cat ON cat.id=c.category_id
  LEFT JOIN users u ON u.id=c.assignee_id LEFT JOIN users lu ON lu.id=c.last_done_by`;

function listCategories() { return db.prepare('SELECT * FROM chore_categories ORDER BY position, id').all(); }
function getRaw(id) { return db.prepare(`${SELECT} WHERE c.id=?`).get(id) || null; }
function prefsOf(choreId) {
  const out = {};
  for (const r of db.prepare('SELECT user_id, pref FROM chore_prefs WHERE chore_id=?').all(choreId)) out[r.user_id] = r.pref;
  return out;
}

function inSeason(c, d) {
  if (!c.season_from || !c.season_to) return true;
  const m = ha.month(d);
  return c.season_from <= c.season_to ? (m >= c.season_from && m <= c.season_to) : (m >= c.season_from || m <= c.season_to);
}

// Calcule l'échéance, l'urgence (0 = vient d'être fait, 1 = à faire aujourd'hui, >1 = en retard) et un libellé
function compute(c, ctx) {
  const d = ctx.today;
  const out = { ...c, next_due: null, urgency: 0, status: 'ok', label: '', blocked: null, prefs: prefsOf(c.id) };
  if (c.done) return { ...out, status: 'done', label: 'Fait' };
  const interval = Math.max(1, c.interval_days || 7);
  const lastDone = ha.localDate(c.last_done_at);

  if (c.mode === 'once') {
    out.next_due = c.due_date || null;
    if (!out.next_due) { out.urgency = 0.7; out.label = 'Quand vous pouvez'; }
    else {
      const left = ha.diffDays(out.next_due, d);
      out.urgency = 1 - left / 7;
    }
  } else {
    if (c.mode === 'fixed') out.next_due = c.due_date || d;
    else if (lastDone && !(c.due_date && c.due_date > lastDone)) out.next_due = ha.addDays(lastDone, interval);
    else out.next_due = c.due_date || d; // jamais faite, ou date choisie à la main après la dernière fois
    const start = ha.addDays(out.next_due, -interval);
    out.urgency = ha.diffDays(d, start) / interval;
  }
  if (c.mode === 'float') out.urgency = out.urgency / 1.5; // « environ » : moins pressant, en retard à +50 %
  const left = out.next_due ? ha.diffDays(out.next_due, d) : null;
  if (left !== null) {
    out.label = left === 0 ? "Aujourd'hui" : left === 1 ? 'Demain' : left > 1 ? `Dans ${left} j` : `En retard de ${-left} j`;
    if (c.mode === 'float' && left < 0 && out.urgency < 1) out.label = 'À faire bientôt';
  }
  out.status = out.urgency >= 1 && left !== null && left < 0 ? 'late' : out.urgency >= 0.75 ? 'soon' : 'ok';
  if (c.mode === 'once' && !c.due_date) out.status = 'ok';

  if (!inSeason(c, d)) {
    out.status = 'season'; out.urgency = 0;
    out.label = `Hors saison (${MONTHS[c.season_from - 1]} → ${MONTHS[c.season_to - 1]})`;
  } else if (c.snoozed_until && c.snoozed_until > d) {
    out.status = 'snoozed'; out.label = `Reporté au ${frDay(c.snoozed_until)}`;
  } else if (c.cond_dry && ctx.rain) {
    out.blocked = 'Pluie prévue aujourd\'hui';
  }
  return out;
}
function frDay(d) { return `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`; }

async function context() {
  return { today: ha.today(), rain: await ha.rainToday() };
}
async function listAll() {
  const ctx = await context();
  const rows = db.prepare(`${SELECT} ORDER BY c.done, cat.position, c.title`).all().map((c) => compute(c, ctx));
  return { ctx, chores: rows };
}
async function getOne(id) {
  const ctx = await context();
  const c = getRaw(id);
  if (!c) return null;
  const subs = db.prepare(`${SELECT} WHERE c.parent_id=? ORDER BY c.done, c.id`).all(id).map((x) => compute(x, ctx));
  return { ...compute(c, ctx), subtasks: subs };
}

// ---------- Écriture ----------
function clean(b) {
  const v = {};
  if (typeof b.title === 'string') v.title = b.title.trim().slice(0, 100);
  if (b.category_id !== undefined) v.category_id = b.category_id ? Number(b.category_id) : null;
  if (b.assignee_id !== undefined) v.assignee_id = b.assignee_id || null;
  if (MODES.includes(b.mode)) v.mode = b.mode;
  if (b.interval_days !== undefined) v.interval_days = b.interval_days ? Math.max(1, Math.min(3650, Number(b.interval_days))) : null;
  if (b.due_date !== undefined) v.due_date = /^\d{4}-\d{2}-\d{2}$/.test(b.due_date || '') ? b.due_date : null;
  if (b.duration_min !== undefined) v.duration_min = Math.max(1, Math.min(600, Number(b.duration_min) || 15));
  if (b.effort !== undefined) v.effort = [1, 2, 3].includes(Number(b.effort)) ? Number(b.effort) : 1;
  if (b.cond_dry !== undefined) v.cond_dry = b.cond_dry ? 1 : 0;
  if (b.season_from !== undefined) v.season_from = b.season_from ? Number(b.season_from) : null;
  if (b.season_to !== undefined) v.season_to = b.season_to ? Number(b.season_to) : null;
  if (b.notes !== undefined) v.notes = b.notes ? String(b.notes).slice(0, 1000) : null;
  if (b.parent_id !== undefined) v.parent_id = b.parent_id ? Number(b.parent_id) : null;
  return v;
}
function create(userId, b) {
  const v = clean(b);
  if (!v.title) return null;
  if (!v.mode) v.mode = 'once';
  if (v.mode !== 'once' && !v.interval_days) v.interval_days = 7;
  if (v.mode === 'fixed' && !v.due_date) v.due_date = ha.today();
  const keys = Object.keys(v);
  const r = db.prepare(`INSERT INTO chores(${keys.join(',')}, created_by) VALUES(${keys.map(() => '?').join(',')}, ?)`)
    .run(...keys.map((k) => v[k]), userId);
  return Number(r.lastInsertRowid);
}
function update(id, b) {
  if (!getRaw(id)) return false;
  const v = clean(b);
  if (b.done !== undefined) v.done = b.done ? 1 : 0;
  if (b.snoozed_until !== undefined) v.snoozed_until = b.snoozed_until || null;
  const keys = Object.keys(v);
  if (keys.length) db.prepare(`UPDATE chores SET ${keys.map((k) => k + '=?').join(', ')} WHERE id=?`).run(...keys.map((k) => v[k]), id);
  return true;
}
function remove(id) { db.prepare('DELETE FROM chores WHERE id=?').run(id); }
function setPref(choreId, userId, pref) {
  const p = Number(pref);
  if (!p) db.prepare('DELETE FROM chore_prefs WHERE chore_id=? AND user_id=?').run(choreId, userId);
  else db.prepare('INSERT INTO chore_prefs(chore_id,user_id,pref) VALUES(?,?,?) ON CONFLICT DO UPDATE SET pref=excluded.pref').run(choreId, userId, p > 0 ? 1 : -1);
}

function pointsFor(c) { return Math.round((c.duration_min || 15) * (EFFORT_FACTOR[c.effort] || 1)); }

function complete(id, userId) {
  const c = getRaw(id);
  if (!c) return null;
  const d = ha.today();
  const r = db.prepare(`INSERT INTO chore_log(chore_id, title, user_id, minutes, points, prev_due, prev_last_done_at, prev_last_done_by, prev_done)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id, c.title, userId, c.duration_min, pointsFor(c), c.due_date, c.last_done_at, c.last_done_by, c.done);
  if (c.mode === 'once') {
    db.prepare("UPDATE chores SET done=1, last_done_at=datetime('now'), last_done_by=?, snoozed_until=NULL WHERE id=?").run(userId, id);
  } else if (c.mode === 'fixed') {
    let due = c.due_date || d;
    const step = Math.max(1, c.interval_days || 7);
    // fait la veille de l'échéance, ou en retard : on passe à la suivante
    while (due <= ha.addDays(d, 1)) due = ha.addDays(due, step);
    db.prepare("UPDATE chores SET due_date=?, last_done_at=datetime('now'), last_done_by=?, snoozed_until=NULL WHERE id=?").run(due, userId, id);
  } else {
    db.prepare("UPDATE chores SET due_date=NULL, last_done_at=datetime('now'), last_done_by=?, snoozed_until=NULL WHERE id=?").run(userId, id);
  }
  return Number(r.lastInsertRowid);
}
function undo(logId) {
  const l = db.prepare('SELECT * FROM chore_log WHERE id=?').get(logId);
  if (!l) return false;
  if (l.chore_id) {
    db.prepare('UPDATE chores SET due_date=?, last_done_at=?, last_done_by=?, done=? WHERE id=?')
      .run(l.prev_due, l.prev_last_done_at, l.prev_last_done_by, l.prev_done || 0, l.chore_id);
  }
  db.prepare('DELETE FROM chore_log WHERE id=?').run(logId);
  return true;
}
function snooze(id, days = 1) {
  db.prepare('UPDATE chores SET snoozed_until=? WHERE id=?').run(ha.addDays(ha.today(), Math.max(1, days)), id);
}

// ---------- Temps disponible ----------
function availability(userId) {
  const a = dbm.getSetting('avail:' + userId, null);
  return Array.isArray(a) && a.length === 7 ? a.map((x) => Math.max(0, Number(x) || 0)) : DEFAULT_AVAIL.slice();
}
function setAvailability(userId, arr) {
  if (!Array.isArray(arr) || arr.length !== 7) return availability(userId);
  dbm.setSetting('avail:' + userId, arr.map((x) => Math.max(0, Math.min(1440, Number(x) || 0))));
  return availability(userId);
}
function minutesToday(userId, d) {
  const o = dbm.getSetting(`avail_day:${userId}:${d}`, null);
  return o !== null ? Number(o) : availability(userId)[ha.weekday(d)];
}
function setMinutesToday(userId, d, minutes) { dbm.setSetting(`avail_day:${userId}:${d}`, Math.max(0, Math.min(1440, Number(minutes) || 0))); }

// ---------- Points et équilibre ----------
function mondayOf(d) { return ha.addDays(d, -ha.weekday(d)); }
function balance() {
  const d = ha.today();
  const users = dbm.listUsers();
  const sum = (from) => {
    const out = {};
    for (const u of users) out[u.id] = 0;
    for (const r of db.prepare('SELECT user_id, done_at, points FROM chore_log').all()) {
      if (ha.localDate(r.done_at) >= from && out[r.user_id] !== undefined) out[r.user_id] += r.points;
    }
    return out;
  };
  const history = db.prepare(`SELECT l.*, u.display_name AS user_name, u.color AS user_color FROM chore_log l
    LEFT JOIN users u ON u.id=l.user_id ORDER BY l.done_at DESC LIMIT 30`).all();
  return { users, week: sum(mondayOf(d)), month: sum(d.slice(0, 8) + '01'), history };
}

// ---------- Plan du jour ----------
async function planAll() {
  const { ctx, chores } = await listAll();
  const users = dbm.listUsers();
  const bal = balance();
  const doneToday = new Set(db.prepare('SELECT chore_id, done_at FROM chore_log').all()
    .filter((r) => ha.localDate(r.done_at) === ctx.today).map((r) => r.chore_id));
  const plan = {};
  for (const u of users) plan[u.id] = { capacity: minutesToday(u.id, ctx.today), used: 0, items: [] };

  const parentsWithKids = new Set(chores.filter((c) => c.children > 0).map((c) => c.id));
  const candidates = chores.filter((c) => !c.done && !parentsWithKids.has(c.id) && !doneToday.has(c.id)
    && !['season', 'snoozed', 'done'].includes(c.status) && !c.blocked && c.urgency >= 0.7)
    // les plus urgentes d'abord ; à urgence égale, les plus courtes (on en case plus)
    .sort((a, b) => (Math.round(b.urgency * 10) - Math.round(a.urgency * 10)) || (a.duration_min - b.duration_min));
  const overflow = [];
  for (const c of candidates) {
    const owners = c.assignee_id && plan[c.assignee_id] ? [c.assignee_id] : Object.keys(plan);
    const scored = owners.map((uid) => {
      const p = plan[uid];
      const pref = c.prefs[uid] || 0;
      // moins de points cette semaine = prioritaire ; préférences : aime -30, n'aime pas +60
      return { uid, fits: p.used + c.duration_min <= p.capacity, score: (bal.week[uid] || 0) + p.used - pref * (pref > 0 ? 30 : 60) };
    }).filter((s) => s.fits).sort((a, b) => a.score - b.score);
    if (!scored.length) { overflow.push(c); continue; }
    const p = plan[scored[0].uid];
    p.items.push(c); p.used += c.duration_min;
  }
  const blocked = chores.filter((c) => c.blocked && !c.done && c.urgency >= 0.7);
  return { ctx, users, plan, overflow, blocked, count: chores.length, balance: { week: bal.week, month: bal.month } };
}

// ---------- Tâches de départ ----------
const STARTERS = [
  ['Passer l\'aspirateur', 'Ménage', 'flex', 7, 30, 2],
  ['Laver les sols', 'Ménage', 'flex', 14, 30, 2],
  ['Nettoyer la salle de bain', 'Ménage', 'flex', 7, 30, 2],
  ['Nettoyer les WC', 'Ménage', 'flex', 7, 10, 2],
  ['Changer les draps', 'Linge', 'flex', 14, 15, 1],
  ['Lancer une lessive', 'Linge', 'flex', 3, 10, 1],
  ['Sortir les poubelles', 'Ménage', 'fixed', 7, 5, 1],
  ['Nettoyer le frigo', 'Cuisine', 'float', 30, 20, 1],
  ['Détartrer la bouilloire et la machine à café', 'Cuisine', 'float', 60, 10, 1],
  ['Nettoyer les vitres', 'Ménage', 'float', 45, 45, 2],
  ['Arroser les plantes d\'intérieur', 'Jardin', 'flex', 7, 10, 1],
  ['Tondre la pelouse', 'Jardin', 'flex', 10, 45, 3, { dry: 1, from: 4, to: 10 }],
  ['Purger les radiateurs', 'Entretien', 'float', 365, 30, 1, { from: 10, to: 11 }],
  ['Nettoyer la grille de la hotte', 'Entretien', 'float', 60, 15, 1],
];
function addStarters(userId) {
  const cats = Object.fromEntries(listCategories().map((c) => [c.name, c.id]));
  const exists = new Set(db.prepare('SELECT lower(title) t FROM chores').all().map((r) => r.t));
  let n = 0;
  const d = ha.today();
  STARTERS.forEach(([title, cat, mode, interval, dur, effort, opt = {}], k) => {
    if (exists.has(title.toLowerCase())) return;
    // on étale les premières échéances pour ne pas tout avoir le même jour
    const offset = Math.min(interval - 1, (k * 2) % Math.max(1, Math.min(interval, 10)));
    create(userId, { title, category_id: cats[cat], mode, interval_days: interval, duration_min: dur, effort,
      cond_dry: opt.dry || 0, season_from: opt.from, season_to: opt.to, due_date: ha.addDays(d, offset) });
    n++;
  });
  return n;
}

module.exports = {
  listCategories, listAll, getOne, create, update, remove, setPref, complete, undo, snooze,
  availability, setAvailability, minutesToday, setMinutesToday, balance, planAll, addStarters, pointsFor,
};
