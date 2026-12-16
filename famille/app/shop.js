'use strict';
// Module Courses : listes, rayons, articles, catalogue (suggestions + rayon appris).

const { db } = require('./db');

// ---------- Classement automatique par rayon ----------
const AISLE_KEYWORDS = {
  'Fruits et légumes': 'pomme poire banane orange citron clementine mandarine kiwi raisin fraise framboise myrtille cerise peche abricot prune ananas mangue melon pasteque avocat tomate salade laitue mache roquette epinard carotte poireau oignon echalote ail pomme-de-terre patate courgette aubergine poivron concombre radis chou brocoli chou-fleur haricot petit-pois champignon celeri fenouil navet betterave potiron butternut courge persil basilic ciboulette coriandre menthe thym gingembre legume fruit',
  'Boulangerie': 'pain baguette brioche croissant viennoiserie pain-de-mie biscotte tortilla wrap',
  'Crèmerie': 'lait beurre creme yaourt yogourt fromage emmental comte gruyere mozzarella parmesan feta chevre camembert raclette oeuf oeufs skyr fromage-blanc petit-suisse margarine',
  'Boucherie et charcuterie': 'viande poulet dinde boeuf steak hache porc veau agneau saucisse merguez jambon lardon bacon chorizo saucisson pate rillettes knack cordon-bleu escalope roti',
  'Poissonnerie': 'poisson saumon thon cabillaud colin crevette moule surimi truite sardine maquereau',
  'Épicerie salée': 'pates riz semoule quinoa lentille pois-chiche farine huile vinaigre sel poivre epice moutarde ketchup mayonnaise sauce bouillon conserve soupe chips cacahuete olive cornichon thon-boite mais',
  'Épicerie sucrée': 'sucre chocolat cafe the tisane confiture miel nutella pate-a-tartiner biscuit gateau cereale muesli compote levure cacao bonbon sirop',
  'Boissons': 'eau jus soda coca biere vin cidre limonade lait-vegetal',
  'Surgelés': 'surgele glace frite pizza-surgelee legumes-surgeles poisson-pane',
  'Hygiène et beauté': 'shampoing gel-douche savon dentifrice brosse-a-dents deodorant coton mouchoir rasoir creme-solaire',
  'Entretien': 'lessive adoucissant liquide-vaisselle eponge sac-poubelle essuie-tout papier-toilette pq javel nettoyant pastille-lave-vaisselle film-alimentaire aluminium',
  'Bébé': 'couche lingette lait-bebe biberon tetine pot-bebe liniment',
  'Bricolage': 'vis cheville clou boulon ecrou peinture pinceau rouleau scotch adhesif ruban ampoule pile colle joint silicone foret meche mastic enduit papier-de-verre abrasif cable gaine domino prise interrupteur tuyau raccord teflon wd40',
  'Pharmacie': 'doliprane paracetamol ibuprofene pansement compresse serum-physiologique thermometre vitamine sirop-toux spray-nasal desinfectant betadine',
};
const AISLE_DEFAULT = Object.keys(AISLE_KEYWORDS).concat(['Autre']);
// « sirop » seul part en épicerie sucrée, « sirop toux » en pharmacie : les expressions longues sont testées d'abord.

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function stem(w) { return w.length > 3 ? w.replace(/(x|s)$/, '') : w; }
const KEYWORD_INDEX = [];
for (const [aisle, words] of Object.entries(AISLE_KEYWORDS)) {
  for (const w of words.split(' ')) KEYWORD_INDEX.push({ key: stem(norm(w.replace(/-/g, ' '))), aisle });
}
// les expressions longues d'abord (« pomme de terre » avant « pomme »)
KEYWORD_INDEX.sort((a, b) => b.key.length - a.key.length);

function guessAisleName(name) {
  const n = ' ' + norm(name).split(' ').map(stem).join(' ') + ' ';
  for (const k of KEYWORD_INDEX) if (n.includes(' ' + k.key + ' ')) return k.aisle;
  return 'Autre';
}

// « 2 lait », « 500 g farine », « lait x2 » → { name, qty }
function parseEntry(raw) {
  let s = String(raw || '').trim().replace(/\s+/g, ' ');
  let qty = null;
  let m = s.match(/^(\d+(?:[.,]\d+)?\s?(?:kg|g|l|cl|ml|x)?)\s+(.+)$/i);
  if (m) { qty = m[1].replace(/\s/g, ''); s = m[2]; }
  else if ((m = s.match(/^(.+?)(?:\s+x\s?(\d+)|\s*\((\d+)\))$/i))) { qty = m[2] || m[3]; s = m[1]; }
  if (qty && /^\d+x$/i.test(qty)) qty = qty.slice(0, -1);
  return { name: s.charAt(0).toUpperCase() + s.slice(1), qty };
}

