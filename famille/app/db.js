'use strict';
// Stockage SQLite (fichier /data/famille.db, inclus dans les sauvegardes HA).

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data-dev');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'famille.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// ---------- Migrations (une par version de schéma, jamais modifiées après publication) ----------
const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     login TEXT,
     display_name TEXT NOT NULL,
     color TEXT,
     last_seen_version TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     last_seen_at TEXT
   );
   CREATE TABLE feedback (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     type TEXT NOT NULL DEFAULT 'idee',
     priority TEXT NOT NULL DEFAULT 'souhaitable',
     status TEXT NOT NULL DEFAULT 'nouveau',
     description TEXT NOT NULL,
     screen TEXT,
     planned_version TEXT,
     author_id TEXT REFERENCES users(id),
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE feedback_votes (
     feedback_id INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id),
     PRIMARY KEY (feedback_id, user_id)
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);`,

  // 0.2.0 — Courses
  `CREATE TABLE shop_aisles (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE,
     position INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE shop_lists (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     is_template INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0,
     created_by TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE TABLE shop_items (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     list_id INTEGER NOT NULL REFERENCES shop_lists(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     qty TEXT,
     note TEXT,
     aisle_id INTEGER REFERENCES shop_aisles(id) ON DELETE SET NULL,
     checked INTEGER NOT NULL DEFAULT 0,
     checked_at TEXT,
     checked_by TEXT,
     added_by TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX idx_shop_items_list ON shop_items(list_id, checked);
   CREATE TABLE shop_catalog (
     name_key TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     aisle_id INTEGER REFERENCES shop_aisles(id) ON DELETE SET NULL,
     times_added INTEGER NOT NULL DEFAULT 0,
     times_bought INTEGER NOT NULL DEFAULT 0,
     last_added TEXT,
     last_bought TEXT
   );
   INSERT INTO shop_aisles(name, position) VALUES
     ('Fruits et légumes',0),('Boulangerie',1),('Crèmerie',2),('Boucherie et charcuterie',3),('Poissonnerie',4),
     ('Épicerie salée',5),('Épicerie sucrée',6),('Boissons',7),('Surgelés',8),('Hygiène et beauté',9),
     ('Entretien',10),('Bébé',11),('Bricolage',12),('Pharmacie',13),('Autre',14);
   INSERT INTO shop_lists(name, position) VALUES ('Courses',0),('Bricolage',1),('Pharmacie',2);
   INSERT INTO shop_lists(name, is_template, position) VALUES ('Modèle apéro',1,10);`,

  // 0.3.0 — Tâches dynamiques
  `CREATE TABLE chore_categories (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE,
     position INTEGER NOT NULL DEFAULT 0
   );
   INSERT INTO chore_categories(name, position) VALUES
     ('Ménage',0),('Cuisine',1),('Linge',2),('Jardin',3),('Entretien',4),('Bricolage',5),('Administratif',6),('Bébé',7),('Autre',8);
   CREATE TABLE chores (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     title TEXT NOT NULL,
     category_id INTEGER REFERENCES chore_categories(id) ON DELETE SET NULL,
     assignee_id TEXT,
     mode TEXT NOT NULL DEFAULT 'once',
     interval_days INTEGER,
     due_date TEXT,
     duration_min INTEGER NOT NULL DEFAULT 15,
     effort INTEGER NOT NULL DEFAULT 1,
     cond_dry INTEGER NOT NULL DEFAULT 0,
     season_from INTEGER,
     season_to INTEGER,
     notes TEXT,
     parent_id INTEGER REFERENCES chores(id) ON DELETE CASCADE,
     done INTEGER NOT NULL DEFAULT 0,
     last_done_at TEXT,
     last_done_by TEXT,
     snoozed_until TEXT,
     created_by TEXT,
     created_at TEXT NOT NULL DEFAULT (datetime('now'))
   );
   CREATE INDEX idx_chores_parent ON chores(parent_id);
   CREATE TABLE chore_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     chore_id INTEGER REFERENCES chores(id) ON DELETE SET NULL,
     title TEXT NOT NULL,
     user_id TEXT NOT NULL,
     done_at TEXT NOT NULL DEFAULT (datetime('now')),
     minutes INTEGER NOT NULL DEFAULT 0,
     points INTEGER NOT NULL DEFAULT 0,
     prev_due TEXT,
     prev_last_done_at TEXT,
     prev_last_done_by TEXT,
     prev_done INTEGER
   );
   CREATE TABLE chore_prefs (
     chore_id INTEGER NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL,
     pref INTEGER NOT NULL,
     PRIMARY KEY (chore_id, user_id)
   );`,
];

db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
const current = Number(db.prepare("SELECT value FROM meta WHERE key='schema'").get()?.value || 0);
for (let v = current; v < MIGRATIONS.length; v++) {
  db.exec('BEGIN');
  try {
    db.exec(MIGRATIONS[v]);
    db.prepare("INSERT INTO meta(key,value) VALUES('schema',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v + 1));
    db.exec('COMMIT');
    console.log(`Base de données : migration ${v + 1} appliquée`);
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ---------- Utilisateurs ----------
const PALETTE = ['#2f6fdb', '#d9467a', '#2e9e6b', '#e08a1e', '#7a4fd6', '#1f9bb3', '#c2452d', '#6b7a3a'];
const TYPES = ['bug', 'idee', 'changement'];
const PRIORITIES = ['genant', 'souhaitable', 'un_jour'];
const STATUSES = ['nouveau', 'accepte', 'prevu', 'fait', 'abandonne'];

function touchUser(id, login, displayName) {
  const existing = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (existing) {
    db.prepare("UPDATE users SET login=?, last_seen_at=datetime('now') WHERE id=?").run(login, id);
    return { ...existing, login };
  }
  const n = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  db.prepare("INSERT INTO users(id, login, display_name, color, last_seen_at) VALUES(?,?,?,?,datetime('now'))")
    .run(id, login, displayName, PALETTE[n % PALETTE.length]);
  return db.prepare('SELECT * FROM users WHERE id=?').get(id);
}
function updateUser(id, { display_name, color }) {
  if (typeof display_name === 'string' && display_name.trim()) {
    db.prepare('UPDATE users SET display_name=? WHERE id=?').run(display_name.trim().slice(0, 40), id);
  }
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) {
    db.prepare('UPDATE users SET color=? WHERE id=?').run(color, id);
  }
  return db.prepare('SELECT * FROM users WHERE id=?').get(id);
}
function setSeenVersion(id, v) { db.prepare('UPDATE users SET last_seen_version=? WHERE id=?').run(v, id); }
function listUsers() { return db.prepare('SELECT id, display_name, color FROM users ORDER BY created_at').all(); }

// ---------- Retours d'expérience ----------
const FEEDBACK_SELECT = `
  SELECT f.*, u.display_name AS author_name, u.color AS author_color,
    (SELECT COUNT(*) FROM feedback_votes v WHERE v.feedback_id=f.id) AS votes,
    EXISTS(SELECT 1 FROM feedback_votes v WHERE v.feedback_id=f.id AND v.user_id=?) AS my_vote
  FROM feedback f LEFT JOIN users u ON u.id=f.author_id`;
const PRIO_ORDER = "CASE f.priority WHEN 'genant' THEN 0 WHEN 'souhaitable' THEN 1 ELSE 2 END";

function getFeedback(id, userId) { return db.prepare(`${FEEDBACK_SELECT} WHERE f.id=?`).get(userId, id) || null; }
function listFeedback(filter, userId) {
  const where = filter === 'faits' ? "WHERE f.status IN ('fait','abandonne')"
    : filter === 'tous' ? '' : "WHERE f.status NOT IN ('fait','abandonne')";
  return db.prepare(`${FEEDBACK_SELECT} ${where} ORDER BY ${PRIO_ORDER}, votes DESC, f.created_at DESC`).all(userId);
}
function countOpenFeedback() {
  return db.prepare("SELECT COUNT(*) c FROM feedback WHERE status NOT IN ('fait','abandonne')").get().c;
}
function createFeedback(userId, b) {
  const r = db.prepare('INSERT INTO feedback(type, priority, description, screen, author_id) VALUES(?,?,?,?,?)').run(
    TYPES.includes(b.type) ? b.type : 'idee',
    PRIORITIES.includes(b.priority) ? b.priority : 'souhaitable',
    String(b.description).trim().slice(0, 4000),
    b.screen ? String(b.screen).slice(0, 60) : null,
    userId);
  return getFeedback(Number(r.lastInsertRowid), userId);
}
function updateFeedback(id, b, userId) {
  if (!getFeedback(id, userId)) return null;
  const sets = []; const vals = [];
  if (STATUSES.includes(b.status)) { sets.push('status=?'); vals.push(b.status); }
  if (PRIORITIES.includes(b.priority)) { sets.push('priority=?'); vals.push(b.priority); }
  if (TYPES.includes(b.type)) { sets.push('type=?'); vals.push(b.type); }
  if (typeof b.description === 'string' && b.description.trim()) { sets.push('description=?'); vals.push(b.description.trim().slice(0, 4000)); }
  if (b.planned_version !== undefined) { sets.push('planned_version=?'); vals.push(b.planned_version ? String(b.planned_version).slice(0, 20) : null); }
  if (sets.length) {
    db.prepare(`UPDATE feedback SET ${sets.join(', ')}, updated_at=datetime('now') WHERE id=?`).run(...vals, id);
  }
  return getFeedback(id, userId);
}
function toggleVote(id, userId) {
  if (!getFeedback(id, userId)) return null;
  const has = db.prepare('SELECT 1 FROM feedback_votes WHERE feedback_id=? AND user_id=?').get(id, userId);
  if (has) db.prepare('DELETE FROM feedback_votes WHERE feedback_id=? AND user_id=?').run(id, userId);
  else db.prepare('INSERT INTO feedback_votes(feedback_id, user_id) VALUES(?,?)').run(id, userId);
  return getFeedback(id, userId);
}
function deleteFeedback(id) { db.prepare('DELETE FROM feedback WHERE id=?').run(id); }

const LABELS = {
  type: { bug: 'Bug', idee: 'Idée', changement: 'Changement' },
  priority: { genant: 'Gênant', souhaitable: 'Souhaitable', un_jour: 'Un jour' },
  status: { nouveau: 'Nouveau', accepte: 'Accepté', prevu: 'Prévu', fait: 'Fait', abandonne: 'Abandonné' },
};
function frDate(sqlDate) {
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
}
function exportFeedbackText(version) {
  const items = listFeedback('ouverts', '');
  const today = new Date().toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
  const lines = [`Appli Famille v${version} — ${items.length} retour(s) ouvert(s) au ${today}`, ''];
  for (const f of items) {
    const meta = [LABELS.type[f.type], LABELS.priority[f.priority], LABELS.status[f.status]];
    if (f.planned_version) meta.push(`prévu v${f.planned_version}`);
    lines.push(`#${f.id} [${meta.join(' · ')}] écran : ${f.screen || '?'} — ${f.author_name || '?'}, ${frDate(f.created_at)}${f.votes ? ` — ${f.votes} vote(s)` : ''}`);
    lines.push(f.description, '');
  }
  if (!items.length) lines.push('Aucun retour ouvert.');
  return lines.join('\n');
}

// ---------- Export complet ----------
function dumpAll() {
  const out = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    out[name] = db.prepare(`SELECT * FROM "${name}"`).all();
  }
  return out;
}

// ---------- Réglages (clé / valeur JSON) ----------
function getSetting(key, fallback = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
}

function close() { try { db.close(); } catch {} }

module.exports = {
  touchUser, updateUser, setSeenVersion, listUsers,
  listFeedback, countOpenFeedback, createFeedback, updateFeedback, toggleVote, deleteFeedback,
  exportFeedbackText, dumpAll, close, getSetting, setSetting, db,
};
