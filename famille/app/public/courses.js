'use strict';
// Écran Courses (chargé avant app.js ; utilise ses utilitaires $, esc, api, openSheet…).

const shopState = { listId: null, query: '', suggestTimer: null };
try { shopState.listId = Number(localStorage.getItem('famille.list')) || null; } catch {}

function rememberList(id) {
  shopState.listId = id;
  try { localStorage.setItem('famille.list', String(id)); } catch {}
}

async function renderCourses(view) {
  const { lists, aisles } = await api('shop/lists');
  shopState.aisles = aisles;
  shopState.lists = lists;
  const normal = lists.filter((l) => !l.is_template);
  const templates = lists.filter((l) => l.is_template);
  if (!lists.find((l) => l.id === shopState.listId)) rememberList((normal[0] || lists[0] || {}).id || null);
  if (!shopState.listId) {
    view.innerHTML = `<div class="empty">Aucune liste.<br><br><button class="btn" id="new-list" type="button">Créer une liste</button></div>`;
    $('#new-list').onclick = newListSheet;
    return;
  }
  const { list, items, suggestions } = await api(`shop/lists/${shopState.listId}/items`);
  const todo = items.filter((i) => !i.checked);
  const done = items.filter((i) => i.checked);

  // regroupement par rayon, dans l'ordre du magasin
  const groups = [];
  for (const it of todo) {
    const key = it.aisle_name || 'Autre';
    let g = groups.find((x) => x.name === key);
    if (!g) { g = { name: key, pos: it.aisle_pos ?? 999, items: [] }; groups.push(g); }
    g.items.push(it);
  }
  groups.sort((a, b) => a.pos - b.pos);

  view.innerHTML = `
    <div class="chips">
      ${normal.map((l) => `<button class="chip" data-list="${l.id}" aria-pressed="${l.id === list.id}">${esc(l.name)}${l.remaining ? ` <b>${l.remaining}</b>` : ''}</button>`).join('')}
      <button class="chip" id="new-list" type="button" aria-label="Nouvelle liste">＋</button>
    </div>
    ${templates.length ? `<div class="chips small">
      <span class="muted" style="align-self:center">Modèles :</span>
      ${templates.map((l) => `<button class="chip" data-list="${l.id}" aria-pressed="${l.id === list.id}">${esc(l.name)}</button>`).join('')}
    </div>` : ''}

    ${list.is_template ? `<div class="card news"><b>Liste modèle</b>
      <div class="small muted">Ses articles se copient d'un coup dans une vraie liste, par ex. avant un apéro.</div>
      <button class="btn block" id="use-template" type="button" style="margin-top:10px">Ajouter ces articles à une liste…</button></div>` : ''}

    <form class="addbar" id="add-form" autocomplete="off">
      <input type="text" id="add-input" placeholder="Ajouter… (ex. 2 baguettes, lait x3)" enterkeyhint="done" value="${esc(shopState.query)}">
      <button class="btn" type="submit" aria-label="Ajouter">＋</button>
    </form>
    <div class="chips" id="suggest">${suggestChips(suggestions)}</div>

    ${groups.length ? groups.map((g) => `
      <div class="aisle">${esc(g.name)}</div>
      <div class="card list">${g.items.map(itemRow).join('')}</div>`).join('')
    : `<div class="empty">${done.length ? 'Tout est dans le caddie 🎉' : 'Liste vide. Tapez un article ci-dessus.'}</div>`}

    ${done.length ? `<div class="aisle row"><span class="grow">Dans le caddie (${done.length})</span>
        <button class="btn ghost small-btn" id="clear-done" type="button">Vider les cochés</button></div>
      <div class="card list done">${done.map(itemRow).join('')}</div>` : ''}

    <div class="actions"><button class="btn ghost" id="list-menu" type="button">Options de la liste « ${esc(list.name)} »</button></div>`;

  view.querySelectorAll('[data-list]').forEach((c) => c.onclick = () => { rememberList(Number(c.dataset.list)); shopState.query = ''; render(); });
  $('#new-list').onclick = newListSheet;
  $('#list-menu').onclick = () => listMenu(list);
  if ($('#use-template')) $('#use-template').onclick = () => copyToSheet(list);
  if ($('#clear-done')) $('#clear-done').onclick = async () => {
    const r = await api(`shop/lists/${list.id}/clear`, { method: 'POST' });
    toast(`${r.removed} article${r.removed > 1 ? 's' : ''} retiré${r.removed > 1 ? 's' : ''}`); render();
  };

  const input = $('#add-input');
  $('#add-form').onsubmit = async (e) => {
    e.preventDefault();
    const raw = input.value.trim();
    if (!raw) return;
    input.value = ''; shopState.query = '';
    await addItem(list.id, raw);
  };
  input.oninput = () => {
    shopState.query = input.value;
    clearTimeout(shopState.suggestTimer);
    shopState.suggestTimer = setTimeout(async () => {
      const { suggestions: s } = await api(`shop/lists/${list.id}/suggest?q=${encodeURIComponent(input.value)}`);
      $('#suggest').innerHTML = suggestChips(s); bindSuggest(list.id);
    }, 180);
  };
  bindSuggest(list.id);

  view.querySelectorAll('.it').forEach((row) => {
    const it = items.find((i) => i.id === Number(row.dataset.id));
    row.querySelector('.it-main').onclick = async () => {
      row.classList.toggle('is-checked');
      await api(`shop/items/${it.id}`, { method: 'PATCH', body: { checked: !it.checked } });
      render();
    };
    row.querySelector('.it-more').onclick = () => editItemSheet(it);
  });
  if (shopState.focusAdd) { shopState.focusAdd = false; input.focus(); }
}