// ---------- Accès aux données ----------
function aisleIdByName(name) {
  const r = db.prepare('SELECT id FROM shop_aisles WHERE name=?').get(name)
    || db.prepare("SELECT id FROM shop_aisles WHERE name='Autre'").get();
  return r ? r.id : null;
}
function aisleFor(name, listName) {
  const learned = db.prepare('SELECT aisle_id FROM shop_catalog WHERE name_key=?').get(norm(name));
  if (learned && learned.aisle_id) return learned.aisle_id;
  const guess = guessAisleName(name);
  // un article inconnu ajouté à la liste « Bricolage » va au rayon « Bricolage »
  if (guess === 'Autre' && listName) {
    const same = db.prepare('SELECT id FROM shop_aisles WHERE lower(name)=lower(?)').get(listName);
    if (same) return same.id;
  }
  return aisleIdByName(guess);
}

function listAisles() { return db.prepare('SELECT * FROM shop_aisles ORDER BY position, id').all(); }
function moveAisle(id, dir) {
  const all = listAisles();
  const i = all.findIndex((a) => a.id === id);
  const j = i + (dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= all.length) return listAisles();
  [all[i], all[j]] = [all[j], all[i]];
  const up = db.prepare('UPDATE shop_aisles SET position=? WHERE id=?');
  all.forEach((a, k) => up.run(k, a.id));
  return listAisles();
}

function listLists() {
  return db.prepare(`SELECT l.*,
      (SELECT COUNT(*) FROM shop_items i WHERE i.list_id=l.id AND i.checked=0) AS remaining,
      (SELECT COUNT(*) FROM shop_items i WHERE i.list_id=l.id AND i.checked=1) AS checked_count
    FROM shop_lists l ORDER BY l.is_template, l.position, l.id`).all();
}
function getList(id) { return db.prepare('SELECT * FROM shop_lists WHERE id=?').get(id) || null; }
function createList(userId, { name, is_template }) {
  const pos = db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM shop_lists').get().p;
  const r = db.prepare('INSERT INTO shop_lists(name, is_template, position, created_by) VALUES(?,?,?,?)')
    .run(String(name || 'Nouvelle liste').trim().slice(0, 40), is_template ? 1 : 0, pos, userId);
  return getList(Number(r.lastInsertRowid));
}
function updateList(id, { name, is_template }) {
  if (typeof name === 'string' && name.trim()) db.prepare('UPDATE shop_lists SET name=? WHERE id=?').run(name.trim().slice(0, 40), id);
  if (is_template !== undefined) db.prepare('UPDATE shop_lists SET is_template=? WHERE id=?').run(is_template ? 1 : 0, id);
  return getList(id);
}
function deleteList(id) { db.prepare('DELETE FROM shop_lists WHERE id=?').run(id); }

const ITEM_SELECT = `SELECT i.*, a.name AS aisle_name, a.position AS aisle_pos,
    u.display_name AS added_by_name, u.color AS added_by_color
  FROM shop_items i LEFT JOIN shop_aisles a ON a.id=i.aisle_id LEFT JOIN users u ON u.id=i.added_by`;
function listItems(listId) {
  return db.prepare(`${ITEM_SELECT} WHERE i.list_id=? ORDER BY i.checked, a.position, i.created_at`).all(listId);
}
function getItem(id) { return db.prepare(`${ITEM_SELECT} WHERE i.id=?`).get(id) || null; }

function addItem(userId, listId, body) {
  const list = getList(listId);
  if (!list) return null;
  const parsed = body.raw ? parseEntry(body.raw) : { name: String(body.name || '').trim(), qty: body.qty || null };
  if (!parsed.name) return null;
  // Déjà dans la liste et pas coché : on met à jour la quantité au lieu de créer un doublon
  const dup = db.prepare('SELECT id FROM shop_items WHERE list_id=? AND checked=0 AND lower(name)=lower(?)').get(listId, parsed.name);
  if (dup) {
    if (parsed.qty) db.prepare("UPDATE shop_items SET qty=?, updated_at=datetime('now') WHERE id=?").run(parsed.qty, dup.id);
    return { item: getItem(dup.id), duplicate: true };
  }
  const aisle = body.aisle_id || aisleFor(parsed.name, list.name);
  const r = db.prepare('INSERT INTO shop_items(list_id, name, qty, note, aisle_id, added_by) VALUES(?,?,?,?,?,?)')
    .run(listId, parsed.name.slice(0, 80), parsed.qty ? String(parsed.qty).slice(0, 20) : null,
      body.note ? String(body.note).slice(0, 200) : null, aisle, userId);
  db.prepare(`INSERT INTO shop_catalog(name_key, name, aisle_id, times_added, last_added) VALUES(?,?,?,1,datetime('now'))
    ON CONFLICT(name_key) DO UPDATE SET times_added=times_added+1, last_added=datetime('now'), name=excluded.name`)
    .run(norm(parsed.name), parsed.name, aisle);
  return { item: getItem(Number(r.lastInsertRowid)), duplicate: false };
}

