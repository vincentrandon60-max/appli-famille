'use strict';
// Écran Tâches : plan du jour, toutes les tâches, équilibre (chargé avant app.js).

const choreState = { tab: 'plan' };
const MODE_LABELS = { once: 'Une fois', flex: 'Souple', fixed: 'Fixe', float: 'Environ' };
const MODE_HELP = {
  once: 'Une seule fois, avec ou sans date limite.',
  flex: 'Revient X jours après la dernière fois où elle a été faite.',
  fixed: 'Revient à date fixe tous les X jours (ex. poubelles le mardi).',
  float: 'Environ tous les X jours, sans stress : en retard seulement à +50 %.',
};
const EFFORT_LABELS = { 1: 'Facile', 2: 'Pénible', 3: 'Très pénible' };
const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function statusClass(c) {
  return c.status === 'late' ? 'late' : c.status === 'soon' ? 'soon' : ['season', 'snoozed', 'done'].includes(c.status) ? 'off' : 'ok';
}
function userDot(id, users) {
  const u = users.find((x) => x.id === id);
  return u ? `<span class="dot" style="background:${esc(u.color)}" title="${esc(u.display_name)}"></span>` : '<span class="dot any" title="Qui veut"></span>';
}

async function renderTaches(view) {
  const tabs = [['plan', 'Mon plan'], ['toutes', 'Toutes'], ['equilibre', 'Équilibre']];
  const head = `<div class="seg" style="margin-bottom:12px">${tabs.map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${choreState.tab === k}">${l}</button>`).join('')}</div>`;
  if (choreState.tab === 'plan') await renderPlan(view, head);
  else if (choreState.tab === 'toutes') await renderAllChores(view, head);
  else await renderBalance(view, head);
  view.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { choreState.tab = b.dataset.t; render(); });
}

// ---------- Mon plan ----------
async function renderPlan(view, head) {
  const p = await api('chores/plan');
  const me = state.me.id;
  const mine = p.plan[me] || { items: [], used: 0, capacity: 0 };
  const others = p.users.filter((u) => u.id !== me);
  const total = p.count;
  view.innerHTML = head + `
    <div class="card">
      <div class="row"><div class="grow"><h2 style="margin:0">Mon temps aujourd'hui</h2>
        <div class="small muted">${mine.used} min prévues sur ${mine.capacity} min</div></div>
        <button class="btn ghost small-btn" data-min="-15" type="button" aria-label="15 minutes de moins">−15</button>
        <b style="min-width:52px;text-align:center">${mine.capacity} min</b>
        <button class="btn ghost small-btn" data-min="15" type="button" aria-label="15 minutes de plus">+15</button></div>
      <div class="bar"><span style="width:${Math.min(100, mine.capacity ? mine.used / mine.capacity * 100 : 0)}%"></span></div>
    </div>
    ${mine.items.length ? `<div class="card list">${mine.items.map((c) => planRow(c)).join('')}</div>`
      : `<div class="empty">${total ? 'Rien pour vous aujourd\'hui. Profitez !' : 'Aucune tâche encore.'}
          ${!total ? '<br><br><button class="btn" id="starters" type="button">Ajouter 14 tâches courantes</button><br><span class="small">(aspirateur, draps, poubelles… modifiables ensuite)</span>' : ''}</div>`}
    ${p.blocked.length ? `<div class="aisle">Reporté à cause de la météo</div><div class="card list">${p.blocked.map((c) => planRow(c, true)).join('')}</div>` : ''}
    ${others.map((u) => {
      const o = p.plan[u.id] || { items: [], used: 0, capacity: 0 };
      return `<div class="aisle row"><span class="dot" style="background:${esc(u.color)}"></span><span class="grow">Le plan de ${esc(u.display_name)} · ${o.used}/${o.capacity} min</span></div>
        <div class="card list">${o.items.length ? o.items.map((c) => planRow(c, false, true)).join('') : '<div class="it"><span class="muted" style="padding:12px 14px">Rien de prévu</span></div>'}</div>`;
    }).join('')}
    ${p.overflow.length ? `<div class="aisle">À faire aussi, mais pas de créneau aujourd'hui (${p.overflow.length})</div>
      <div class="card list">${p.overflow.map((c) => planRow(c, false, true)).join('')}</div>` : ''}
    <div class="actions"><button class="btn secondary grow" id="new-chore" type="button">＋ Nouvelle tâche</button></div>`;

  view.querySelectorAll('[data-min]').forEach((b) => b.onclick = async () => {
    await api('me/availability', { method: 'PUT', body: { today: Math.max(0, mine.capacity + Number(b.dataset.min)) } });
    render();
  });
  if ($('#starters')) $('#starters').onclick = async () => { const r = await api('chores/starters', { method: 'POST' }); toast(`${r.added} tâches ajoutées`); render(); };
  $('#new-chore').onclick = () => choreSheet(null);
  bindPlanRows(view);
}
function planRow(c, blocked, compact) {
  return `<div class="it" data-id="${c.id}">
    <button class="it-main" type="button" data-open="${c.id}">
      <span class="urg ${statusClass(c)}" aria-hidden="true"></span>
      <span class="grow"><span class="it-name">${esc(c.title)}</span> <span class="qty">${c.duration_min} min</span>
        <span class="it-note">${esc(blocked ? c.blocked : c.label)}${c.category_name ? ' · ' + esc(c.category_name) : ''}</span></span>
    </button>
    ${compact ? '' : `<button class="it-more" data-snooze="${c.id}" type="button" aria-label="Reporter à demain">⏭</button>`}
    <button class="it-more done-btn" data-done="${c.id}" type="button" aria-label="Fait : ${esc(c.title)}">✓</button>
  </div>`;
}
function bindPlanRows(view) {
  view.querySelectorAll('[data-done]').forEach((b) => b.onclick = () => markDone(Number(b.dataset.done)));
  view.querySelectorAll('[data-snooze]').forEach((b) => b.onclick = async () => {
    await api(`chores/${b.dataset.snooze}/snooze`, { method: 'POST', body: { days: 1 } }); toast('Reporté à demain'); render();
  });
  view.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => choreSheet(Number(b.dataset.open)));
}
async function markDone(id) {
  const r = await api(`chores/${id}/done`, { method: 'POST' });
  showUndo('Bravo, c\'est fait !', async () => { await api(`chores/log/${r.log_id}/undo`, { method: 'POST' }); render(); });
  render();
}
function showUndo(msg, onUndo) {
  const t = $('#toast');
  t.innerHTML = `${esc(msg)} <button type="button" class="toast-btn">Annuler</button>`;
  t.hidden = false;
  t.querySelector('button').onclick = () => { t.hidden = true; onUndo(); };
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 5000);
}

// ---------- Toutes les tâches ----------
async function renderAllChores(view, head) {
  const d = await api('chores');
  choreState.meta = d;
  const active = d.chores.filter((c) => !c.done && !c.parent_id);
  const done = d.chores.filter((c) => c.done && !c.parent_id);
  const groups = [];
  for (const c of active) {
    const key = c.category_name || 'Autre';
    let g = groups.find((x) => x.name === key);
    if (!g) { g = { name: key, pos: c.category_pos ?? 99, items: [] }; groups.push(g); }
    g.items.push(c);
  }
  groups.sort((a, b) => a.pos - b.pos);
  groups.forEach((g) => g.items.sort((a, b) => b.urgency - a.urgency));
  view.innerHTML = head + `
    <div class="actions" style="margin-top:0;margin-bottom:6px"><button class="btn grow" id="new-chore" type="button">＋ Nouvelle tâche</button></div>
    ${d.rain ? '<p class="small muted">🌧 Pluie prévue aujourd\'hui : les tâches d\'extérieur attendent.</p>' : ''}
    ${groups.length ? groups.map((g) => `<div class="aisle">${esc(g.name)}</div><div class="card list">${g.items.map((c) => `
      <div class="it"><button class="it-main" type="button" data-open="${c.id}">
        <span class="urg ${statusClass(c)}" aria-hidden="true"></span>
        <span class="grow"><span class="it-name">${esc(c.title)}</span>
          ${c.children ? `<span class="qty">${c.children_done}/${c.children}</span>` : ''}
          <span class="it-note">${esc(c.label)} · ${MODE_LABELS[c.mode]}${c.mode !== 'once' ? ' ' + c.interval_days + ' j' : ''} · ${c.duration_min} min</span></span>
        ${userDot(c.assignee_id, d.users)}</button>
        <button class="it-more done-btn" data-done="${c.id}" type="button" aria-label="Fait : ${esc(c.title)}">✓</button></div>`).join('')}</div>`).join('')
    : `<div class="empty">Aucune tâche.<br><br><button class="btn" id="starters" type="button">Ajouter 14 tâches courantes</button></div>`}
    ${done.length ? `<details class="card"><summary>Tâches ponctuelles terminées (${done.length})</summary>
      ${done.map((c) => `<div class="row small" style="padding:6px 0"><span class="grow">✓ ${esc(c.title)}</span><button class="btn ghost small-btn" data-open="${c.id}" type="button">Voir</button></div>`).join('')}</details>` : ''}`;
  $('#new-chore').onclick = () => choreSheet(null);
  if ($('#starters')) $('#starters').onclick = async () => { const r = await api('chores/starters', { method: 'POST' }); toast(`${r.added} tâches ajoutées`); render(); };
  bindPlanRows(view);
}

// ---------- Équilibre ----------
async function renderBalance(view, head) {
  const b = await api('chores/balance');
  const bars = (period, label) => {
    const max = Math.max(1, ...b.users.map((u) => b[period][u.id] || 0));
    const tot = b.users.reduce((s, u) => s + (b[period][u.id] || 0), 0);
    return `<div class="card"><h2>${label}</h2>${b.users.map((u) => {
      const v = b[period][u.id] || 0;
      return `<div class="row" style="margin:8px 0"><span style="width:70px">${esc(u.display_name)}</span>
        <div class="bar grow" style="margin:0"><span style="width:${v / max * 100}%;background:${esc(u.color)}"></span></div>
        <b style="width:64px;text-align:right">${v} pts</b><span class="small muted" style="width:40px;text-align:right">${tot ? Math.round(v / tot * 100) : 0} %</span></div>`;
    }).join('')}</div>`;
  };
  view.innerHTML = head + bars('week', 'Cette semaine') + bars('month', 'Ce mois-ci') + `
    <p class="small muted">Points = minutes × pénibilité (facile ×1, pénible ×1,5, très pénible ×2). Les tâches « qui veut » vont en priorité à celui qui a le moins de points cette semaine.</p>
    <div class="aisle">Dernières tâches faites</div>
    <div class="card list">${b.history.length ? b.history.map((h) => `<div class="it"><span class="row grow" style="padding:10px 14px;gap:10px">
      <span class="dot" style="background:${esc(h.user_color || '#999')}"></span>
      <span class="grow">${esc(h.title)}<span class="it-note">${esc(h.user_name || '?')} · ${frDateTime(h.done_at)}</span></span>
      <span class="qty">${h.points} pts</span></span></div>`).join('') : '<div class="it"><span class="muted" style="padding:12px 14px">Rien pour l\'instant</span></div>'}</div>`;
}
function frDateTime(sql) {
  return new Date(sql.replace(' ', 'T') + 'Z').toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// ---------- Fiche tâche (création / modification) ----------
async function choreSheet(id, parentId) {
  const meta = choreState.meta || await api('chores');
  choreState.meta = meta;
  const c = id ? (await api(`chores/${id}`)).chore : {
    title: '', mode: 'flex', interval_days: 7, duration_min: 15, effort: 1, assignee_id: null,
    category_id: meta.categories[0]?.id, cond_dry: 0, parent_id: parentId || null, prefs: {}, subtasks: [],
  };
  const me = state.me.id;
  const myPref = c.prefs?.[me] || 0;
  const PREF_KEYS = { aime: 'J\'aime bien', neutre: 'Neutre', evite: 'J\'évite' };
  const prefKey = myPref > 0 ? 'aime' : myPref < 0 ? 'evite' : 'neutre';
  const monthOpts = (sel) => `<option value="">—</option>` + MONTH_NAMES.map((m, i) => `<option value="${i + 1}" ${sel === i + 1 ? 'selected' : ''}>${m}</option>`).join('');
  openSheet(`<h3>${id ? esc(c.title) : parentId ? 'Nouvelle sous-tâche' : 'Nouvelle tâche'}</h3>
    ${id ? `<p class="small muted">${esc(c.label)}${c.last_done_at ? ` · dernière fois par ${esc(c.last_done_name || '?')} le ${frDateTime(c.last_done_at)}` : ''}</p>` : ''}
    <label class="field" for="t-title">Tâche</label><input type="text" id="t-title" value="${esc(c.title)}" placeholder="ex. Passer l'aspirateur">
    <label class="field">Répétition</label>${segHtml('mode', MODE_LABELS, c.mode)}
    <p class="small muted" id="t-help" style="margin-top:-8px">${MODE_HELP[c.mode]}</p>
    <div class="row" style="gap:10px">
      <div class="grow" id="t-int-wrap"><label class="field" for="t-int">Tous les (jours)</label><input type="text" inputmode="numeric" id="t-int" value="${c.interval_days || 7}"></div>
      <div class="grow"><label class="field" for="t-due" id="t-due-label">${c.mode === 'once' ? 'Pour le (facultatif)' : 'Prochaine fois le'}</label><input type="date" id="t-due" value="${esc(c.mode === 'flex' || c.mode === 'float' ? (c.next_due || '') : (c.due_date || ''))}"></div>
    </div>
    <div class="row" style="gap:10px">
      <div class="grow"><label class="field" for="t-dur">Durée (min)</label><input type="text" inputmode="numeric" id="t-dur" value="${c.duration_min}"></div>
      <div class="grow"><label class="field" for="t-cat">Catégorie</label><select id="t-cat">${meta.categories.map((k) => `<option value="${k.id}" ${k.id === c.category_id ? 'selected' : ''}>${esc(k.name)}</option>`).join('')}</select></div>
    </div>
    <label class="field">Pénibilité</label>${segHtml('effort', EFFORT_LABELS, String(c.effort))}
    <label class="field" for="t-who">Qui s'en occupe ?</label>
    <select id="t-who"><option value="">Qui veut (réparti automatiquement)</option>${meta.users.map((u) => `<option value="${esc(u.id)}" ${u.id === c.assignee_id ? 'selected' : ''}>${esc(u.display_name)}</option>`).join('')}</select>
    <details ${c.cond_dry || c.season_from ? 'open' : ''}><summary class="field" style="cursor:pointer">Conditions (météo, saison)</summary>
      <label class="row" style="margin:10px 0 14px"><input type="checkbox" id="t-dry" ${c.cond_dry ? 'checked' : ''}><span>Seulement par temps sec (reportée si pluie prévue)</span></label>
      <div class="row" style="gap:10px"><div class="grow"><label class="field" for="t-sf">Saison : de</label><select id="t-sf">${monthOpts(c.season_from)}</select></div>
        <div class="grow"><label class="field" for="t-st">à</label><select id="t-st">${monthOpts(c.season_to)}</select></div></div>
    </details>
    <label class="field" for="t-notes">Notes</label><textarea id="t-notes" style="min-height:70px">${esc(c.notes || '')}</textarea>
    ${id ? `<label class="field">Pour moi, cette tâche…</label>${segHtml('pref', PREF_KEYS, prefKey)}` : ''}
    ${id && !c.parent_id ? `<label class="field">Sous-tâches (projet)</label>
      <div class="card list">${(c.subtasks || []).map((s) => `<div class="it ${s.done ? 'is-checked' : ''}"><button class="it-main" type="button" data-sub="${s.id}" data-subdone="${s.done}">
        <span class="check" aria-hidden="true"></span><span class="grow it-name">${esc(s.title)}</span><span class="qty">${s.duration_min} min</span></button></div>`).join('')}
        <div class="it"><button class="it-main" type="button" id="t-addsub"><span class="grow muted">＋ Ajouter une sous-tâche</span></button></div></div>` : ''}
    <div class="actions">${id ? '<button class="btn danger" id="t-del" type="button">Supprimer</button>' : ''}<span class="grow"></span>
      <button class="btn ghost" data-close type="button">Fermer</button><button class="btn" id="t-save" type="button">${id ? 'Enregistrer' : 'Créer'}</button></div>
    ${id && !c.done ? '<button class="btn secondary block" id="t-done" type="button" style="margin-top:8px">✓ C\'est fait</button>' : ''}`);
  const sheet = $('#sheet');
  bindSegs(sheet);
  const modeSeg = $('.seg[data-name="mode"]', sheet);
  const syncMode = () => {
    const m = modeSeg.dataset.value;
    $('#t-help').textContent = MODE_HELP[m];
    $('#t-int-wrap').style.display = m === 'once' ? 'none' : '';
    $('#t-due-label').textContent = m === 'once' ? 'Pour le (facultatif)' : 'Prochaine fois le';
  };
  modeSeg.querySelectorAll('button').forEach((b) => b.addEventListener('click', syncMode));
  syncMode();
  if (!id) setTimeout(() => $('#t-title').focus(), 50);

  $('#t-save').onclick = async () => {
    const title = $('#t-title').value.trim();
    if (!title) return $('#t-title').focus();
    const mode = modeSeg.dataset.value;
    const due = $('#t-due').value;
    const body = {
      title, mode, interval_days: Number($('#t-int').value) || 7, duration_min: Number($('#t-dur').value) || 15,
      category_id: Number($('#t-cat').value), effort: Number($('.seg[data-name="effort"]', sheet).dataset.value),
      assignee_id: $('#t-who').value || null, cond_dry: $('#t-dry').checked,
      season_from: Number($('#t-sf').value) || null, season_to: Number($('#t-st').value) || null,
      notes: $('#t-notes').value, due_date: due || null, parent_id: c.parent_id || null,
    };
    // pour une tâche souple déjà faite, « prochaine fois le » ne change que si on l'a modifié
    if (id && (mode === 'flex' || mode === 'float') && due === (c.next_due || '')) delete body.due_date;
    if (id) {
      await api(`chores/${id}`, { method: 'PATCH', body });
      const pk = $('.seg[data-name="pref"]', sheet)?.dataset.value;
      const pref = pk === 'aime' ? 1 : pk === 'evite' ? -1 : 0;
      if (pk && pref !== myPref) await api(`chores/${id}/pref`, { method: 'PUT', body: { pref } });
    } else await api('chores', { method: 'POST', body });
    closeSheet(); toast(id ? 'Enregistré' : 'Tâche créée');
    if (c.parent_id) choreSheet(c.parent_id); else render();
  };
  if ($('#t-del')) $('#t-del').onclick = async () => {
    if (!confirm(`Supprimer « ${c.title} »${c.children ? ' et ses sous-tâches' : ''} ?`)) return;
    await api(`chores/${id}`, { method: 'DELETE' }); closeSheet(); render();
  };
  if ($('#t-done')) $('#t-done').onclick = async () => { closeSheet(); await markDone(id); };
  if ($('#t-addsub')) $('#t-addsub').onclick = () => choreSheet(null, id);
  sheet.querySelectorAll('[data-sub]').forEach((b) => b.onclick = async () => {
    const sid = Number(b.dataset.sub);
    if (b.dataset.subdone === '1') await api(`chores/${sid}`, { method: 'PATCH', body: { done: false } });
    else await api(`chores/${sid}/done`, { method: 'POST' });
    choreSheet(id);
  });
}