function suggestChips(list) {
  if (!list || !list.length) return '';
  return list.map((n) => `<button class="chip sug" type="button" data-n="${esc(n)}">＋ ${esc(n)}</button>`).join('');
}
function bindSuggest(listId) {
  document.querySelectorAll('#suggest .sug').forEach((c) => c.onclick = () => { shopState.query = ''; addItem(listId, c.dataset.n); });
}
async function addItem(listId, raw) {
  const r = await api(`shop/lists/${listId}/items`, { method: 'POST', body: { raw } });
  if (r.duplicate) toast(`« ${r.item.name} » est déjà dans la liste`);
  shopState.focusAdd = true;
  render();
}

function itemRow(it) {
  return `<div class="it ${it.checked ? 'is-checked' : ''}" data-id="${it.id}">
    <button class="it-main" type="button">
      <span class="check" aria-hidden="true"></span>
      <span class="grow"><span class="it-name">${esc(it.name)}</span>${it.qty ? ` <span class="qty">${esc(it.qty)}</span>` : ''}
        ${it.note ? `<span class="it-note">${esc(it.note)}</span>` : ''}</span>
      <span class="dot" style="background:${esc(it.added_by_color || '#999')}" title="Ajouté par ${esc(it.added_by_name || '?')}"></span>
    </button>
    <button class="it-more" type="button" aria-label="Modifier ${esc(it.name)}">⋯</button>
  </div>`;
}