function updateItem(id, b, userId) {
  const it = getItem(id);
  if (!it) return null;
  if (typeof b.name === 'string' && b.name.trim()) db.prepare('UPDATE shop_items SET name=? WHERE id=?').run(b.name.trim().slice(0, 80), id);
  if (b.qty !== undefined) db.prepare('UPDATE shop_items SET qty=? WHERE id=?').run(b.qty ? String(b.qty).slice(0, 20) : null, id);
  if (b.note !== undefined) db.prepare('UPDATE shop_items SET note=? WHERE id=?').run(b.note ? String(b.note).slice(0, 200) : null, id);
  if (b.aisle_id) {
    db.prepare('UPDATE shop_items SET aisle_id=? WHERE id=?').run(Number(b.aisle_id), id);
    // on retient le rayon choisi pour la prochaine fois
    db.prepare(`INSERT INTO shop_catalog(name_key, name, aisle_id) VALUES(?,?,?)
      ON CONFLICT(name_key) DO UPDATE SET aisle_id=excluded.aisle_id`).run(norm(b.name || it.name), b.name || it.name, Number(b.aisle_id));
  }
  if (b.checked !== undefined) {
    const c = b.checked ? 1 : 0;
    if (c !== it.checked) {
      db.prepare("UPDATE shop_items SET checked=?, checked_at=CASE WHEN ?=1 THEN datetime('now') END, checked_by=CASE WHEN ?=1 THEN ? END WHERE id=?")
        .run(c, c, c, userId, id);
      db.prepare(`UPDATE shop_catalog SET times_bought=MAX(0, times_bought + ?), last_bought=CASE WHEN ?=1 THEN datetime('now') ELSE last_bought END WHERE name_key=?`)
        .run(c ? 1 : -1, c, norm(it.name));
    }
  }
  if (b.list_id && getList(Number(b.list_id))) db.prepare('UPDATE shop_items SET list_id=? WHERE id=?').run(Number(b.list_id), id);
  db.prepare("UPDATE shop_items SET updated_at=datetime('now') WHERE id=?").run(id);
  return getItem(id);
}
function deleteItem(id) { db.prepare('DELETE FROM shop_items WHERE id=?').run(id); }
function clearChecked(listId) { return db.prepare('DELETE FROM shop_items WHERE list_id=? AND checked=1').run(listId).changes; }

// Copie les articles d'une liste (modèle) vers une autre
function copyList(fromId, toId, userId) {
  const src = db.prepare('SELECT * FROM shop_items WHERE list_id=? AND checked=0').all(fromId);
  let n = 0;
  for (const it of src) {
    const r = addItem(userId, toId, { name: it.name, qty: it.qty, note: it.note, aisle_id: it.aisle_id });
    if (r && !r.duplicate) n++;
  }
  return n;
}

// Suggestions : fréquents absents de la liste, ou recherche par début de mot
function suggestions(listId, q) {
  const inList = new Set(db.prepare('SELECT lower(name) n FROM shop_items WHERE list_id=? AND checked=0').all(listId).map((r) => r.n));
  let rows;
  if (q && norm(q)) {
    const k = norm(q);
    rows = db.prepare(`SELECT name, aisle_id FROM shop_catalog WHERE name_key LIKE ? OR name_key LIKE ?
      ORDER BY times_bought DESC, times_added DESC LIMIT 12`).all(k + '%', '% ' + k + '%');
  } else {
    rows = db.prepare(`SELECT name, aisle_id FROM shop_catalog WHERE times_added + times_bought >= 2
      ORDER BY times_bought DESC, times_added DESC, last_added DESC LIMIT 20`).all();
  }
  return rows.filter((r) => !inList.has(r.name.toLowerCase())).slice(0, 10).map((r) => r.name);
}

function summary() {
  return db.prepare(`SELECT l.id, l.name, COUNT(i.id) AS remaining FROM shop_lists l
    LEFT JOIN shop_items i ON i.list_id=l.id AND i.checked=0 WHERE l.is_template=0
    GROUP BY l.id ORDER BY l.position, l.id`).all();
}

module.exports = {
  AISLE_DEFAULT, guessAisleName, parseEntry, norm,
  listAisles, moveAisle, listLists, getList, createList, updateList, deleteList,
  listItems, getItem, addItem, updateItem, deleteItem, clearChecked, copyList, suggestions, summary,
};
