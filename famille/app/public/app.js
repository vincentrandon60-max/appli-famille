'use strict';
// Appli Famille — interface (aucune bibliothèque, tout est ici).

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LABELS = {
  type: { bug: 'Bug', idee: 'Idée', changement: 'Changement' },
  priority: { genant: 'Gênant', souhaitable: 'Souhaitable', un_jour: 'Un jour' },
  status: { nouveau: 'Nouveau', accepte: 'Accepté', prevu: 'Prévu', fait: 'Fait', abandonne: 'Abandonné' },
};
const ROUTES = {
  aujourdhui: { title: "Aujourd'hui", render: renderToday },
  courses: { title: 'Courses', render: renderCourses },
  taches: { title: 'Tâches', render: renderTaches },
  retours: { title: 'Retours', render: renderFeedback },
  nouveautes: { title: 'Nouveautés', render: renderNews },
  reglages: { title: 'Réglages', render: renderSettings },
};
const PALETTE = ['#2f6fdb', '#d9467a', '#2e9e6b', '#e08a1e', '#7a4fd6', '#1f9bb3', '#c2452d', '#6b7a3a'];

const state = { me: null, version: '', showNews: false, filter: 'ouverts', route: 'aujourdhui' };

// ---------- API ----------
async function api(path, opts = {}) {
  const r = await fetch('api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Erreur ${r.status}`);
  return data;
}

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------- Navigation ----------
function currentRoute() {
  const r = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES[r] ? r : 'aujourdhui';
}
async function render() {
  state.route = currentRoute();
  const r = ROUTES[state.route];
  $('#page-title').textContent = r.title;
  document.body.dataset.route = state.route;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.route === state.route));
  try { await r.render($('#view')); }
  catch (e) { $('#view').innerHTML = `<div class="card">Oups : ${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', render);

// ---------- Aujourd'hui ----------
async function renderToday(view) {
  const t = await api('today');
  updateBadge(t.feedbackOpen);
  const now = new Date();
  const h = now.getHours();
  const hello = h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
  const dateTxt = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const w = t.weather;
  const steps = [
    ['1', 'Socle, Aujourd\'hui, Retours', true],
    ['2', 'Courses : listes, rayons, favoris', true],
    ['3', 'Tâches dynamiques et répartition', true],
    ['4', 'Calendrier, congés, listes liées aux dates', false],
    ['5', 'Jardin, bricolage, carnet d\'entretien', false],
    ['6', 'Assistant IA et commande vocale', false],
  ];
  view.innerHTML = `
    ${state.showNews ? `<a class="card news row" href="#/nouveautes" style="text-decoration:none;color:inherit">
      <div class="grow"><b>Nouvelle version ${esc(state.version)}</b><div class="small muted">Touchez pour voir ce qui a changé</div></div><span>›</span></a>` : ''}
    <p class="hello">${hello} ${esc(state.me.display_name)}</p>
    <p class="date">${dateTxt.charAt(0).toUpperCase() + dateTxt.slice(1)}</p>
    ${w ? `<div class="card"><h2>Météo</h2><div class="row">
        <div class="big">${w.temperature ?? '–'}${esc(w.unit)}</div>
        <div class="grow">${esc(w.condition)}${w.outdoor && w.outdoor.value !== w.temperature ? `<div class="small muted">${esc(w.outdoor.name)} : ${w.outdoor.value} °C</div>` : ''}</div>
      </div></div>` : ''}
    ${t.tasks ? `<a class="card" href="#/taches" style="display:block;text-decoration:none;color:inherit"><h2>Mes tâches du jour · ${t.tasks.used}/${t.tasks.capacity} min</h2>
      ${t.tasks.items.length ? t.tasks.items.slice(0, 5).map((c) => `<div class="row" style="padding:4px 0"><span class="urg ${c.status === 'late' ? 'late' : c.status === 'soon' ? 'soon' : 'ok'}"></span><span class="grow">${esc(c.title)}</span><span class="small muted">${c.duration_min} min</span></div>`).join('')
        : '<div class="muted">Rien de prévu pour vous aujourd\'hui.</div>'}
      ${t.tasks.overflowLate ? `<div class="small" style="color:var(--bug);margin-top:6px">${t.tasks.overflowLate} tâche(s) en retard sans créneau</div>` : ''}
    </a>` : ''}
    ${t.shopping && t.shopping.length ? `<div class="card"><h2>Courses</h2>
      ${t.shopping.map((l) => `<a class="row shop-sum" href="#/courses" data-list="${l.id}" style="text-decoration:none;color:inherit;padding:6px 0">
        <span class="grow">${esc(l.name)}</span><span class="${l.remaining ? '' : 'muted'}">${l.remaining ? `<b>${l.remaining}</b> à acheter` : 'rien à acheter'}</span><span>›</span></a>`).join('')}
    </div>` : ''}
    <a class="card row" href="#/retours" style="text-decoration:none;color:inherit">
      <div class="grow"><h2>Retours d'expérience</h2>
        ${t.feedbackOpen ? `<b>${t.feedbackOpen}</b> retour${t.feedbackOpen > 1 ? 's' : ''} ouvert${t.feedbackOpen > 1 ? 's' : ''}` : 'Aucun retour ouvert'}
        <div class="small muted">Un souci ou une idée ? Bouton « Signaler » en bas.</div></div><span>›</span>
    </a>
    <div class="card"><h2>Bientôt dans l'appli</h2>
      <ul class="upcoming">${steps.map(([n, txt, done]) => `<li class="${done ? 'done' : ''}"><span class="step">${done ? '✓' : n}</span><span>${txt}</span></li>`).join('')}</ul>
    </div>`;
  view.querySelectorAll('.shop-sum').forEach((a) => a.onclick = () => rememberList(Number(a.dataset.list)));
}

// ---------- Retours ----------
async function renderFeedback(view) {
  const { items } = await api('feedback?filtre=' + state.filter);
  const chips = [['ouverts', 'Ouverts'], ['faits', 'Faits'], ['tous', 'Tous']]
    .map(([k, l]) => `<button class="chip" data-f="${k}" aria-pressed="${state.filter === k}">${l}</button>`).join('');
  view.innerHTML = `
    <div class="chips">${chips}</div>
    <button class="btn secondary block" id="copy-claude" type="button">Copier pour Claude</button>
    <div style="height:12px"></div>
    ${items.length ? items.map(itemCard).join('') : `<div class="empty">Rien ici pour l'instant.<br>Bouton « Signaler » pour ajouter un retour.</div>`}`;
  view.querySelectorAll('.chip').forEach((c) => c.onclick = () => { state.filter = c.dataset.f; render(); });
  view.querySelectorAll('.item').forEach((el) => el.onclick = () => openDetail(items.find((i) => i.id === Number(el.dataset.id))));
  $('#copy-claude').onclick = copyForClaude;
  if (state.filter === 'ouverts') updateBadge(items.length);
}
function itemCard(f) {
  return `<button class="card item" data-id="${f.id}" type="button">
    <div><span class="tag ${f.type}">${LABELS.type[f.type]}</span>${f.priority === 'genant' ? '<span class="tag genant">Gênant</span>' : `<span class="tag plain">${LABELS.priority[f.priority]}</span>`}
      <span class="tag plain">${LABELS.status[f.status]}${f.planned_version ? ' v' + esc(f.planned_version) : ''}</span></div>
    <div class="desc">${esc(f.description)}</div>
    <div class="row small muted"><span class="dot" style="background:${esc(f.author_color || '#999')}"></span>
      <span class="grow">${esc(f.author_name || '?')} · ${frDate(f.created_at)}${f.screen ? ' · ' + esc(f.screen) : ''}</span>
      <span>${f.my_vote ? '★' : '☆'} ${f.votes}</span></div>
  </button>`;
}
function frDate(sql) {
  return new Date(sql.replace(' ', 'T') + 'Z').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
function updateBadge(n) {
  const b = $('#badge-retours'); b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n);
}

async function copyForClaude() {
  const { text } = await api('feedback/export');
  try {
    await navigator.clipboard.writeText(text);
    toast('Copié ! Collez-le dans la conversation avec Claude.');
  } catch {
    openSheet(`<h3>Copier pour Claude</h3>
      <p class="small muted">La copie automatique n'est pas permise ici : appuyez longuement dans le texte, « Tout sélectionner » puis « Copier ».</p>
      <textarea readonly style="min-height:260px">${esc(text)}</textarea>
      <button class="btn block" data-close type="button">Fermer</button>`);
    $('#sheet textarea').select();
  }
}

function segHtml(name, options, value) {
  return `<div class="seg" data-name="${name}">${Object.entries(options)
    .map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${k === value}">${l}</button>`).join('')}</div>`;
}
function bindSegs(root) {
  root.querySelectorAll('.seg').forEach((seg) => seg.querySelectorAll('button').forEach((b) => b.onclick = () => {
    seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    seg.dataset.value = b.dataset.v;
  }));
  root.querySelectorAll('.seg').forEach((seg) => { seg.dataset.value = seg.querySelector('[aria-pressed="true"]')?.dataset.v || ''; });
}

function openReport() {
  const screen = ROUTES[state.route]?.title || state.route;
  openSheet(`<h3>Signaler</h3>
    <label class="field">C'est…</label>${segHtml('type', LABELS.type, 'bug')}
    <label class="field">Importance</label>${segHtml('priority', LABELS.priority, 'souhaitable')}
    <label class="field" for="r-desc">Description</label>
    <textarea id="r-desc" placeholder="Ce qui se passe, ou ce que vous aimeriez…"></textarea>
    <p class="small muted">Écran concerné : ${esc(screen)}</p>
    <div class="actions"><button class="btn ghost" data-close type="button">Annuler</button>
      <button class="btn grow" id="r-send" type="button">Envoyer</button></div>`);
  const sheet = $('#sheet');
  bindSegs(sheet);
  setTimeout(() => $('#r-desc').focus(), 50);
  $('#r-send').onclick = async () => {
    const description = $('#r-desc').value.trim();
    if (!description) { $('#r-desc').focus(); return; }
    $('#r-send').disabled = true;
    try {
      await api('feedback', { method: 'POST', body: {
        type: $('.seg[data-name="type"]', sheet).dataset.value,
        priority: $('.seg[data-name="priority"]', sheet).dataset.value,
        description, screen,
      } });
      closeSheet(); toast('Merci, c\'est noté !');
      if (state.route === 'retours' || state.route === 'aujourdhui') render();
    } catch (e) { toast(e.message); $('#r-send').disabled = false; }
  };
}

function openDetail(f) {
  if (!f) return;
  openSheet(`<h3>Retour #${f.id}</h3>
    <p class="small muted"><span class="dot" style="background:${esc(f.author_color || '#999')}"></span>
      ${esc(f.author_name || '?')} · ${frDate(f.created_at)}${f.screen ? ' · écran ' + esc(f.screen) : ''}</p>
    <label class="field" for="d-desc">Description</label>
    <textarea id="d-desc">${esc(f.description)}</textarea>
    <label class="field">Type</label>${segHtml('type', LABELS.type, f.type)}
    <label class="field">Importance</label>${segHtml('priority', LABELS.priority, f.priority)}
    <label class="field" for="d-status">Statut</label>
    <select id="d-status">${Object.entries(LABELS.status).map(([k, l]) => `<option value="${k}" ${k === f.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <label class="field" for="d-version">Prévu pour la version</label>
    <input type="text" id="d-version" value="${esc(f.planned_version || '')}" placeholder="ex. 0.2.0">
    <button class="btn secondary block" id="d-vote" type="button">${f.my_vote ? '★ Je soutiens ce retour' : '☆ Moi aussi'} (${f.votes})</button>
    <div class="actions"><button class="btn danger" id="d-del" type="button">Supprimer</button>
      <span class="grow"></span><button class="btn ghost" data-close type="button">Fermer</button>
      <button class="btn" id="d-save" type="button">Enregistrer</button></div>`);
  const sheet = $('#sheet');
  bindSegs(sheet);
  $('#d-vote').onclick = async () => { await api(`feedback/${f.id}/vote`, { method: 'POST' }); closeSheet(); render(); };
  $('#d-del').onclick = async () => {
    if (!confirm('Supprimer ce retour ?')) return;
    await api(`feedback/${f.id}`, { method: 'DELETE' }); closeSheet(); toast('Supprimé'); render();
  };
  $('#d-save').onclick = async () => {
    await api(`feedback/${f.id}`, { method: 'PATCH', body: {
      description: $('#d-desc').value,
      type: $('.seg[data-name="type"]', sheet).dataset.value,
      priority: $('.seg[data-name="priority"]', sheet).dataset.value,
      status: $('#d-status').value,
      planned_version: $('#d-version').value.trim(),
    } });
    closeSheet(); toast('Enregistré'); render();
  };
}

// ---------- Nouveautés ----------
async function renderNews(view) {
  const { text } = await api('changelog');
  const html = esc(text).split('\n').map((l) => {
    if (l.startsWith('## ')) return `<h2>${l.slice(3)}</h2>`;
    if (l.startsWith('# ')) return '';
    if (l.trim().startsWith('- ')) return `<li${l.startsWith(' ') ? ' class="sub"' : ''}>${l.trim().slice(2).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</li>`;
    return l.trim() ? `<p>${l}</p>` : '';
  }).join('').replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
  view.innerHTML = `<div class="card md">${html}</div>`;
  if (state.showNews) { state.showNews = false; api('me/news-seen', { method: 'POST' }).catch(() => {}); }
}

// ---------- Réglages ----------
async function renderSettings(view) {
  const [{ users }, nt, av] = await Promise.all([api('users'), api('me/notify').catch(() => ({ prefs: {}, services: [] })), api('me/availability')]);
  const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  view.innerHTML = `
    <div class="card"><h2>Mon profil</h2>
      <label class="field" for="s-name">Nom affiché</label>
      <input type="text" id="s-name" value="${esc(state.me.display_name)}" maxlength="40">
      <label class="field">Ma couleur</label>
      <div class="swatches">${PALETTE.map((c) => `<button type="button" class="swatch" data-c="${c}" style="background:${c}" aria-label="Couleur ${c}" aria-pressed="${c === state.me.color}"></button>`).join('')}</div>
      <button class="btn block" id="s-save" type="button">Enregistrer</button>
    </div>
    <div class="card"><h2>La famille</h2>
      ${users.map((u) => `<div class="row" style="padding:6px 0"><span class="dot" style="background:${esc(u.color)}"></span><span>${esc(u.display_name)}</span></div>`).join('')}
      <p class="small muted">Chaque personne apparaît ici dès sa première ouverture de l'appli depuis son compte Home Assistant.</p>
    </div>
    <div class="card"><h2>Mon temps pour les tâches</h2>
      <p class="small muted" style="margin-top:0">Minutes disponibles par jour : le plan du jour se remplit jusque-là.</p>
      <div class="days">${DAYS.map((d, i) => `<label><span>${d}</span><input type="text" inputmode="numeric" data-day="${i}" value="${av.week[i]}"></label>`).join('')}</div>
      <button class="btn block" id="av-save" type="button">Enregistrer</button>
    </div>
    <div class="card"><h2>Notifications</h2>
      ${nt.services.length ? `
        <label class="field" for="n-svc">Mon téléphone</label>
        <select id="n-svc"><option value="">— aucune notification —</option>
          ${nt.services.map((s) => `<option value="${esc(s)}" ${s === nt.prefs.service ? 'selected' : ''}>${esc(s.replace('mobile_app_', '').replace(/_/g, ' '))}</option>`).join('')}</select>
        <label class="row" style="margin-bottom:14px"><input type="checkbox" id="n-shop" ${nt.prefs.shopping !== false ? 'checked' : ''}>
          <span>Me prévenir quand l'autre ajoute des courses (regroupé toutes les 1 min 30)</span></label>
        <label class="row" style="margin-bottom:14px;align-items:center"><input type="checkbox" id="n-morning-on" ${nt.prefs.morning ? 'checked' : ''}>
          <span class="grow">Résumé de mes tâches chaque matin à</span><input type="time" id="n-morning" value="${esc(nt.prefs.morning || '07:30')}" style="width:auto;margin:0"></label>
        <div class="actions" style="margin-top:0"><button class="btn secondary grow" id="n-test" type="button">Tester</button>
          <button class="btn grow" id="n-save" type="button">Enregistrer</button></div>`
      : '<p class="small muted" style="margin:0">Aucun téléphone trouvé dans Home Assistant (appli Companion requise).</p>'}
    </div>
    <a class="card row" href="#/nouveautes" style="text-decoration:none;color:inherit"><span class="grow"><b>Nouveautés</b>
      <div class="small muted">Ce qui a changé dans chaque version</div></span><span>›</span></a>
    <div class="card"><h2>Données</h2>
      <p class="small muted" style="margin-top:0">Les données restent sur le serveur de la maison et sont incluses dans les sauvegardes Home Assistant.</p>
      <a class="btn secondary block" href="api/export" download style="display:block;text-align:center;text-decoration:none">Exporter mes données (JSON)</a>
    </div>
    <p class="small muted" style="text-align:center">Appli Famille · version ${esc(state.version)}</p>`;
  let color = state.me.color;
  view.querySelectorAll('.swatch').forEach((s) => s.onclick = () => {
    color = s.dataset.c;
    view.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', String(x === s)));
  });
  if ($('#n-save')) {
    const saveNotify = () => api('me/notify', { method: 'PUT', body: {
      service: $('#n-svc').value, shopping: $('#n-shop').checked,
      morning: $('#n-morning-on').checked ? $('#n-morning').value : null } });
    $('#n-save').onclick = async () => { await saveNotify(); toast('Notifications enregistrées'); };
    $('#n-test').onclick = async () => {
      try { await saveNotify(); await api('me/notify/test', { method: 'POST' }); toast('Notification envoyée, regardez votre téléphone'); }
      catch (e) { toast(e.message); }
    };
  }
  $('#av-save').onclick = async () => {
    const week = [...view.querySelectorAll('[data-day]')].map((i) => Number(i.value) || 0);
    await api('me/availability', { method: 'PUT', body: { week } }); toast('Temps disponible enregistré');
  };
  $('#s-save').onclick = async () => {
    const { user } = await api('me', { method: 'PUT', body: { display_name: $('#s-name').value, color } });
    state.me = user; toast('Profil enregistré'); render();
  };
}

// ---------- Feuille (bottom sheet) ----------
function openSheet(html) {
  const d = $('#sheet');
  d.innerHTML = `<div class="inner"><div class="grabber"></div>${html}</div>`;
  d.querySelectorAll('[data-close]').forEach((b) => b.onclick = closeSheet);
  if (!d.open) d.showModal();
}
function closeSheet() { const d = $('#sheet'); if (d.open) d.close(); }
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
$('#fab').onclick = openReport;

// ---------- Temps réel ----------
function connectLive() {
  if (!window.EventSource) return;
  const es = new EventSource('api/events');
  es.onopen = () => $('#live').classList.add('on');
  es.onerror = () => $('#live').classList.remove('on');
  es.onmessage = () => liveRefresh();
}
// pas de rafraîchissement pendant qu'on tape ou qu'une fenêtre est ouverte : on le fait juste après
let refreshPending = false;
function busy() {
  const a = document.activeElement;
  return $('#sheet').open || (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'));
}
function liveRefresh() {
  if (busy()) { refreshPending = true; return; }
  refreshPending = false; render();
}
setInterval(() => { if (refreshPending) liveRefresh(); }, 1500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveRefresh(); });

// ---------- Démarrage ----------
(async function start() {
  try {
    const me = await api('me');
    state.me = me.user; state.version = me.version; state.showNews = me.showNews;
  } catch (e) {
    $('#view').innerHTML = `<div class="card">Impossible de démarrer : ${esc(e.message)}</div>`;
    return;
  }
  await render();
  connectLive();
})();