function editItemSheet(it) {
  const aisles = shopState.aisles || [];
  const lists = (shopState.lists || []);
  openSheet(`<h3>${esc(it.name)}</h3>
    <p class="small muted">Ajouté par ${esc(it.added_by_name || '?')}</p>
    <label class="field" for="e-name">Article</label><input type="text" id="e-name" value="${esc(it.name)}">
    <div class="row" style="gap:10px">
      <div class="grow"><label class="field" for="e-qty">Quantité</label><input type="text" id="e-qty" value="${esc(it.qty || '')}" placeholder="ex. 2, 500g"></div>
    </div>
    <label class="field" for="e-note">Note</label><input type="text" id="e-note" value="${esc(it.note || '')}" placeholder="ex. marque, bio…">
    <label class="field" for="e-aisle">Rayon (retenu pour la prochaine fois)</label>
    <select id="e-aisle">${aisles.map((a) => `<option value="${a.id}" ${a.id === it.aisle_id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
    <label class="field" for="e-list">Liste</label>
    <select id="e-list">${lists.map((l) => `<option value="${l.id}" ${l.id === it.list_id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
    <div class="actions"><button class="btn danger" id="e-del" type="button">Supprimer</button><span class="grow"></span>
      <button class="btn ghost" data-close type="button">Fermer</button><button class="btn" id="e-save" type="button">Enregistrer</button></div>`);
  $('#e-del').onclick = async () => { await api(`shop/items/${it.id}`, { method: 'DELETE' }); closeSheet(); render(); };
  $('#e-save').onclick = async () => {
    await api(`shop/items/${it.id}`, { method: 'PATCH', body: {
      name: $('#e-name').value, qty: $('#e-qty').value.trim(), note: $('#e-note').value.trim(),
      aisle_id: Number($('#e-aisle').value), list_id: Number($('#e-list').value),
    } });
    closeSheet(); render();
  };
}

function newListSheet() {
  openSheet(`<h3>Nouvelle liste</h3>
    <label class="field" for="n-name">Nom</label><input type="text" id="n-name" placeholder="ex. Courses Leclerc, Raclette…">
    <label class="row" style="margin-bottom:14px"><input type="checkbox" id="n-tpl"> <span>C'est une liste modèle (réutilisable)</span></label>
    <div class="actions"><button class="btn ghost" data-close type="button">Annuler</button><button class="btn grow" id="n-ok" type="button">Créer</button></div>`);
  setTimeout(() => $('#n-name').focus(), 50);
  $('#n-ok').onclick = async () => {
    const name = $('#n-name').value.trim();
    if (!name) return $('#n-name').focus();
    const { list } = await api('shop/lists', { method: 'POST', body: { name, is_template: $('#n-tpl').checked } });
    rememberList(list.id); closeSheet(); render();
  };
}

function listMenu(list) {
  openSheet(`<h3>${esc(list.name)}</h3>
    <label class="field" for="m-name">Renommer</label>
    <div class="row" style="gap:8px;margin-bottom:14px"><input type="text" id="m-name" value="${esc(list.name)}" style="margin:0">
      <button class="btn" id="m-rename" type="button">OK</button></div>
    <button class="btn secondary block" id="m-aisles" type="button">Ordre des rayons (comme dans le magasin)</button>
    <div style="height:8px"></div>
    <button class="btn secondary block" id="m-copy" type="button">Copier les articles vers une autre liste…</button>
    <div style="height:8px"></div>
    <button class="btn secondary block" id="m-tpl" type="button">${list.is_template ? 'Ce n\'est plus un modèle' : 'En faire une liste modèle'}</button>
    <div class="actions"><button class="btn danger" id="m-del" type="button">Supprimer la liste</button><span class="grow"></span>
      <button class="btn ghost" data-close type="button">Fermer</button></div>`);
  $('#m-rename').onclick = async () => { await api(`shop/lists/${list.id}`, { method: 'PATCH', body: { name: $('#m-name').value } }); closeSheet(); render(); };
  $('#m-aisles').onclick = aislesSheet;
  $('#m-copy').onclick = () => copyToSheet(list);
  $('#m-tpl').onclick = async () => { await api(`shop/lists/${list.id}`, { method: 'PATCH', body: { is_template: !list.is_template } }); closeSheet(); render(); };
  $('#m-del').onclick = async () => {
    if (!confirm(`Supprimer la liste « ${list.name} » et tous ses articles ?`)) return;
    await api(`shop/lists/${list.id}`, { method: 'DELETE' }); rememberList(null); closeSheet(); render();
  };
}

function copyToSheet(list) {
  const targets = (shopState.lists || []).filter((l) => l.id !== list.id && !l.is_template);
  openSheet(`<h3>Copier « ${esc(list.name)} »</h3>
    <p class="small muted">Les articles non cochés sont ajoutés à la liste choisie (sans doublons).</p>
    <select id="c-target">${targets.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select>
    <div class="actions"><button class="btn ghost" data-close type="button">Annuler</button><button class="btn grow" id="c-ok" type="button">Copier</button></div>`);
  $('#c-ok').onclick = async () => {
    const target = Number($('#c-target').value);
    const r = await api(`shop/lists/${list.id}/copy-to/${target}`, { method: 'POST' });
    closeSheet(); toast(`${r.copied} article${r.copied > 1 ? 's' : ''} copié${r.copied > 1 ? 's' : ''}`);
    rememberList(target); render();
  };
}

async function aislesSheet() {
  const draw = (aisles) => {
    openSheet(`<h3>Ordre des rayons</h3>
      <p class="small muted">Rangez les rayons dans l'ordre où vous les parcourez au magasin.</p>
      <div class="card list">${aisles.map((a, i) => `<div class="it"><span class="grow" style="padding:12px">${esc(a.name)}</span>
        <button class="it-more" data-up="${a.id}" ${i === 0 ? 'disabled' : ''} aria-label="Monter ${esc(a.name)}">↑</button>
        <button class="it-more" data-down="${a.id}" ${i === aisles.length - 1 ? 'disabled' : ''} aria-label="Descendre ${esc(a.name)}">↓</button></div>`).join('')}</div>
      <button class="btn block" data-close type="button">Terminé</button>`);
    document.querySelectorAll('#sheet [data-up],#sheet [data-down]').forEach((b) => b.onclick = async () => {
      const id = Number(b.dataset.up || b.dataset.down);
      const r = await api(`shop/aisles/${id}/move`, { method: 'POST', body: { dir: b.dataset.up ? 'up' : 'down' } });
      shopState.aisles = r.aisles; draw(r.aisles);
    });
  };
  draw(shopState.aisles || (await api('shop/lists')).aisles);
  $('#sheet').addEventListener('close', () => render(), { once: true });
}
