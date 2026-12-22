'use strict';
/* ParcDesk – gestion du parc informatique : interface. © 2026 Dav Mawugbe – tous droits réservés */

// ====================================================================== Outils
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const frDate = d => { if (!d) return ''; const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ' ' + m[4] : ''}` : d; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nf = n => n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('fr-FR');
const opts = (list, sel, empty) => (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') +
  list.map(v => `<option${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(v)}</option>`).join('');
function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function qs(o) { return Object.entries(o).filter(([, v]) => v !== '' && v !== false && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v === true ? '1' : v)}`).join('&'); }
function download(url) { const a = document.createElement('a'); a.href = url; document.body.appendChild(a); a.click(); a.remove(); }

let ME = null, S = null, L = null, VIEW = 'tableau';
const FILTRES = {};

async function api(method, url, body, raw) {
  const o = { method, headers: {} };
  if (method !== 'GET') o.headers['X-ParcDesk'] = '1';
  if (raw) { o.body = raw.body; Object.assign(o.headers, raw.headers || {}); }
  else if (body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
  const r = await fetch(url, o);
  let data = null;
  try { data = await r.json(); } catch {}
  if (r.status === 401 && !url.includes('/connexion') && !url.includes('/mot-de-passe')) { showAuth(false); throw new Error('Session expirée, reconnectez-vous'); }
  if (!r.ok) throw new Error((data && data.erreur) || `Erreur ${r.status}`);
  return data;
}
function toast(msg, bad) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(t._t); t._t = setTimeout(() => (t.className = 'toast'), 3200);
}
const RANK = { lecteur: 1, editeur: 2, admin: 3 };
const can = role => RANK[ME.role] >= RANK[role];

const ICON = {
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 5v14M5 12h14"/></svg>',
  xls: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M9 13l4 5M13 13l-4 5"/></svg>',
  left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M15 18l-6-6 6-6"/></svg>',
  right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M9 18l6-6-6-6"/></svg>',
  print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2"/><rect x="6" y="14" width="12" height="7"/></svg>',
  dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12m0 0l-5-5m5 5l5-5M4 21h16"/></svg>',
};
const NAV_ICONS = {
  inventaire: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M8.5 10l2.5 2.5 4.5-5"/>',
  tableau: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  equipements: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  logiciels: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 14l-2 1.5L8 17M16 14l2 1.5-2 1.5"/>',
  stock: '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
  mouvements: '<path d="M7 7h13l-3-3M17 17H4l3 3"/>',
  tickets: '<path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 5v12" stroke-dasharray="2 2"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7"/>',
  personnes: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M16.5 14.2c2.6.1 4.4 1.8 5 4.8"/>',
  planning: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M7 14h3M14 14h3M7 17.5h3"/>',
  projets: '<path d="M4 20V6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>',
  fournisseurs: '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v8h14v-8"/>',
  contrats: '<path d="M7 3h10v18H7z"/><path d="M10 8h4M10 12h4M10 16h2"/>',
  documents: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  diffusion: '<path d="M3 10v4a1 1 0 0 0 1 1h3l5 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  parametres: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
};
const NAV = [
  { v: 'tableau', l: 'Tableau de bord' },
  { s: 'Parc' }, { v: 'equipements', l: 'Équipements' }, { v: 'inventaire', l: 'Postes à valider' }, { v: 'logiciels', l: 'Logiciels' }, { v: 'stock', l: 'Stock et quantités' }, { v: 'mouvements', l: 'Mouvements de stock' },
  { s: 'Assistance' }, { v: 'tickets', l: 'Tickets' }, { v: 'diffusion', l: 'Diffusion de messages' }, { v: 'notes', l: 'Journal de bord' },
  { s: 'Équipe' }, { v: 'personnes', l: 'Personnes' }, { v: 'planning', l: 'Planning IT' },
  { s: 'Gestion' }, { v: 'projets', l: 'Projets' }, { v: 'fournisseurs', l: 'Fournisseurs' }, { v: 'contrats', l: 'Contrats' }, { v: 'documents', l: 'Documents' },
  { s: 'Administration' }, { v: 'parametres', l: 'Paramètres' },
];
const INTROS = {
  equipements: 'Matériel suivi un par un : postes, serveurs, écrans, imprimantes, casques, réseau, téléphonie… Cliquez sur une ligne pour voir la fiche, l’attribuer à une personne ou ouvrir un ticket.',
  logiciels: 'Logiciels remontés par GLPI ou saisis à la main, avec le nombre d’installations et de licences.',
  tickets: 'Demandes d’assistance et incidents : prise en charge, suivi, solution.',
  notes: 'Mémoire du service : incidents avec leur cause et leur solution, actions importantes, interventions, procédures.',
  personnes: 'Annuaire des collaborateurs : chaque personne peut se voir attribuer des équipements et ouvrir des tickets.',
  projets: 'Projets du service informatique avec leurs tâches, échéances et documents.',
  fournisseurs: 'Fournisseurs, opérateurs et prestataires, avec leurs contacts, contrats et documents.',
  contrats: 'Contrats de maintenance, abonnements, licences… avec alerte avant échéance.',
  documents: 'Procédures, contrats, factures, devis, schémas réseau… stockés sur le serveur.',
};

// ====================================================================== Badges
const BADGES = {
  'En service': 'b-ok', 'En stock': 'b-info', 'En réparation': 'b-warn', 'En panne': 'b-bad', 'Hors service': 'b-bad', 'À vérifier': 'b-warn',
  'Nouveau': 'b-info', 'En cours': 'b-warn', 'En attente': 'b-vio', 'Résolu': 'b-ok', 'Clos': '',
  'Critique': 'b-bad', 'Haute': 'b-warn', 'Normale': 'b-info', 'Basse': '',
  'Majeure': 'b-bad', 'Moyenne': 'b-warn', 'Mineure': '',
  'À lancer': '', 'En pause': 'b-vio', 'Terminé': 'b-ok', 'Abandonné': '',
  'Actif': 'b-ok', 'Parti': '', 'À renouveler': 'b-warn', 'Expiré': 'b-bad', 'Résilié': '',
  'Application': 'b-info', 'Composant système': '',
  'Info': 'b-info', 'Important': 'b-warn', 'Urgent': 'b-bad', 'Annulé': '', 'Terminé ': '',
};
const badge = v => v ? `<span class="badge ${BADGES[v] ?? ''}">${esc(v)}</span>` : '';
const BADGE_FIELDS = new Set(['statut', 'priorite', 'gravite', 'type']);
function cell(f, r) {
  const v = r[f.k];
  if (f.type === 'ref' || f.type === 'user') return esc(r[f.k + '__label'] || '');
  if (f.type === 'bool') return v ? '✓' : '';
  if (f.type === 'percent') return v === null || v === undefined ? '' : `<div class="prog"><div class="track"><div class="fill" style="width:${Math.min(100, v)}%"></div></div><span>${v} %</span></div>`;
  if (f.type === 'date') {
    if (!v) return '';
    const late = ['echeance', 'date_fin', 'fin_garantie', 'expiration_licence'].includes(f.k) && v < today() && !['Terminé', 'Abandonné', 'Résilié', 'Expiré'].includes(r.statut);
    return `<span class="${late ? 'late' : ''}">${frDate(v)}</span>`;
  }
  if (f.k === 'created_at') return `<span class="small muted">${frDate(v)}</span>`;
  if (f.type === 'num') return nf(v);
  if (BADGE_FIELDS.has(f.k) && f.type === 'select') return badge(v);
  if (['code', 'num_serie', 'numero', 'adresse_ip'].includes(f.k)) return `<span class="mono">${esc(v)}</span>`;
  return esc(v);
}

// ====================================================================== Fenêtres
function modal({ title, body, size, footer, onClose }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-bg';
  wrap.innerHTML = `<div class="modal ${size || ''}" role="dialog" aria-modal="true"><header><h3>${esc(title)}</h3><button class="x" type="button" aria-label="Fermer">×</button></header>
    <form novalidate autocomplete="off"><div class="body"><div class="err hidden" data-err></div>${body}</div>${footer !== null ? `<footer>${footer || ''}</footer>` : ''}</form></div>`;
  $('#modal-root').appendChild(wrap);
  const close = () => { wrap.remove(); if (onClose) onClose(); };
  $('.x', wrap).onclick = close;
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
  const form = $('form', wrap);
  const showErr = m => { const e = $('[data-err]', wrap); e.textContent = m; e.classList.remove('hidden'); wrap.scrollTop = 0; };
  const first = $('input:not([type=hidden]):not([disabled]),select:not([disabled]),textarea:not([disabled])', wrap);
  if (first && !('ontouchstart' in window)) setTimeout(() => first.focus(), 30);
  return { wrap, form, close, showErr };
}
function confirmBox(message, okLabel = 'Confirmer') {
  return new Promise(resolve => {
    const m = modal({ title: 'Confirmation', size: 'sm', body: `<p style="margin:0 0 12px">${esc(message)}</p>`,
      footer: `<button type="button" class="btn" data-no>Annuler</button><button type="submit" class="btn danger">${esc(okLabel)}</button>` });
    $('[data-no]', m.wrap).onclick = () => { m.close(); resolve(false); };
    m.form.onsubmit = e => { e.preventDefault(); m.close(); resolve(true); };
  });
}
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const all = $$('.modal-bg'); if (!all.length) return;
  e.preventDefault(); $('.x', all[all.length - 1]).click();
});
const formData = f => Object.fromEntries(new FormData(f).entries());

// ====================================================================== Authentification
async function boot() {
  const e = await api('GET', '/api/etat');
  if (e.user) { ME = e.user; return startApp(); }
  showAuth(e.installation, e);
}
function showAuth(installation, etat) {
  const pre = !!(etat && etat.preconfiguree);
  $('#setup-org').classList.toggle('hidden', pre);
  $$('#setup-org [required]').forEach(i => { i.required = !pre; });
  $('#setup-pre').classList.toggle('hidden', !pre);
  $('#f-setup p.sub').textContent = pre ? 'Créez le compte administrateur.' : "Renseignez l'entreprise qui utilise ParcDesk, puis créez le compte administrateur.";
  if (pre) $('#setup-pre').textContent = `Base préconfigurée pour ${etat.organisation} (${(etat.sites || []).join(', ')}). Il ne reste qu'à créer le compte administrateur.`;
  if (installation && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    $('#setup-pre').classList.remove('hidden');
    $('#setup-pre').textContent = "Par sécurité, la première installation se fait sur le serveur lui-même : ouvrez http://localhost:" + (location.port || '80') + " sur le serveur.";
    $$('#f-setup input, #f-setup textarea, #f-setup button').forEach(x => { x.disabled = true; });
  }
  $('#app').classList.add('hidden'); $('#auth').classList.remove('hidden');
  $('#f-login').classList.toggle('hidden', !!installation);
  $('#f-setup').classList.toggle('hidden', !installation);
  setTimeout(() => { const i = $(installation ? '#f-setup input' : '#f-login input'); if (i) i.focus(); }, 30);
}
$('#f-login').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.target, err = $('[data-err]', f);
  try { await api('POST', '/api/connexion', formData(f)); f.reset(); err.classList.add('hidden'); boot(); }
  catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
};
$('#f-setup').onsubmit = async ev => {
  ev.preventDefault();
  const f = ev.target, err = $('[data-err]', f), d = formData(f);
  try {
    if (d.password !== d.password2) throw new Error('Les deux mots de passe ne correspondent pas');
    await api('POST', '/api/installation', { organisation: d.organisation, sites: d.sites, nom: d.nom, username: d.username, password: d.password });
    f.reset(); boot();
  } catch (e) { err.textContent = e.message; err.classList.remove('hidden'); }
};
$('#btn-logout').onclick = async () => { await api('POST', '/api/deconnexion').catch(() => {}); ME = null; showAuth(false); };
$('#btn-pw').onclick = () => {
  const m = modal({ title: 'Changer mon mot de passe', size: 'sm', body: `
    <label class="f"><span>Mot de passe actuel</span><input type="password" name="actuel" required autocomplete="current-password"></label>
    <label class="f"><span>Nouveau mot de passe (8 caractères min.)</span><input type="password" name="nouveau" required autocomplete="new-password"></label>
    <label class="f"><span>Confirmer</span><input type="password" name="nouveau2" required autocomplete="new-password"></label>`,
    footer: `<button type="submit" class="btn primary">Enregistrer</button>` });
  m.form.onsubmit = async e => {
    e.preventDefault(); const d = formData(m.form);
    try { if (d.nouveau !== d.nouveau2) throw new Error('Les deux mots de passe ne correspondent pas'); await api('POST', '/api/mot-de-passe', d); m.close(); toast('Mot de passe modifié'); }
    catch (er) { m.showErr(er.message); }
  };
};
$('#menu-btn').onclick = () => $('#side').classList.toggle('open');

async function loadSchema() {
  S = await api('GET', '/api/schema'); L = S.listes;
  const org = S.parametres && S.parametres.organisation;
  $$('.org-sub').forEach(e => { e.textContent = org || 'Parc informatique'; });
  document.title = 'ParcDesk' + (org ? ' – ' + org : '');
}
async function startApp() {
  $('#auth').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#who').textContent = ME.nom;
  $('#who-role').textContent = { admin: 'Administrateur', editeur: 'Technicien / éditeur', lecteur: 'Lecture seule', superviseur: 'Superviseur' }[ME.role];
  await loadSchema();
  $('#nav').innerHTML = NAV.map(n => n.s ? `<div class="sec">${esc(n.s)}</div>` :
    `<button type="button" data-view="${n.v}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${NAV_ICONS[n.v]}</svg>${esc(n.l)}${n.v === 'tickets' ? '<span class="count hidden" id="nav-tickets"></span>' : n.v === 'inventaire' ? '<span class="count hidden" id="nav-inventaire"></span>' : ''}</button>`).join('');
  const v = location.hash.slice(1);
  go(NAV.some(n => n.v === v) ? v : 'tableau');
  refreshCounters();
}
$('#nav').onclick = e => { const b = e.target.closest('button[data-view]'); if (b) go(b.dataset.view); };
window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (ME && v && v !== VIEW && NAV.some(n => n.v === v)) go(v); });
async function refreshCounters() {
  try {
    const t = await api('GET', '/api/e/tickets?ouverts=1&statut=Nouveau');
    const b = $('#nav-tickets'); if (!b) return;
    b.textContent = t.length; b.classList.toggle('hidden', !t.length); b.title = `${t.length} ticket(s) nouveau(x)`;
    const v = await api('GET', '/api/inventaire/a-valider');
    const c = $('#nav-inventaire');
    if (c) { const n = v.equipements.length; c.textContent = n; c.classList.toggle('hidden', !n); c.title = `${n} équipement(s) remonté(s) par les postes, à valider`; }
  } catch {}
}
function go(view) {
  VIEW = view; if (location.hash.slice(1) !== view) history.replaceState(null, '', '#' + view);
  $$('#nav button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('#side').classList.remove('open');
  window.scrollTo(0, 0);
  const special = { inventaire: viewInventaire, tableau: viewTableau, diffusion: viewDiffusion, stock: viewStock, mouvements: viewMouvements, planning: viewPlanning, parametres: viewParametres };
  if (special[view]) return special[view]();
  if (S.entites[view]) return viewEntite(view);
  viewTableau();
}
function header(title, actions = '', intro = '') {
  return `<div class="top"><h2>${esc(title)}</h2><div class="actions">${actions}</div></div>${intro ? `<p class="intro">${esc(intro)}</p>` : '<div style="height:10px"></div>'}`;
}
const rerender = () => go(VIEW);

// ====================================================================== Recherche globale
{
  const input = $('#gsearch'), box = $('#gresults');
  let sel = -1;
  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) { box.classList.add('hidden'); return; }
    const res = await api('GET', '/api/recherche?q=' + encodeURIComponent(q)).catch(() => []);
    box.innerHTML = res.length ? res.map(g => `<div class="grp">${esc(g.label)}</div>` + g.lignes.map(l => `<button type="button" data-e="${g.entite}" data-id="${l.id}">${esc(l.libelle)}${l.sous ? `<small>${esc(l.sous)}</small>` : ''}</button>`).join('')).join('')
      : '<div class="empty">Aucun résultat</div>';
    box.classList.remove('hidden'); sel = -1;
  }, 220);
  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2) run(); });
  input.addEventListener('keydown', e => {
    const items = $$('button', box);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(items.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); items.forEach((b, i) => b.classList.toggle('sel', i === sel)); }
    if (e.key === 'Enter' && items[sel >= 0 ? sel : 0]) { e.preventDefault(); items[sel >= 0 ? sel : 0].click(); }
    if (e.key === 'Escape') box.classList.add('hidden');
  });
  box.addEventListener('click', e => { const b = e.target.closest('button[data-e]'); if (!b) return; box.classList.add('hidden'); input.value = ''; openForm(b.dataset.e, Number(b.dataset.id)); });
  document.addEventListener('mousedown', e => { if (!e.target.closest('.gsearch')) box.classList.add('hidden'); });
}

// ====================================================================== Tableau de bord
async function viewTableau() {
  const main = $('#main');
  main.innerHTML = header('Tableau de bord', `<button class="btn accent" id="x-all">${ICON.xls}Exporter tout en Excel</button>`) + '<div class="empty">Chargement…</div>';
  const t = await api('GET', '/api/tableau-de-bord');
  const bars = rows => {
    if (!rows.length) return '<div class="empty">Aucune donnée</div>';
    const max = Math.max(...rows.map(r => r.n));
    return '<div class="bars">' + rows.map(r => `<div class="row"><div><div class="lab">${esc(r.cle)}</div><div class="track"><div class="fill" style="width:${(r.n / max * 100).toFixed(1)}%"></div></div></div><div class="n">${r.n}</div></div>`).join('') + '</div>';
  };
  const P = t.parc, T = t.tickets;
  const alerts = [
    ...(t.aValider ? [{ t: `Inventaire automatique : ${t.aValider} équipement(s) remonté(s) par les postes à valider`, b: 'À valider', c: 'b-warn', go: () => go('inventaire') }] : []),
    ...t.alertes.stock.map(a => ({ t: `Stock bas : ${a.designation}${a.site ? ' (' + a.site + ')' : ''}`, b: `${a.qte_stock} / seuil ${a.seuil_alerte}`, c: 'b-bad', go: () => go('stock') })),
    ...t.alertes.contrats.map(a => ({ t: `Contrat : ${a.objet}${a.fournisseur ? ' – ' + a.fournisseur : ''}`, b: frDate(a.date_fin), c: a.date_fin < today() ? 'b-bad' : 'b-warn', go: () => openForm('contrats', a.id) })),
    ...t.alertes.projets.map(a => ({ t: `Projet en retard : ${a.nom}`, b: frDate(a.echeance), c: 'b-bad', go: () => openForm('projets', a.id) })),
    ...t.alertes.garanties.map(a => ({ t: `Garantie : ${a.code} – ${a.designation}`, b: frDate(a.fin_garantie), c: 'b-warn', go: () => openForm('equipements', a.id) })),
    ...t.alertes.licences.map(a => ({ t: `Licence : ${a.nom}`, b: frDate(a.expiration_licence), c: 'b-warn', go: () => openForm('logiciels', a.id) })),
  ];
  main.innerHTML = header('Tableau de bord', `<button class="btn accent" id="x-all">${ICON.xls}Exporter tout en Excel</button>`) +
    (!P.total && can('admin') ? `<div class="note">Le parc est vide : importez vos exports GLPI depuis Paramètres → Import GLPI, ou ajoutez vos équipements depuis « Équipements ».</div>` : '') + `
    <div class="grid kpis">
      <div class="card kpi" data-go="equipements"><div class="l">Équipements</div><div class="v">${nf(P.total || 0)}</div><div class="s">${nf(P.service || 0)} en service · ${nf(P.attribues || 0)} attribués</div></div>
      <div class="card kpi ${P.panne ? 'alert' : ''}" data-go="equipements" data-f="statut=En panne"><div class="l">En panne / réparation</div><div class="v">${nf(P.panne || 0)}</div><div class="s">${nf(P.verifier || 0)} à vérifier · ${nf(P.hs || 0)} hors service</div></div>
      <div class="card kpi ${T.urgents ? 'alert' : ''}" data-go="tickets"><div class="l">Tickets ouverts</div><div class="v">${nf(T.ouverts || 0)}</div><div class="s">${nf(T.non_assignes || 0)} non pris en charge · ${nf(T.urgents || 0)} urgents</div></div>
      <div class="card kpi" data-go="stock"><div class="l">Matériel en stock</div><div class="v">${nf(t.stock.stock)}</div><div class="s">${nf(t.stock.service)} en service · ${t.alertes.stock.length} en stock bas</div></div>
    </div>
    <div class="grid cols3" style="margin-top:14px">
      <div class="card"><h3>Tickets à traiter <button class="linkbtn" data-go="tickets">Tout voir</button></h3>${t.ticketsOuverts.length ? '<ul class="list-plain">' + t.ticketsOuverts.map(x => `<li class="click" data-open="tickets:${x.id}"><span><span class="mono">${esc(x.numero)}</span> ${esc(x.titre)}<br><span class="small muted">${esc(x.demandeur_id__label || x.demandeur_nom || '')}${x.site ? ' · ' + esc(x.site) : ''}${x.technicien_id__label ? ' · ' + esc(x.technicien_id__label) : ' · non assigné'}</span></span>${badge(x.priorite)}</li>`).join('') + '</ul>' : '<div class="empty">Aucun ticket ouvert</div>'}</div>
      <div class="card"><h3>Planning du jour <button class="linkbtn" data-go="planning">Planning</button></h3>${t.planningJour.length ? '<ul class="list-plain">' + t.planningJour.map(p => `<li><b>${esc(p.nom)}</b><span class="${p.valeur ? '' : 'muted'}">${esc(p.valeur || 'non planifié')}</span></li>`).join('') + '</ul>' : '<div class="empty">Aucun membre</div>'}</div>
      <div class="card"><h3>Alertes</h3>${alerts.length ? '<ul class="list-plain">' + alerts.slice(0, 10).map((a, i) => `<li class="click" data-alert="${i}"><span>${esc(a.t)}</span><span class="badge ${a.c}">${esc(a.b)}</span></li>`).join('') + '</ul>' : '<div class="empty">Rien à signaler</div>'}</div>
    </div>
    <div class="grid cols2" style="margin-top:14px">
      <div class="card"><h3>Parc actif par catégorie</h3>${bars(t.parCategorie)}</div>
      <div class="card"><h3>Projets en cours <button class="linkbtn" data-go="projets">Tout voir</button></h3>${t.projets.length ? '<ul class="list-plain">' + t.projets.map(p => `<li class="click" data-open="projets:${p.id}"><span>${esc(p.nom)}<br><span class="small muted">${esc(p.statut)}${p.echeance ? ' · échéance ' + frDate(p.echeance) : ''}</span></span><span style="width:120px">${cell({ k: 'avancement', type: 'percent' }, { avancement: p.avancement || 0 })}</span></li>`).join('') + '</ul>' : '<div class="empty">Aucun projet en cours</div>'}</div>
      <div class="card"><h3>Messages diffusés en cours <button class="linkbtn" data-go="diffusion">Diffusion</button></h3>
        <p class="small muted" style="margin:-6px 0 8px">${nf((t.postes && t.postes.en_ligne) || 0)} poste(s) en ligne sur ${nf((t.postes && t.postes.total) || 0)} équipé(s) de l'application</p>
        ${t.diffusions && t.diffusions.length ? '<ul class="list-plain">' + t.diffusions.map(d => `<li class="click" data-diff="${d.id}"><span>${esc(d.titre)}<br><span class="small muted">${nf(d.lus)} lecture(s)</span></span>${badge(d.niveau)}</li>`).join('') + '</ul>' : '<div class="empty">Aucun message en cours</div>'}</div>
      <div class="card"><h3>Journal de bord <button class="linkbtn" data-go="notes">Tout voir</button></h3>${t.journal.length ? '<ul class="list-plain">' + t.journal.map(n => `<li class="click" data-open="notes:${n.id}"><span>${esc(n.titre)}<br><span class="small muted">${frDate(n.date_evenement)} · ${esc(n.type || '')}${n.site ? ' · ' + esc(n.site) : ''}</span></span>${badge(n.gravite)}</li>`).join('') + '</ul>' : '<div class="empty">Aucune fiche</div>'}</div>
    </div>`;
  $('#x-all').onclick = () => download('/api/export?type=complet');
  $$('[data-go]', main).forEach(el => el.onclick = () => {
    if (el.dataset.f) { const [k, v] = el.dataset.f.split('='); FILTRES[el.dataset.go] = { ...(FILTRES[el.dataset.go] || {}), [k]: v }; }
    go(el.dataset.go);
  });
  $$('[data-open]', main).forEach(el => el.onclick = () => { const [e, id] = el.dataset.open.split(':'); openForm(e, Number(id), null, viewTableau); });
  $$('[data-alert]', main).forEach(el => el.onclick = () => alerts[el.dataset.alert].go());
  $$('[data-diff]', main).forEach(el => el.onclick = () => openDiffusion(Number(el.dataset.diff), viewTableau));
}

// ====================================================================== Listes génériques
const DEFAUT_FILTRES = { tickets: { ouverts: true }, logiciels: { type: 'Application' }, personnes: { statut: 'Actif' } };
const optCache = {};
async function options(entite) {
  if (!optCache[entite]) optCache[entite] = api('GET', '/api/options/' + entite);
  return optCache[entite];
}
const invalidate = entite => { delete optCache[entite]; };

async function viewEntite(name) {
  const E = S.entites[name], main = $('#main');
  const st = FILTRES[name] = FILTRES[name] || { q: '', ...(DEFAUT_FILTRES[name] || {}) };
  const filt = E.fields.filter(f => f.filter && ['select', 'ref', 'user'].includes(f.type));
  main.innerHTML = header(E.label,
    `<button class="btn" id="x-ent">${ICON.xls}Exporter en Excel</button>` + (can('editeur') ? `<button class="btn primary" id="add-ent">${ICON.plus}${E.genre === 'f' ? 'Nouvelle' : 'Nouvel'} ${esc(E.singulier)}</button>` : ''), INTROS[name]) + `
    <div class="toolbar">
      <input type="search" id="f-q" placeholder="Rechercher…" value="${esc(st.q)}">
      ${filt.map(f => `<select data-f="${f.k}" title="${esc(f.label)}"><option value="">${esc(f.label)} : tous</option></select>`).join('')}
      ${name === 'tickets' ? `<label class="chk"><input type="checkbox" id="f-ouv" ${st.ouverts ? 'checked' : ''}> Ouverts seulement</label>` : ''}
      <span class="count" id="f-count"></span>
    </div>
    <div class="tablewrap" id="tbl"><div class="empty">Chargement…</div></div>`;
  // remplissage des filtres
  for (const f of filt) {
    const sel = $(`select[data-f="${f.k}"]`, main);
    let list;
    if (f.type === 'select') list = (L[f.opts] || []).map(v => [v, v]);
    else if (f.type === 'user') list = S.techniciens.map(u => [u.id, u.nom]);
    else list = (await options(f.ref)).map(o => [o.id, o.label]);
    if (f.type !== 'select') list.unshift(['aucun', '— Aucun —']);
    sel.insertAdjacentHTML('beforeend', list.map(([v, l]) => `<option value="${esc(v)}" ${String(st[f.k] ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join(''));
    if (st[f.k] && !list.some(([v]) => String(v) === String(st[f.k]))) sel.insertAdjacentHTML('beforeend', `<option selected>${esc(st[f.k])}</option>`);
    sel.onchange = () => { st[f.k] = sel.value; reload(); };
  }
  const cols = E.fields.filter(f => f.list).slice(0, 9);
  let rows = [], shown = 200;
  const draw = () => {
    $('#f-count').textContent = `${nf(rows.length)} ${rows.length > 1 ? E.label.toLowerCase() : E.singulier}`;
    if (!rows.length) { $('#tbl').innerHTML = `<div class="empty">Aucun élément${Object.values(st).some(Boolean) ? ' pour ces filtres' : ''}.</div>`; return; }
    $('#tbl').innerHTML = `<table><thead><tr>${cols.map(f => `<th class="${['int', 'num'].includes(f.type) ? 'num' : ''}">${esc(f.label)}</th>`).join('')}</tr></thead><tbody>
      ${rows.slice(0, shown).map(r => `<tr class="click" data-id="${r.id}">${cols.map(f => `<td class="${['int', 'num'].includes(f.type) ? 'num' : ''}">${cell(f, r)}</td>`).join('')}</tr>`).join('')}
      </tbody></table>${rows.length > shown ? `<div class="more"><button class="btn small" id="more">Afficher plus (${nf(rows.length - shown)} restants)</button></div>` : ''}`;
    if ($('#more')) $('#more').onclick = () => { shown += 300; draw(); };
  };
  const reload = async () => {
    const p = { ...st };
    rows = await api('GET', `/api/e/${name}?` + qs(p));
    shown = 200; draw();
  };
  $('#tbl').onclick = e => { const tr = e.target.closest('tr[data-id]'); if (tr) openForm(name, Number(tr.dataset.id), null, reload); };
  $('#f-q').addEventListener('input', debounce(e => { st.q = e.target.value; reload(); }));
  if ($('#f-ouv')) $('#f-ouv').onchange = e => { st.ouverts = e.target.checked; reload(); };
  $('#x-ent').onclick = () => download(`/api/export?type=${name}&` + qs(st));
  if ($('#add-ent')) $('#add-ent').onclick = () => openForm(name, null, {}, reload);
  reload();
}

// ====================================================================== Formulaires génériques
function inputHtml(f, v, ro, rowLabel) {
  const dis = ro ? 'disabled' : '';
  const aide = f.aide ? `<span class="aide">${esc(f.aide)}</span>` : '';
  const wide = f.type === 'textarea' ? 'span2' : '';
  const lab = `<span>${esc(f.label)}${f.required ? ' *' : ''}</span>`;
  switch (f.type) {
    case 'readonly': return `<label class="f ${wide}">${lab}<div class="ro">${f.k === 'created_at' || f.k === 'resolu_le' || f.k === 'glpi_maj' ? frDate(v) : esc(v || '—')}</div></label>`;
    case 'textarea': return `<label class="f span2">${lab}<textarea name="${f.k}" ${dis} rows="${f.k === 'description' ? 4 : 3}">${esc(v)}</textarea>${aide}</label>`;
    case 'select': {
      const list = [...(L[f.opts] || [])]; if (v && !list.includes(v)) list.unshift(v);
      return `<label class="f">${lab}<select name="${f.k}" ${dis}>${opts(list, v, '—')}</select>${aide}</label>`;
    }
    case 'user': return `<label class="f">${lab}<select name="${f.k}" ${dis}><option value="">—</option>${S.techniciens.map(u => `<option value="${u.id}" ${Number(v) === u.id ? 'selected' : ''}>${esc(u.nom)}</option>`).join('')}${v && !S.techniciens.some(u => u.id === Number(v)) ? `<option value="${v}" selected>${esc(rowLabel || 'Utilisateur ' + v)}</option>` : ''}</select>${aide}</label>`;
    case 'ref': return `<label class="f">${lab}<input type="text" data-ref="${f.ref}" data-k="${f.k}" list="dl-${f.k}" value="${esc(rowLabel || '')}" placeholder="Tapez pour rechercher…" ${dis}><input type="hidden" name="${f.k}" value="${esc(v ?? '')}"><datalist id="dl-${f.k}"></datalist>${aide}</label>`;
    case 'bool': return `<label class="f"><span>&nbsp;</span><span style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" name="${f.k}" value="1" ${v ? 'checked' : ''} ${dis}> ${esc(f.label)}</span></label>`;
    case 'int': case 'percent': return `<label class="f">${lab}<input type="number" min="0" ${f.type === 'percent' ? 'max="100"' : ''} step="1" name="${f.k}" value="${esc(v ?? '')}" ${dis}>${aide}</label>`;
    case 'num': return `<label class="f">${lab}<input type="text" inputmode="decimal" name="${f.k}" value="${esc(v ?? '')}" ${dis}>${aide}</label>`;
    case 'date': return `<label class="f">${lab}<input type="date" name="${f.k}" value="${esc(v || '')}" ${dis}>${aide}</label>`;
    case 'email': return `<label class="f">${lab}<input type="email" name="${f.k}" value="${esc(v || '')}" ${dis}>${aide}</label>`;
    case 'tel': return `<label class="f">${lab}<input type="tel" name="${f.k}" value="${esc(v || '')}" ${dis}>${aide}</label>`;
    default: return `<label class="f">${lab}<input type="text" name="${f.k}" value="${esc(v || '')}" ${dis}>${aide}</label>`;
  }
}
async function bindRefs(wrap) {
  for (const inp of $$('input[data-ref]', wrap)) {
    const list = await options(inp.dataset.ref);
    const counts = {};
    list.forEach(o => { counts[o.label] = (counts[o.label] || 0) + 1; });
    const lab = o => counts[o.label] > 1 ? `${o.label} (${[o.info, o.site].filter(Boolean).join(', ') || '#' + o.id})` : o.label;
    const map = new Map(list.map(o => [lab(o), o.id]));
    $(`#dl-${inp.dataset.k}`, wrap).innerHTML = [...map.keys()].map(l => `<option value="${esc(l)}">`).join('');
    const hid = $(`input[type=hidden][name="${inp.dataset.k}"]`, wrap);
    const cur = list.find(o => String(o.id) === hid.value);
    if (cur) inp.value = lab(cur);
    inp.addEventListener('input', () => { hid.value = inp.value.trim() ? (map.get(inp.value.trim()) ?? '__inconnu') : ''; });
  }
}
function collect(form, E) {
  const d = formData(form);
  for (const f of E.fields) {
    if (f.type === 'bool') d[f.k] = !!form.elements[f.k] && form.elements[f.k].checked;
    if (f.type === 'ref' && d[f.k] === '__inconnu') throw new Error(`${f.label} : choisissez une valeur dans la liste proposée`);
  }
  return d;
}

async function openForm(name, id, preset, onDone) {
  const E = S.entites[name];
  if (!E) return;
  let row = preset ? { ...preset } : {};
  if (id) {
    try { row = await api('GET', `/api/e/${name}/${id}`); } catch (e) { return toast(e.message, true); }
  } else {
    for (const f of E.fields) if (row[f.k] === undefined && f.def !== undefined) row[f.k] = f.def === '@today' ? today() : f.def;
  }
  const ro = !can('editeur');
  const sections = [];
  for (const f of E.fields) {
    if (!id && f.type === 'readonly') continue;
    let s = sections.find(x => x.t === (f.section || ''));
    if (!s) sections.push(s = { t: f.section || '', f: [] });
    s.f.push(f);
  }
  const titre = id ? (row.numero ? `${row.numero} – ${row.titre}` : row.code ? `${row.code} – ${row.designation}` : row.nom || row.titre || row.objet || row.designation || E.singulier)
    : `${E.genre === 'f' ? 'Nouvelle' : 'Nouvel'} ${E.singulier}`;
  const rel = row.__related || [];
  const body = sections.map(s => `<fieldset>${s.t ? `<legend>${esc(s.t)}</legend>` : ''}<div class="fgrid">${s.f.map(f => inputHtml(f, row[f.k], ro, row[f.k + '__label'])).join('')}</div></fieldset>`).join('') +
    (name === 'documents' ? `<fieldset><legend>Fichier joint</legend>${row.fichier_nom ? `<p style="margin:0 0 8px">${esc(row.fichier_nom)} <span class="muted small">(${nf(Math.round((row.fichier_taille || 0) / 1024))} Ko)</span> — <a href="/api/documents/${row.id}/fichier">${ICON.dl.replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px"')} Télécharger</a></p>` : ''}${ro ? '' : `<label class="f"><span>${row.fichier_nom ? 'Remplacer le fichier' : 'Fichier'} (50 Mo max.)</span><input type="file" id="doc-file"></label>`}</fieldset>` : '') +
    '<div id="extras"></div>';
  const footer = (id && can('admin') ? '<button type="button" class="btn danger left" data-del>Supprimer</button>' : '') +
    (id && name === 'tickets' && can('editeur') ? '<button type="button" class="btn" data-journal>Créer une fiche au journal</button>' : '') +
    (ro ? '<button type="button" class="btn" data-close>Fermer</button>' : `${!id ? '<button type="button" class="btn" data-again>Enregistrer et ajouter un autre</button>' : ''}<button type="submit" class="btn primary">Enregistrer</button>`);
  const m = modal({ title: titre, size: rel.length || name === 'tickets' ? 'lg' : '', body, footer });
  if ($('[data-close]', m.wrap)) $('[data-close]', m.wrap).onclick = m.close;
  bindRefs(m.wrap);
  const done = () => { if (onDone) onDone(); else if (VIEW === name) rerender(); };

  // ----- extras : suivis de ticket, tâches de projet, listes liées
  const ex = $('#extras', m.wrap);
  if (id) {
    const suivis = (rel.find(r => r.suivis) || {}).suivis;
    if (suivis) {
      const drawS = list => {
        $('#suivis', m.wrap).innerHTML = list.map(s => `<li class="${s.systeme ? 'sys' : ''}"><div class="meta">${frDate(s.date)} · ${esc(s.auteur || '')}</div><div class="t">${esc(s.texte)}</div></li>`).join('');
      };
      ex.insertAdjacentHTML('beforeend', `<div class="rel"><h4>Suivi du ticket</h4><ul class="timeline" id="suivis"></ul>${ro ? '' : `<div class="addrow"><textarea id="suivi-txt" rows="2" placeholder="Ajouter un commentaire, une action réalisée…"></textarea><button type="button" class="btn" id="suivi-add">Ajouter</button></div>`}</div>`);
      drawS(suivis);
      if ($('#suivi-add', m.wrap)) $('#suivi-add', m.wrap).onclick = async () => {
        const t = $('#suivi-txt', m.wrap).value.trim(); if (!t) return;
        try { drawS(await api('POST', `/api/tickets/${id}/suivi`, { texte: t })); $('#suivi-txt', m.wrap).value = ''; } catch (e) { m.showErr(e.message); }
      };
    }
    const taches = (rel.find(r => r.taches) || {}).taches;
    if (taches) {
      ex.insertAdjacentHTML('beforeend', `<div class="rel"><h4>Tâches <span class="small muted" id="t-cnt"></span></h4><ul class="checklist" id="taches"></ul>${ro ? '' : `<div class="addrow"><input type="text" id="t-new" placeholder="Nouvelle tâche…"><input type="date" id="t-date" style="max-width:160px"><button type="button" class="btn" id="t-add">Ajouter</button></div>`}</div>`);
      let list = taches;
      const drawT = () => {
        $('#t-cnt', m.wrap).textContent = list.length ? `${list.filter(t => t.fait).length} / ${list.length} faites` : '';
        $('#taches', m.wrap).innerHTML = list.map(t => `<li class="${t.fait ? 'done' : ''}"><input type="checkbox" data-t="${t.id}" ${t.fait ? 'checked' : ''} ${ro ? 'disabled' : ''}><span>${esc(t.titre)}</span>${t.echeance ? `<span class="small ${!t.fait && t.echeance < today() ? 'late' : 'muted'}" style="flex:none">${frDate(t.echeance)}</span>` : ''}${ro ? '' : `<button type="button" class="linkbtn" data-tdel="${t.id}" title="Supprimer">×</button>`}</li>`).join('') || '<li class="muted">Aucune tâche</li>';
      };
      const reloadT = async () => { list = await api('GET', `/api/e/taches?projet_id=${id}`); drawT(); };
      drawT();
      $('#taches', m.wrap).onclick = async e => {
        const cb = e.target.closest('[data-t]'), del = e.target.closest('[data-tdel]');
        try {
          if (cb) { const t = list.find(x => x.id == cb.dataset.t); await api('PUT', `/api/e/taches/${t.id}`, { fait: cb.checked }); await reloadT(); }
          if (del) { await api('DELETE', `/api/e/taches/${del.dataset.tdel}`); await reloadT(); }
        } catch (er) { m.showErr(er.message); }
      };
      if ($('#t-add', m.wrap)) {
        const add = async () => {
          const titre = $('#t-new', m.wrap).value.trim(); if (!titre) return;
          try { await api('POST', '/api/e/taches', { projet_id: id, titre, echeance: $('#t-date', m.wrap).value, ordre: list.length }); $('#t-new', m.wrap).value = ''; $('#t-date', m.wrap).value = ''; await reloadT(); } catch (er) { m.showErr(er.message); }
        };
        $('#t-add', m.wrap).onclick = add;
        $('#t-new', m.wrap).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      }
    }
    for (const r of rel.filter(x => x.entite)) {
      const RE = S.entites[r.entite];
      const cols = RE.fields.filter(f => f.list && f.k !== r.champ).slice(0, 5);
      const presetSite = row.site ? { site: row.site } : {};
      const addBtn = can('editeur') ? (name === 'personnes' && r.entite === 'equipements'
        ? `<button type="button" class="btn small" data-assign>Attribuer un équipement</button>`
        : `<button type="button" class="btn small" data-add="${r.entite}:${r.champ}">${ICON.plus}Ajouter</button>`) : '';
      ex.insertAdjacentHTML('beforeend', `<div class="rel"><h4><span>${esc(r.titre)} <span class="small muted">(${r.lignes.length})</span></span> ${addBtn}</h4>${r.lignes.length ? `<div class="tablewrap"><table><thead><tr>${cols.map(f => `<th>${esc(f.label)}</th>`).join('')}</tr></thead><tbody>${r.lignes.map(l => `<tr class="click" data-rel="${r.entite}:${l.id}">${cols.map(f => `<td>${cell(f, l)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted small" style="margin:0 0 6px">Aucun</p>'}</div>`);
      const b = $(`[data-add="${r.entite}:${r.champ}"]`, m.wrap);
      if (b) b.onclick = () => {
        const pre = { [r.champ]: id, [r.champ + '__label']: titre, ...presetSite };
        if (r.entite === 'tickets' && name === 'equipements') Object.assign(pre, { demandeur_id: row.personne_id, demandeur_id__label: row.personne_id__label });
        if (r.entite === 'notes' && name === 'tickets') Object.assign(pre, { titre: row.titre, equipement_id: row.equipement_id, equipement_id__label: row.equipement_id__label });
        openForm(r.entite, null, pre, () => { m.close(); openForm(name, id, null, onDone); });
      };
    }
    $$('[data-rel]', m.wrap).forEach(tr => tr.onclick = () => { const [e, rid] = tr.dataset.rel.split(':'); openForm(e, Number(rid), null, () => { m.close(); openForm(name, id, null, onDone); }); });
    const asg = $('[data-assign]', m.wrap);
    if (asg) asg.onclick = () => assignEquipment(id, row.nom, () => { m.close(); openForm(name, id, null, onDone); });
  }

  const save = async again => {
    let d;
    try { d = collect(m.form, E); } catch (er) { return m.showErr(er.message); }
    const btns = $$('footer button', m.wrap); btns.forEach(b => b.disabled = true);
    try {
      const r = id ? await api('PUT', `/api/e/${name}/${id}`, d) : await api('POST', `/api/e/${name}`, d);
      const file = $('#doc-file', m.wrap);
      if (file && file.files[0]) {
        const fl = file.files[0];
        if (fl.size > 50 * 1024 * 1024) throw new Error('Fichier trop volumineux (50 Mo max.)');
        toast('Envoi du fichier…');
        await api('PUT', `/api/documents/${r.id}/fichier`, undefined, { body: fl, headers: { 'Content-Type': fl.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(fl.name) } });
      }
      invalidate(name);
      toast(id ? 'Modifications enregistrées' : `${E.singulier[0].toUpperCase() + E.singulier.slice(1)} ${r.numero || r.code || ''} enregistré${E.genre === 'f' ? 'e' : ''}`);
      m.close(); done();
      if (name === 'tickets') refreshCounters();
      if (again) {
        const keep = {};
        for (const f of E.fields) if (['site', 'categorie', 'statut', 'emplacement', 'fabricant', 'modele', 'type', 'fournisseur_id'].includes(f.k)) { keep[f.k] = d[f.k]; if (f.type === 'ref') keep[f.k + '__label'] = r[f.k + '__label']; }
        openForm(name, null, keep, onDone);
      }
    } catch (er) { m.showErr(er.message); btns.forEach(b => b.disabled = false); }
  };
  m.form.onsubmit = ev => { ev.preventDefault(); if (!ro) save(false); };
  if ($('[data-again]', m.wrap)) $('[data-again]', m.wrap).onclick = () => save(true);
  if ($('[data-journal]', m.wrap)) $('[data-journal]', m.wrap).onclick = () => openForm('notes', null, {
    type: 'Incident', titre: row.titre, ticket_id: id, ticket_id__label: titre, site: row.site, equipement_id: row.equipement_id, equipement_id__label: row.equipement_id__label,
    description: row.description, solution: row.solution, date_evenement: today(),
  }, () => { m.close(); openForm(name, id, null, onDone); });
  if ($('[data-del]', m.wrap)) $('[data-del]', m.wrap).onclick = async () => {
    if (!(await confirmBox(`Supprimer définitivement « ${titre} » ?`, 'Supprimer'))) return;
    try { await api('DELETE', `/api/e/${name}/${id}`); invalidate(name); m.close(); toast('Supprimé'); done(); } catch (er) { m.showErr(er.message); }
  };
}

async function assignEquipment(personneId, nom, done) {
  const m = modal({ title: `Attribuer un équipement à ${nom}`, size: 'sm', body: `
    <label class="f"><span>Équipement</span><input type="text" data-ref="equipements" data-k="eq" list="dl-eq" placeholder="Code, nom d'hôte…"><input type="hidden" name="eq"><datalist id="dl-eq"></datalist>
    <span class="aide">L'équipement sera aussi passé « En service » s'il était en stock.</span></label>`,
    footer: '<button type="submit" class="btn primary">Attribuer</button>' });
  await bindRefs(m.wrap);
  m.form.onsubmit = async e => {
    e.preventDefault();
    const eid = m.form.elements.eq.value;
    if (!eid || eid === '__inconnu') return m.showErr('Choisissez un équipement dans la liste');
    try {
      const eq = await api('GET', `/api/e/equipements/${eid}`);
      const upd = { personne_id: personneId };
      if (eq.statut === 'En stock') upd.statut = 'En service';
      await api('PUT', `/api/e/equipements/${eid}`, upd);
      m.close(); toast('Équipement attribué'); done();
    } catch (er) { m.showErr(er.message); }
  };
}


// ====================================================================== Diffusion de messages
let diffTab = 'messages', diffTimer = null;
const DUREES = [[60, '1 heure'], [240, '4 heures'], [600, "Jusqu'en fin de journée (10 h)"], [1440, '24 heures'], [4320, '3 jours'], [10080, '7 jours']];
async function viewInventaire() {
  const main = $('#main');
  main.innerHTML = header('Postes à valider', '', "Matériel remonté automatiquement par l'application ParcDesk Assistance (PC et écrans, à partir des informations du BIOS et de Windows). Un équipement déjà connu, reconnu par son numéro de série ou son nom de poste, est simplement mis à jour ; seul un équipement nouveau arrive ici, au statut « À vérifier », avant d'être mis en service.") + '<div id="inv"><div class="empty">Chargement…</div></div>';
  const r = await api('GET', '/api/inventaire/a-valider');
  const box = $('#inv');
  const rows = r.equipements;
  const ed = can('editeur');
  const info = `<p class="small muted" style="margin:0 0 12px">${nf(r.postes.inventories)} poste(s) sur ${nf(r.postes.total)} équipé(s) de l'application ont déjà envoyé leur inventaire${r.actif ? ' (mise à jour une fois par jour)' : ' · <b>inventaire automatique désactivé</b> (Paramètres → Application des postes)'}.</p>`;
  if (!rows.length) { box.innerHTML = info + '<div class="card"><div class="empty">Aucun équipement en attente de validation.</div></div>'; refreshCounters(); return; }
  box.innerHTML = info + `<div class="card" style="padding:0">
    ${ed ? `<div class="toolbar" style="padding:12px 14px;margin:0;border-bottom:1px solid var(--line)"><label class="chk"><input type="checkbox" id="inv-all"> Tout sélectionner</label>
      <button class="btn primary small" id="inv-ok" disabled>Mettre en service</button><button class="btn small" id="inv-stock" disabled>Mettre en stock</button><button class="btn small danger" id="inv-del" disabled>Supprimer</button><span class="count" id="inv-n"></span></div>` : ''}
    <div class="tablewrap" style="border:0;border-radius:0"><table><thead><tr>${ed ? '<th style="width:32px"></th>' : ''}<th>Code</th><th>Équipement</th><th>Catégorie</th><th>Fabricant / modèle</th><th>N° de série</th><th>Caractéristiques</th><th>Session / personne</th><th>Remonté le</th></tr></thead><tbody>
    ${rows.map(e => `<tr data-id="${e.id}" class="${e.rattache_a ? 'sub' : ''}">${ed ? `<td><input type="checkbox" class="inv-c" value="${e.id}"></td>` : ''}
      <td class="click" data-open="${e.id}"><span class="mono">${esc(e.code || '')}</span></td>
      <td class="click" data-open="${e.id}"><b>${esc(e.designation)}</b>${e.rattache_libelle ? `<div class="small muted">↳ branché sur ${esc(e.rattache_libelle)}</div>` : ''}</td>
      <td>${esc(e.categorie || '')}${e.type_materiel ? `<div class="small muted">${esc(e.type_materiel)}</div>` : ''}</td>
      <td>${esc([e.fabricant, e.modele].filter(Boolean).join(' '))}</td>
      <td>${e.num_serie ? `<span class="mono">${esc(e.num_serie)}</span>` : '<span class="badge b-warn">à relever</span>'}</td>
      <td class="small">${esc([e.processeur, e.ram && 'RAM ' + e.ram, e.stockage, e.systeme, e.adresse_ip].filter(Boolean).join(' · '))}</td>
      <td class="small">${esc(e.dernier_utilisateur || '')}${e.personne ? `<div><b>${esc(e.personne)}</b></div>` : ''}</td>
      <td class="small" style="white-space:nowrap">${frDate(e.inventaire_maj || e.created_at)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  $$('[data-open]', box).forEach(td => td.onclick = () => openForm('equipements', Number(td.dataset.open), null, () => viewInventaire()));
  if (!ed) return;
  const sel = () => $$('.inv-c:checked', box).map(c => Number(c.value));
  const maj = () => { const n = sel().length; ['#inv-ok', '#inv-stock', '#inv-del'].forEach(k => { $(k).disabled = !n; }); $('#inv-n').textContent = n ? `${n} sélectionné(s)` : `${rows.length} en attente`; };
  $$('.inv-c', box).forEach(c => c.onchange = maj);
  $('#inv-all').onchange = e => { $$('.inv-c', box).forEach(c => { c.checked = e.target.checked; }); maj(); };
  const valider = async statut => {
    const r2 = await api('POST', '/api/inventaire/valider', { ids: sel(), statut });
    toast(`${r2.valides} équipement(s) : ${statut}`); refreshCounters(); viewInventaire();
  };
  $('#inv-ok').onclick = () => valider('En service');
  $('#inv-stock').onclick = () => valider('En stock');
  $('#inv-del').onclick = async () => {
    const ids = sel();
    if (!await confirmBox(`Supprimer ${ids.length} équipement(s) remonté(s) ? (fausse remontée, doublon…) Un poste supprimé réapparaîtra au prochain inventaire s'il a toujours l'application.`, 'Supprimer')) return;
    for (const id of ids) await api('DELETE', '/api/e/equipements/' + id);
    toast(`${ids.length} équipement(s) supprimé(s)`); refreshCounters(); viewInventaire();
  };
  maj();
}

async function viewDiffusion() {
  clearInterval(diffTimer);
  const main = $('#main');
  main.innerHTML = header('Diffusion de messages', can('editeur') ? `<button class="btn primary" id="new-diff">${ICON.plus}Nouveau message</button>` : '',
    "Envoyez une information qui s'affiche au premier plan sur l'écran des agents, avec accusé de lecture. Nécessite l'application ParcDesk Assistance sur les postes (voir Paramètres → Application des postes).") +
    `<div class="tabs"><button type="button" data-t="messages" class="${diffTab === 'messages' ? 'active' : ''}">Messages</button><button type="button" data-t="postes" class="${diffTab === 'postes' ? 'active' : ''}">Postes connectés</button></div><div id="dtab"><div class="empty">Chargement…</div></div>`;
  $$('.tabs button', main).forEach(b => b.onclick = () => { diffTab = b.dataset.t; viewDiffusion(); });
  if ($('#new-diff')) $('#new-diff').onclick = () => newDiffusion();
  const box = $('#dtab');
  if (diffTab === 'messages') {
    const rows = await api('GET', '/api/diffusions');
    box.innerHTML = rows.length ? `<div class="tablewrap"><table><thead><tr><th>Envoyé le</th><th>Titre</th><th>Niveau</th><th>Destinataires</th><th>État</th><th>Expire le</th><th class="num">Lectures</th><th>Par</th></tr></thead><tbody>
      ${rows.map(d => `<tr class="click" data-id="${d.id}"><td style="white-space:nowrap">${frDate(d.created_at)}</td><td><b>${esc(d.titre)}</b></td><td>${badge(d.niveau)}</td><td>${esc(d.cible)}</td>
        <td>${d.etat === 'En cours' ? '<span class="badge b-ok">En cours</span>' : `<span class="badge">${esc(d.etat)}</span>`}</td><td class="small muted" style="white-space:nowrap">${frDate(d.expire_le)}</td><td class="num qty">${nf(d.lus)}</td><td class="muted">${esc(d.auteur)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">Aucun message diffusé pour le moment.</div>';
    $$('tr[data-id]', box).forEach(tr => tr.onclick = () => openDiffusion(Number(tr.dataset.id), viewDiffusion));
  } else {
    const draw = async () => {
      if (VIEW !== 'diffusion' || diffTab !== 'postes') return clearInterval(diffTimer);
      const rows = await api('GET', '/api/agents').catch(() => null);
      if (!rows) return;
      const on = rows.filter(a => a.en_ligne).length;
      box.innerHTML = `<p class="muted" style="margin-top:0">${on} poste(s) en ligne sur ${rows.length}. Un poste est « en ligne » s'il a contacté le serveur dans les 2 dernières minutes. Actualisation automatique.</p>` +
        (rows.length ? `<div class="tablewrap"><table><thead><tr><th>État</th><th>Poste</th><th>Session</th><th>Personne (annuaire)</th><th>Activité</th><th>Rôle</th><th>Adresse IP</th><th>Version</th><th>Dernier contact</th></tr></thead><tbody>
        ${rows.sort((a, b) => (b.en_ligne - a.en_ligne) || a.poste.localeCompare(b.poste)).map(a => `<tr><td>${a.en_ligne ? '<span class="badge b-ok">En ligne</span>' : '<span class="badge">Hors ligne</span>'}</td>
          <td class="mono">${a.equipement ? `<button class="linkbtn" data-eq="${a.equipement.id}">${esc(a.poste)}</button>` : esc(a.poste)}</td><td>${esc((a.domaine ? a.domaine + '\\' : '') + (a.utilisateur || ''))}</td>
          <td>${a.personne ? esc(a.personne) : '<span class="small muted">non rattachée</span>'}</td><td>${esc(a.activite)}</td><td>${esc(a.role)}</td><td class="mono">${esc(a.ip)}</td><td class="small">${esc(a.version)}</td><td class="small muted" style="white-space:nowrap">${frDate(a.vu_le)}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="small muted">Pour cibler par activité ou par rôle, la session Windows de l'agent doit correspondre au champ « Identifiant (session / AD) » d'une fiche Personne.</p>`
        : '<div class="empty">Aucun poste n’a encore contacté le serveur. Déployez l’application ParcDesk Assistance (Paramètres → Application des postes).</div>');
      $$('[data-eq]', box).forEach(b => b.onclick = () => openForm('equipements', Number(b.dataset.eq)));
    };
    await draw();
    diffTimer = setInterval(draw, 15000);
  }
}
async function newDiffusion() {
  const C = await api('GET', '/api/diffusions/cibles');
  const m = modal({ title: 'Nouveau message à diffuser', body: `
    <div class="fgrid">
      <label class="f span2"><span>Titre *</span><input type="text" name="titre" maxlength="150" placeholder="ex. Coupure réseau à 13h30"></label>
      <label class="f span2"><span>Message *</span><textarea name="message" rows="5" maxlength="4000" placeholder="Le texte qui s'affichera à l'écran des agents"></textarea></label>
      <label class="f"><span>Niveau</span><select name="niveau">${C.niveaux.map(n => `<option>${n}</option>`).join('')}</select><span class="aide">Urgent : fenêtre rouge avec signal sonore</span></label>
      <label class="f"><span>Affiché pendant</span><select name="duree_minutes">${DUREES.map(([v, l]) => `<option value="${v}" ${v === 240 ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="aide">Les agents qui se connectent pendant cette période le reçoivent aussi</span></label>
      <label class="f"><span>Destinataires</span><select name="cible_type">${Object.entries(C.types).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <label class="f" id="cv-wrap" style="visibility:hidden"><span id="cv-lab">Valeur</span><select name="cible_valeur"></select></label>
    </div>
    <p class="small muted" id="cv-aide"></p>`,
    footer: '<button type="submit" class="btn primary">Diffuser maintenant</button>' });
  const typeSel = m.form.elements.cible_type, valSel = m.form.elements.cible_valeur;
  const maj = () => {
    const t = typeSel.value;
    const list = t === 'activite' ? C.activites : t === 'role' ? C.roles : t === 'groupe' ? C.groupes : [];
    $('#cv-wrap', m.wrap).style.visibility = t === 'tous' ? 'hidden' : 'visible';
    $('#cv-lab', m.wrap).textContent = { activite: 'Activité / service', role: 'Rôle / fonction', groupe: 'Groupe AD' }[t] || '';
    valSel.innerHTML = list.map(v => `<option>${esc(v)}</option>`).join('');
    $('#cv-aide', m.wrap).textContent = t === 'groupe' && !C.groupes.length ? "Aucun groupe connu pour l'instant : les groupes AD apparaissent dès que des postes équipés de l'application se connectent."
      : (t === 'activite' || t === 'role') ? "Ciblage basé sur l'annuaire : l'identifiant de session de l'agent doit être renseigné dans sa fiche Personne." : '';
  };
  typeSel.onchange = maj; maj();
  m.form.onsubmit = async e => {
    e.preventDefault();
    const d = formData(m.form);
    if (!d.titre.trim() || !d.message.trim()) return m.showErr('Le titre et le message sont obligatoires');
    if (d.niveau === 'Urgent' && !(await confirmBox('Diffuser ce message URGENT ? Il s\'affichera en rouge, avec un signal sonore, sur tous les postes ciblés.', 'Diffuser'))) return;
    try { const r = await api('POST', '/api/diffusions', d); m.close(); toast('Message diffusé'); diffTab = 'messages'; if (VIEW === 'diffusion') viewDiffusion(); openDiffusion(r.id, () => VIEW === 'diffusion' && viewDiffusion()); }
    catch (er) { m.showErr(er.message); }
  };
}
async function openDiffusion(id, onDone) {
  let d;
  try { d = await api('GET', '/api/diffusions/' + id); } catch (e) { return toast(e.message, true); }
  const m = modal({ title: d.titre, size: 'lg', body: '<div id="dd"></div>', onClose: () => { clearInterval(timer); if (onDone) onDone(); },
    footer: (d.actif && can('editeur') ? '<button type="button" class="btn danger left" data-stop>Arrêter la diffusion</button>' : '') + '<button type="button" class="btn" data-close>Fermer</button>' });
  const draw = () => {
    $('#dd', m.wrap).innerHTML = `<p style="margin:0 0 6px">${badge(d.niveau)} <span class="muted small">${esc(d.cible)} · envoyé le ${frDate(d.created_at)} par ${esc(d.auteur)} · ${d.actif ? 'affiché jusqu’au ' + frDate(d.expire_le) : (d.annulee ? 'diffusion arrêtée' : 'terminé')}</span></p>
      <div class="card" style="white-space:pre-wrap;margin-bottom:14px">${esc(d.message)}</div>
      <div class="grid cols2">
        <div><h4 style="margin:0 0 8px">Lu par (${d.lectures.length})</h4>${d.lectures.length ? `<div class="tablewrap" style="max-height:300px"><table><thead><tr><th>Session</th><th>Personne</th><th>Poste</th><th>Lu le</th></tr></thead><tbody>${d.lectures.map(l => `<tr><td>${esc(l.utilisateur)}</td><td>${esc(l.personne || '')}</td><td class="mono">${esc(l.poste)}</td><td class="small" style="white-space:nowrap">${frDate(l.lu_le)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Personne pour le moment.</p>'}</div>
        <div><h4 style="margin:0 0 8px">En ligne, pas encore lu (${d.en_attente.length})</h4>${d.en_attente.length ? `<div class="tablewrap" style="max-height:300px"><table><thead><tr><th>Session</th><th>Personne</th><th>Poste</th></tr></thead><tbody>${d.en_attente.map(l => `<tr><td>${esc(l.utilisateur)}</td><td>${esc(l.personne || '')}</td><td class="mono">${esc(l.poste)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted small">${d.actif ? 'Aucun poste en attente.' : '—'}</p>`}</div>
      </div>${d.actif ? '<p class="small muted">Actualisation automatique toutes les 10 secondes.</p>' : ''}`;
  };
  draw();
  const timer = setInterval(async () => { if (!document.body.contains(m.wrap)) return clearInterval(timer); try { d = await api('GET', '/api/diffusions/' + id); draw(); } catch {} }, 10000);
  $('[data-close]', m.wrap).onclick = m.close;
  if ($('[data-stop]', m.wrap)) $('[data-stop]', m.wrap).onclick = async () => {
    if (!(await confirmBox('Arrêter la diffusion ? Les agents qui ne l’ont pas encore reçu ne le verront plus.', 'Arrêter'))) return;
    try { d = await api('POST', `/api/diffusions/${id}/annuler`); draw(); $('[data-stop]', m.wrap).remove(); toast('Diffusion arrêtée'); } catch (e) { toast(e.message, true); }
  };
}

// ====================================================================== Stock et quantités
const SUGGESTIONS = ['Souris', 'Clavier', 'Casque', 'Casque micro USB', 'Écran', 'Table', 'Chaise', 'Bureau', 'Armoire', 'Multiprise', 'Câble réseau RJ45', 'Câble HDMI', 'Câble VGA', 'Adaptateur HDMI-VGA', 'Webcam', 'Clé USB', "Cartouche d'encre", 'Toner', 'Rame de papier', 'Onduleur de poste', 'Ventilateur', 'Climatiseur'];
async function viewStock() {
  const st = FILTRES.stock = FILTRES.stock || { q: '', site: '', categorie: '', alerte: false }, main = $('#main');
  main.innerHTML = header('Stock et quantités', `<button class="btn" id="x-st">${ICON.xls}Exporter en Excel</button>` + (can('editeur') ? `<button class="btn primary" id="add-st">${ICON.plus}Ajouter un article</button>` : ''),
    'Matériel compté en quantité : souris, claviers, casques, tables, chaises, câbles, consommables… Chaque entrée, sortie ou panne est tracée dans les mouvements.') + `
    <div class="toolbar">
      <input type="search" id="st-q" placeholder="Rechercher un article…" value="${esc(st.q)}">
      <select id="st-site">${opts(L.sites, st.site, 'Tous les sites')}</select>
      <select id="st-cat">${opts(L.categories_stock, st.categorie, 'Toutes catégories')}</select>
      <label class="chk"><input type="checkbox" id="st-al" ${st.alerte ? 'checked' : ''}> Stock bas uniquement</label>
      <span class="count" id="st-count"></span>
    </div>
    <div class="tablewrap" id="st-table"><div class="empty">Chargement…</div></div>`;
  const reload = async () => {
    const rows = await api('GET', '/api/articles?' + qs(st));
    $('#st-count').textContent = `${rows.length} article(s)`;
    const tot = k => rows.reduce((a, r) => a + r[k], 0);
    $('#st-table').innerHTML = rows.length ? `<table><thead><tr><th>Article</th><th>Catégorie</th><th>Site</th><th class="num">En service</th><th class="num">En stock</th><th class="num">Hors service</th><th class="num">Total</th><th class="num">Seuil</th><th></th></tr></thead><tbody>
      ${rows.map(r => { const low = r.seuil_alerte > 0 && r.qte_stock <= r.seuil_alerte; return `<tr class="${low ? 'low' : ''}">
        <td><b>${esc(r.designation)}</b>${r.emplacement ? `<div class="sub">${esc(r.emplacement)}</div>` : ''}</td><td>${esc(r.categorie)}</td><td>${esc(r.site)}</td>
        <td class="num qty">${r.qte_service}</td><td class="num qty">${low ? `<span class="badge b-bad">${r.qte_stock}</span>` : r.qte_stock}</td><td class="num">${r.qte_hs}</td><td class="num"><b>${r.qte_totale}</b> <span class="sub">${esc(r.unite)}</span></td>
        <td class="num muted">${r.seuil_alerte || '—'}</td>
        <td style="white-space:nowrap;text-align:right">${can('editeur') ? `<button class="btn small" data-mv="${r.id}">Mouvement</button> ` : ''}<button class="btn small" data-ed="${r.id}">${can('editeur') ? 'Modifier' : 'Voir'}</button></td></tr>`; }).join('')}
      </tbody><tfoot><tr><td colspan="3">Total (${rows.length} ligne(s))</td><td class="num">${tot('qte_service')}</td><td class="num">${tot('qte_stock')}</td><td class="num">${tot('qte_hs')}</td><td class="num">${tot('qte_totale')}</td><td colspan="2"></td></tr></tfoot></table>`
      : `<div class="empty">Aucun article${st.q || st.site || st.categorie || st.alerte ? ' pour ces filtres' : '. Cliquez sur « Ajouter un article » (ex. Souris, Clavier, Chaise…)'}.</div>`;
    $$('[data-ed]').forEach(b => b.onclick = () => formArticle(rows.find(r => r.id == b.dataset.ed), reload));
    $$('[data-mv]').forEach(b => b.onclick = () => formMouvement(rows.find(r => r.id == b.dataset.mv), reload));
  };
  $('#st-q').addEventListener('input', debounce(e => { st.q = e.target.value; reload(); }));
  $('#st-site').onchange = e => { st.site = e.target.value; reload(); };
  $('#st-cat').onchange = e => { st.categorie = e.target.value; reload(); };
  $('#st-al').onchange = e => { st.alerte = e.target.checked; reload(); };
  $('#x-st').onclick = () => download('/api/export?type=stock&' + qs(st));
  if ($('#add-st')) $('#add-st').onclick = () => formArticle(null, reload);
  reload();
}
function formArticle(a, done) {
  const edit = !!a, ro = !can('editeur');
  a = a || { site: (FILTRES.stock || {}).site || L.sites[0] || '', unite: 'pièce', qte_service: 0, qte_stock: 0, qte_hs: 0, seuil_alerte: 0 };
  const v = k => esc(a[k] ?? ''), dis = ro ? 'disabled' : '';
  const m = modal({
    title: edit ? a.designation + (a.site ? ' – ' + a.site : '') : 'Nouvel article',
    body: `<div class="fgrid">
        <label class="f"><span>Article *</span><input type="text" name="designation" list="sugg" value="${v('designation')}" required ${dis} placeholder="ex. Souris, Chaise"></label>
        <label class="f"><span>Catégorie</span><select name="categorie" ${dis}>${opts(L.categories_stock, a.categorie, '—')}</select></label>
        <label class="f"><span>Site</span><select name="site" ${dis}>${opts(L.sites, a.site, '—')}</select></label>
        <label class="f"><span>Emplacement / magasin</span><input type="text" name="emplacement" value="${v('emplacement')}" ${dis}></label>
      </div>
      <datalist id="sugg">${SUGGESTIONS.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <fieldset><legend>${edit ? 'Quantités (une modification ici est enregistrée comme correction)' : "Quantités constatées aujourd'hui"}</legend>
      <div class="fgrid3">
        <label class="f"><span>En service</span><input type="number" min="0" step="1" name="qte_service" value="${v('qte_service')}" ${dis}></label>
        <label class="f"><span>En stock</span><input type="number" min="0" step="1" name="qte_stock" value="${v('qte_stock')}" ${dis}></label>
        <label class="f"><span>Hors service</span><input type="number" min="0" step="1" name="qte_hs" value="${v('qte_hs')}" ${dis}></label>
        <label class="f"><span>Unité</span><input type="text" name="unite" value="${v('unite')}" ${dis}></label>
        <label class="f"><span>Seuil d'alerte du stock</span><input type="number" min="0" step="1" name="seuil_alerte" value="${v('seuil_alerte')}" ${dis}><span class="aide">0 = pas d'alerte</span></label>
        ${edit && !ro ? `<label class="f"><span>Motif de la correction</span><input type="text" name="motif_ajustement" placeholder="ex. recomptage"></label>` : ''}
      </div></fieldset>
      <label class="f"><span>Commentaires</span><textarea name="commentaires" ${dis}>${v('commentaires')}</textarea></label>
      ${edit ? '<div id="art-hist"></div>' : ''}`,
    footer: (edit && can('admin') ? '<button type="button" class="btn danger left" data-del>Supprimer</button>' : '') +
      (ro ? '<button type="button" class="btn" data-close>Fermer</button>' : `${!edit ? '<button type="button" class="btn" data-again>Enregistrer et ajouter un autre</button>' : ''}<button type="submit" class="btn primary">Enregistrer</button>`),
  });
  if ($('[data-close]', m.wrap)) $('[data-close]', m.wrap).onclick = m.close;
  if (edit) api('GET', '/api/mouvements?limit=15&article_id=' + a.id).then(rows => {
    const h = $('#art-hist', m.wrap); if (!h) return;
    h.innerHTML = `<fieldset><legend>Derniers mouvements</legend>${rows.length ? `<div class="tablewrap"><table><tbody>${rows.map(r => `<tr><td class="muted" style="white-space:nowrap">${frDate(r.date)}</td><td>${esc(r.type_libelle)}</td><td class="num">${r.quantite}</td><td>${esc(r.motif)}</td><td class="muted">${esc(r.utilisateur)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Aucun</p>'}</fieldset>`;
  });
  const save = async again => {
    const d = formData(m.form);
    if (!d.designation.trim()) return m.showErr("Le nom de l'article est obligatoire");
    try {
      if (edit) await api('PUT', `/api/articles/${a.id}`, d); else await api('POST', '/api/articles', d);
      toast(edit ? 'Article modifié' : 'Article ajouté'); m.close(); done();
      if (again) formArticle({ site: d.site, categorie: d.categorie, unite: d.unite, emplacement: d.emplacement, qte_service: 0, qte_stock: 0, qte_hs: 0, seuil_alerte: 0 }, done);
    } catch (er) { m.showErr(er.message); }
  };
  m.form.onsubmit = ev => { ev.preventDefault(); if (!ro) save(false); };
  if ($('[data-again]', m.wrap)) $('[data-again]', m.wrap).onclick = () => save(true);
  if ($('[data-del]', m.wrap)) $('[data-del]', m.wrap).onclick = async () => {
    if (!(await confirmBox(`Supprimer l'article « ${a.designation} » (${a.site || ''}) ? Son historique de mouvements est conservé.`, 'Supprimer'))) return;
    try { await api('DELETE', `/api/articles/${a.id}`); m.close(); toast('Article supprimé'); done(); } catch (er) { m.showErr(er.message); }
  };
}
function formMouvement(a, done) {
  const HELP = {
    entree: 'Réception / achat : ajoute au stock.', affectation: 'Sort du stock et passe en service (remise à un agent, installation).',
    retour: 'Revient du service vers le stock.', panne_service: 'Un matériel en service tombe en panne.', panne_stock: 'Un matériel du stock est défectueux.',
    reparation: 'Un matériel HS réparé revient en stock.', rebut: 'Un matériel HS est jeté / sorti définitivement.', sortie: 'Sortie définitive depuis le stock (don, transfert…).',
  };
  const m = modal({
    title: `Mouvement – ${a.designation}${a.site ? ' (' + a.site + ')' : ''}`, size: 'sm',
    body: `<div class="qty-box"><div><b>${a.qte_service}</b><span>en service</span></div><div><b>${a.qte_stock}</b><span>en stock</span></div><div><b>${a.qte_hs}</b><span>hors service</span></div></div>
      <label class="f"><span>Type de mouvement</span><select name="type">${Object.entries(S.mouvements).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <p class="muted small" id="mv-help" style="margin:-6px 0 12px">${HELP.entree}</p>
      <label class="f"><span>Quantité</span><input type="number" name="quantite" min="1" step="1" value="1" required></label>
      <label class="f"><span>Motif / bénéficiaire</span><input type="text" name="motif" placeholder="ex. poste S1-014, bon de commande…"></label>`,
    footer: '<button type="submit" class="btn primary">Valider le mouvement</button>',
  });
  $('select[name=type]', m.wrap).onchange = e => ($('#mv-help', m.wrap).textContent = HELP[e.target.value] || '');
  m.form.onsubmit = async ev => {
    ev.preventDefault();
    try { await api('POST', `/api/articles/${a.id}/mouvement`, formData(m.form)); m.close(); toast('Mouvement enregistré'); done(); } catch (er) { m.showErr(er.message); }
  };
}
async function viewMouvements() {
  const st = FILTRES.mouvements = FILTRES.mouvements || { site: '', du: '', au: '' }, main = $('#main');
  main.innerHTML = header('Mouvements de stock', `<button class="btn" id="x-mv">${ICON.xls}Exporter en Excel</button>`, 'Historique des entrées, sorties, pannes et corrections sur le matériel compté en quantité.') + `
    <div class="toolbar">
      <select id="mv-site">${opts(L.sites, st.site, 'Tous les sites')}</select>
      <label class="chk">Du <input type="date" id="mv-du" value="${esc(st.du)}" style="width:auto"></label>
      <label class="chk">au <input type="date" id="mv-au" value="${esc(st.au)}" style="width:auto"></label>
      <span class="count" id="mv-count"></span>
    </div>
    <div class="tablewrap" id="mv-table"><div class="empty">Chargement…</div></div>`;
  const reload = async () => {
    const rows = await api('GET', '/api/mouvements?' + qs(st));
    $('#mv-count').textContent = `${rows.length} mouvement(s)${rows.length === 500 ? ' (500 derniers)' : ''}`;
    $('#mv-table').innerHTML = rows.length ? `<table><thead><tr><th>Date</th><th>Article</th><th>Site</th><th>Mouvement</th><th class="num">Quantité</th><th>Motif / bénéficiaire</th><th>Par</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td style="white-space:nowrap">${frDate(r.date)}</td><td><b>${esc(r.article)}</b></td><td>${esc(r.site)}</td><td>${esc(r.type_libelle)}</td><td class="num qty">${r.quantite}</td><td>${esc(r.motif)}</td><td class="muted">${esc(r.utilisateur)}</td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">Aucun mouvement sur cette période.</div>';
  };
  $('#mv-site').onchange = e => { st.site = e.target.value; reload(); };
  $('#mv-du').onchange = e => { st.du = e.target.value; reload(); };
  $('#mv-au').onchange = e => { st.au = e.target.value; reload(); };
  $('#x-mv').onclick = () => download('/api/export?type=mouvements&' + qs(st));
  reload();
}

// ====================================================================== Planning
const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const lundiDe = iso => { const d = new Date((iso || today()) + 'T12:00:00'); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const classePoste = v => {
  const k = (v || '').toLowerCase(); if (!k) return '';
  if (k.includes('repos')) return 'c-rep';
  if (k.includes('congé') || k.includes('conge') || k.includes('absent') || k.includes('férié')) return 'c-cg';
  const i = ((L && L.sites) || []).findIndex(s => k.includes(s.toLowerCase()));
  return i === 0 ? 'c-sik' : i === 1 ? 'c-gbe' : 'c-oth';
};
let SEMAINE = null;
async function viewPlanning() {
  SEMAINE = SEMAINE || lundiDe();
  const main = $('#main');
  const P = await api('GET', '/api/planning?semaine=' + SEMAINE);
  const ro = !can('editeur');
  const fin = addDays(SEMAINE, 6);
  const val = (mid, j) => (P.cells.find(c => c.membre_id === mid && c.jour === j) || {}).valeur || '';
  const auj = today();
  main.innerHTML = header('Planning IT', `
      <button class="btn" id="pl-x">${ICON.xls}Exporter en Excel</button><button class="btn" id="pl-print">${ICON.print}Imprimer</button>
      ${can('admin') ? '<button class="btn" id="pl-cfg">Équipe et postes</button>' : ''}`, 'Planning hebdomadaire du service informatique. Les modifications sont enregistrées dès que vous changez une case.') + `
    <div class="pl-nav">
      <button class="btn icon" id="pl-prev" title="Semaine précédente">${ICON.left}</button>
      <div class="wk">Semaine du ${frDate(SEMAINE)} au ${frDate(fin)}</div>
      <button class="btn icon" id="pl-next" title="Semaine suivante">${ICON.right}</button>
      <button class="btn small" id="pl-today">Cette semaine</button>
      <input type="date" id="pl-date" style="width:auto" value="${SEMAINE}">
      ${ro ? '' : `<span style="flex:1"></span><button class="btn small" id="pl-copy">Recopier la semaine précédente</button><button class="btn small primary" id="pl-rot">Recopier avec rotation des postes</button>`}
    </div>
    <h3 style="margin:8px 0 10px;font-size:15px">${esc(P.titre || 'Planning')} — semaine du ${frDate(SEMAINE)}</h3>
    <div class="tablewrap"><table class="planning"><thead><tr><th style="text-align:left">Nom</th>${JOURS.map((j, i) => { const d = addDays(SEMAINE, i); return `<th class="${d === auj ? 'today' : ''}">${j}<small>${frDate(d).slice(0, 5)}</small></th>`; }).join('')}</tr></thead>
    <tbody>${P.membres.map(mb => `<tr><td class="name">${esc(mb.nom)}${mb.rotation ? '' : ' <span class="small muted" title="Hors rotation">•</span>'}</td>${JOURS.map((_, j) => {
      const v = val(mb.id, j), d = addDays(SEMAINE, j);
      if (ro) return `<td class="${d === auj ? 'today' : ''}"><span class="cellro planning ${classePoste(v)}">${esc(v || '—')}</span></td>`;
      const list = P.postes.map(p => p.libelle); if (v && !list.includes(v)) list.push(v);
      return `<td class="${d === auj ? 'today' : ''}"><select data-m="${mb.id}" data-j="${j}" class="${classePoste(v)}"><option value="">—</option>${list.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}<option value="__autre">Autre…</option></select></td>`;
    }).join('')}</tr>`).join('') || `<tr><td colspan="8" class="empty">Aucun membre dans l'équipe. ${can('admin') ? 'Cliquez sur « Équipe et postes ».' : ''}</td></tr>`}</tbody></table></div>
    <p class="muted small no-print" style="margin-top:10px">« Recopier avec rotation » reprend la semaine précédente et fait tourner les postes entre les membres marqués « en rotation » (chacun prend le poste du membre précédent dans la liste). Les autres gardent leur planning.</p>`;
  const setWeek = s => { SEMAINE = lundiDe(s); viewPlanning(); };
  $('#pl-prev').onclick = () => setWeek(addDays(SEMAINE, -7));
  $('#pl-next').onclick = () => setWeek(addDays(SEMAINE, 7));
  $('#pl-today').onclick = () => setWeek(today());
  $('#pl-date').onchange = e => e.target.value && setWeek(e.target.value);
  $('#pl-x').onclick = () => download('/api/export?type=planning&semaine=' + SEMAINE);
  $('#pl-print').onclick = () => window.print();
  const gen = async rotation => {
    const has = P.cells.length;
    if (has && !(await confirmBox('Remplacer le planning de cette semaine par celui de la semaine précédente' + (rotation ? ' (avec rotation des postes)' : '') + ' ?', 'Remplacer'))) return;
    try { await api('POST', '/api/planning/generer', { semaine: SEMAINE, rotation }); toast('Planning généré'); viewPlanning(); } catch (e) { toast(e.message, true); }
  };
  if ($('#pl-copy')) { $('#pl-copy').onclick = () => gen(false); $('#pl-rot').onclick = () => gen(true); }
  if ($('#pl-cfg')) $('#pl-cfg').onclick = () => planningConfig(P);
  $$('select[data-m]', main).forEach(sel => {
    let prev = sel.value;
    sel.onchange = async () => {
      let v = sel.value;
      if (v === '__autre') {
        v = await promptBox('Saisir une valeur', 'Poste ou horaire (ex. Site A 10:30 - 20:00)', prev);
        if (v === null) { sel.value = prev; return; }
      }
      try {
        await api('PUT', '/api/planning', { semaine: SEMAINE, cells: [{ membre_id: Number(sel.dataset.m), jour: Number(sel.dataset.j), valeur: v }] });
        if (sel.value === '__autre' || ![...sel.options].some(o => o.value === v || o.text === v)) { viewPlanning(); return; }
        prev = v; sel.className = classePoste(v);
      } catch (e) { toast(e.message, true); sel.value = prev; }
    };
  });
}
function promptBox(title, label, value) {
  return new Promise(resolve => {
    const m = modal({ title, size: 'sm', body: `<label class="f"><span>${esc(label)}</span><input type="text" name="v" value="${esc(value || '')}"></label>`, footer: '<button type="submit" class="btn primary">Valider</button>', onClose: () => resolve(null) });
    m.form.onsubmit = e => { e.preventDefault(); const v = m.form.elements.v.value.trim(); resolve(v); m.wrap.remove(); };
  });
}
function planningConfig(P) {
  let membres = P.membres.map(x => ({ id: x.id, nom: x.nom, rotation: !!x.rotation }));
  const m = modal({ title: "Équipe et postes du planning", body: `
    <label class="f"><span>Titre du planning</span><input type="text" name="titre" value="${esc(P.titre || '')}"></label>
    <fieldset><legend>Membres de l'équipe (dans l'ordre d'affichage)</legend><div id="pm"></div>
      <div class="addrow"><input type="text" id="pm-new" placeholder="Ajouter un membre"><button type="button" class="btn" id="pm-add">Ajouter</button></div></fieldset>
    <fieldset style="margin-top:12px"><legend>Postes proposés dans les cases (un par ligne)</legend><textarea name="postes" rows="8">${esc(P.postes.map(p => p.libelle).join('\n'))}</textarea>
    <span class="aide small muted">Les couleurs se déduisent du texte : 1er site en bleu, 2e site en violet, « Repos » en gris, « Congé » en orange, le reste en vert.</span></fieldset>`,
    footer: '<button type="submit" class="btn primary">Enregistrer</button>' });
  const draw = () => {
    $('#pm', m.wrap).innerHTML = membres.map((x, i) => `<div class="memb"><input type="text" value="${esc(x.nom)}" data-n="${i}"><label class="chk small" style="display:flex;gap:5px;align-items:center;font-weight:600"><input type="checkbox" data-r="${i}" ${x.rotation ? 'checked' : ''}> en rotation</label>
      <button type="button" class="btn small" data-up="${i}" ${i ? '' : 'disabled'}>↑</button><button type="button" class="btn small danger" data-rm="${i}">Retirer</button></div>`).join('');
  };
  draw();
  $('#pm', m.wrap).addEventListener('input', e => { if (e.target.dataset.n) membres[e.target.dataset.n].nom = e.target.value; });
  $('#pm', m.wrap).addEventListener('change', e => { if (e.target.dataset.r) membres[e.target.dataset.r].rotation = e.target.checked; });
  $('#pm', m.wrap).addEventListener('click', e => {
    const up = e.target.dataset.up, rm = e.target.dataset.rm;
    if (up) { const i = Number(up); [membres[i - 1], membres[i]] = [membres[i], membres[i - 1]]; draw(); }
    if (rm !== undefined) { membres.splice(Number(rm), 1); draw(); }
  });
  const add = () => { const n = $('#pm-new', m.wrap).value.trim(); if (!n) return; membres.push({ nom: n, rotation: true }); $('#pm-new', m.wrap).value = ''; draw(); };
  $('#pm-add', m.wrap).onclick = add;
  $('#pm-new', m.wrap).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  m.form.onsubmit = async e => {
    e.preventDefault();
    try {
      await api('PUT', '/api/planning/config', { semaine: SEMAINE, titre: m.form.elements.titre.value, membres, postes: m.form.elements.postes.value.split('\n') });
      m.close(); toast('Configuration enregistrée'); viewPlanning();
    } catch (er) { m.showErr(er.message); }
  };
}

// ====================================================================== Paramètres
let paramTab = 'general';
async function viewParametres() {
  const main = $('#main');
  if (!can('admin')) {
    main.innerHTML = header('Paramètres') + `<div class="card"><h3>Mon compte</h3><p>${esc(ME.nom)} (${esc(ME.username)}) – ${ME.role === 'editeur' ? 'Technicien / éditeur' : 'Lecture seule'}</p><button class="btn" id="mypw">Changer mon mot de passe</button></div>`;
    $('#mypw').onclick = () => $('#btn-pw').click();
    return;
  }
  const TABS = { general: 'Général', listes: 'Listes de choix', users: 'Utilisateurs', agent: 'Application des postes', import: 'Import GLPI', journal: "Journal d'audit", sauvegarde: 'Sauvegarde' };
  main.innerHTML = header('Paramètres') + `<div class="tabs">${Object.entries(TABS).map(([k, l]) => `<button type="button" data-t="${k}" class="${k === paramTab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="ptab"></div>`;
  $$('.tabs button', main).forEach(b => b.onclick = () => { paramTab = b.dataset.t; viewParametres(); });
  const box = $('#ptab');
  if (paramTab === 'general') {
    const lien = `${location.protocol}//${location.host}/demande`;
    box.innerHTML = `<div class="grid cols2">
      <form class="card" id="pg"><h3>Organisation</h3><label class="f"><span>Nom affiché</span><input type="text" name="organisation" value="${esc(S.parametres.organisation || '')}"></label><button class="btn primary small">Enregistrer</button></form>
      <div class="card"><h3>Portail de demande d'assistance</h3>
        <p class="muted" style="margin-top:0">Les agents peuvent signaler un problème sans compte depuis n'importe quel poste du réseau. Chaque demande crée un ticket « Nouveau ».</p>
        <p><a href="/demande" target="_blank" rel="noopener" class="mono">${esc(lien)}</a></p>
        <label class="chk" style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" id="portail" ${S.parametres.portail_actif === '1' ? 'checked' : ''}> Portail activé</label>
        <p class="small muted">Astuce : déployez ce lien en raccourci sur le bureau des postes agents (GPO).</p></div></div>`;
    $('#pg').onsubmit = async e => { e.preventDefault(); try { await api('PUT', '/api/parametres', { organisation: e.target.organisation.value }); await loadSchema(); toast('Enregistré'); } catch (er) { toast(er.message, true); } };
    $('#portail').onchange = async e => { try { await api('PUT', '/api/parametres', { portail_actif: e.target.checked }); await loadSchema(); toast(e.target.checked ? 'Portail activé' : 'Portail désactivé'); } catch (er) { toast(er.message, true); } };
  }
  if (paramTab === 'listes') {
    box.innerHTML = `<p class="muted" style="margin-top:0">Une valeur par ligne. Renommer une valeur ne modifie pas les fiches déjà enregistrées.</p><div class="grid cols3">` +
      Object.entries(S.listesModifiables).map(([k, lab]) => `<form class="card" data-list="${k}"><h3>${esc(lab)}</h3><textarea name="v" style="min-height:170px">${esc(L[k].join('\n'))}</textarea><div style="margin-top:10px;text-align:right"><button class="btn primary small">Enregistrer</button></div></form>`).join('') + '</div>';
    $$('form[data-list]', box).forEach(f => f.onsubmit = async e => {
      e.preventDefault();
      try { await api('PUT', '/api/listes', { type: f.dataset.list, valeurs: f.v.value.split('\n') }); await loadSchema(); toast('Liste enregistrée'); } catch (er) { toast(er.message, true); }
    });
  }
  if (paramTab === 'users') {
    const users = await api('GET', '/api/utilisateurs');
    const RL = { admin: 'Administrateur', editeur: 'Technicien / éditeur', lecteur: 'Lecture seule', superviseur: 'Superviseur / responsable (application des postes uniquement)' };
    box.innerHTML = `<div class="toolbar"><span class="muted">Technicien : gère le parc, les tickets, le planning. Lecture seule : consulte et exporte. Administrateur : tout. <b>Superviseur / responsable</b> : pas d'accès à la page web ; se connecte dans l'application ParcDesk Assistance de son poste pour diffuser des messages, voir les tickets du site et en créer.</span><button class="btn primary" id="add-u" style="margin-left:auto">${ICON.plus}Ajouter un utilisateur</button></div>
      <div class="tablewrap"><table><thead><tr><th>Nom</th><th>Identifiant</th><th>Rôle</th><th>État</th><th>Créé le</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr><td><b>${esc(u.nom)}</b></td><td class="mono">${esc(u.username)}</td><td>${RL[u.role]}</td><td>${u.actif ? badge('Actif') : '<span class="badge">Désactivé</span>'}</td><td class="muted">${frDate(u.created_at)}</td><td style="text-align:right"><button class="btn small" data-u="${u.id}">Modifier</button></td></tr>`).join('')}
      </tbody></table></div>`;
    const formUser = u => {
      const m = modal({ title: u ? `Modifier ${u.nom}` : 'Nouvel utilisateur', size: 'sm', body: `
        <label class="f"><span>Nom affiché</span><input type="text" name="nom" value="${esc(u ? u.nom : '')}" required></label>
        ${u ? '' : '<label class="f"><span>Identifiant</span><input type="text" name="username" required autocomplete="off"></label>'}
        <label class="f"><span>Rôle</span><select name="role">${['editeur', 'lecteur', 'superviseur', 'admin'].map(r => `<option value="${r}" ${u && u.role === r ? 'selected' : ''}>${RL[r]}</option>`).join('')}</select></label>
        ${u ? `<label class="f"><span>État</span><select name="actif"><option value="1" ${u.actif ? 'selected' : ''}>Actif</option><option value="0" ${!u.actif ? 'selected' : ''}>Désactivé</option></select></label>` : ''}
        <label class="f"><span>${u ? 'Nouveau mot de passe (laisser vide pour ne pas changer)' : 'Mot de passe (8 caractères min.)'}</span><input type="password" name="password" autocomplete="new-password" ${u ? '' : 'required'}></label>`,
        footer: '<button type="submit" class="btn primary">Enregistrer</button>' });
      m.form.onsubmit = async e => {
        e.preventDefault(); const d = formData(m.form);
        try {
          if (u) await api('PUT', `/api/utilisateurs/${u.id}`, { nom: d.nom, role: d.role, actif: d.actif === '1', password: d.password || undefined });
          else await api('POST', '/api/utilisateurs', d);
          m.close(); toast('Utilisateur enregistré'); await loadSchema(); viewParametres();
        } catch (er) { m.showErr(er.message); }
      };
    };
    $('#add-u').onclick = () => formUser(null);
    $$('[data-u]', box).forEach(b => b.onclick = () => formUser(users.find(x => x.id == b.dataset.u)));
  }

  if (paramTab === 'agent') {
    const cfg = await api('GET', '/api/agent/config');
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    const def = local ? (cfg.adresses[0] || '') : `${location.protocol}//${location.host}`;
    box.innerHTML = `<div class="grid cols2">
      <div class="card"><h3>ParcDesk Assistance – application des postes</h3>
        <p class="muted" style="margin-top:0">Application Windows (Windows 10/11, rien d'autre à installer) qui se place près de l'horloge de chaque poste :</p>
        <ul class="small" style="padding-left:18px;line-height:1.7;margin-top:0"><li>affiche au premier plan les messages diffusés, avec accusé de lecture ;</li><li><b>Signaler un problème</b> (poste, session et IP remplis automatiquement, ticket relié à l'équipement et à la personne) et <b>Mes demandes</b> ;</li><li><b>espace superviseur / responsable</b> : diffuser un message, voir les tickets du site, créer un ticket pour un agent.</li></ul>
        <label class="f"><span>Adresse du serveur vue depuis les postes</span>
          <input type="text" id="ag-srv" value="${esc(def)}" list="ag-ips" placeholder="http://192.168.10.9:3100"><datalist id="ag-ips">${cfg.adresses.map(a => `<option value="${esc(a)}">`).join('')}</datalist>
          <span class="aide">Adresse(s) détectée(s) sur ce serveur : ${cfg.adresses.length ? cfg.adresses.map(esc).join(', ') : 'aucune'}. Les postes doivent pouvoir l'ouvrir dans un navigateur (sinon : script <b>ouvrir-acces-reseau.bat</b> sur le serveur).</span></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn primary" id="ag-app">${ICON.dl}Télécharger l'application (zip)</button><button class="btn" id="ag-cfg">${ICON.dl}Fichier de configuration seul</button></div>
        <p class="small muted" style="margin:10px 0 0">Le zip contient <b>ParcDesk-Assistance.exe</b>, <b>ParcDesk-Assistance.config</b> (adresse + clé) et la notice. Le fichier de configuration seul sert à configurer un poste déjà installé (bouton « Importer un fichier de configuration »).</p>
      </div>
      <div class="card"><h3>Réglages</h3>
        <label class="f"><span>Fréquence de contact du serveur (secondes)</span><input type="number" min="5" max="300" id="ag-int" value="${cfg.intervalle}"><span class="aide">15 s par défaut : un message s'affiche en 15 s maximum. Négligeable même pour 200 postes.</span></label>
        <label class="f"><span>Espace superviseur proposé aux fonctions (annuaire)</span><input type="text" id="ag-fs" value="${esc(cfg.fonctions_sup || '')}"><span class="aide">Séparées par des virgules. Une fonction qui contient un de ces mots suffit (ex. « Superviseur, Responsable »).</span></label>
        <label class="f"><span>… et aux groupes AD</span><input type="text" id="ag-gs" value="${esc(cfg.groupes_sup || '')}"><span class="aide">ex. GRP-Superviseurs. Le menu n'apparaît que sur ces sessions ; il faut ensuite un compte « Superviseur » de la plateforme pour s'y connecter.</span></label>
        <label class="chk" style="margin:4px 0 12px"><input type="checkbox" id="ag-inv" ${cfg.inventaire ? 'checked' : ''}> Inventaire automatique du matériel (PC et écrans, une fois par jour) – les nouveaux équipements arrivent dans « Postes à valider »</label>
        <button class="btn small" id="ag-save">Enregistrer</button>
        <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
        <label class="f"><span>Clé de l'application</span><input type="text" value="${esc(cfg.cle)}" readonly class="mono"><span class="aide">À saisir sur un poste configuré à la main. Si vous la changez, il faut redistribuer le fichier de configuration.</span></label>
        <button class="btn small danger" id="ag-regen">Générer une nouvelle clé</button>
      </div></div>
      <div class="card" style="margin-top:14px"><h3>Installation sur les postes</h3><ol class="small" style="padding-left:20px;line-height:1.8;margin:0">
        <li><b>Un poste</b> : décompressez le zip et lancez <b>ParcDesk-Assistance.exe</b>. Il propose de s'installer pour la session (démarrage automatique, raccourci « Signaler un problème » sur le bureau) ; la configuration du zip est reprise automatiquement. Sans fichier de configuration, l'assistant demande l'adresse du serveur et la clé, ou un fichier à importer.</li>
        <li><b>Tous les postes (GPO)</b> : copiez <b>ParcDesk-Assistance.exe</b> et <b>ParcDesk-Assistance.config</b> dans <span class="mono">\\\\votre-domaine\\NETLOGON\\ParcDesk-Assistance\\</span>, puis GPO liée à l'OU des utilisateurs : <i>Configuration utilisateur → Stratégies → Paramètres Windows → Scripts → Ouverture de session</i> → <span class="mono">\\\\votre-domaine\\NETLOGON\\ParcDesk-Assistance\\ParcDesk-Assistance.exe</span>. Lancé depuis NETLOGON, il démarre directement, sans installation.</li>
        <li>Diagnostic sur un poste : <span class="mono">ParcDesk-Assistance.exe --test</span> dans une invite de commandes (« Connexion OK » ou l'erreur exacte).</li>
        <li>Les postes apparaissent dans <i>Diffusion de messages → Postes connectés</i>.</li></ol>
        <p class="small muted" style="margin-bottom:0">Au premier lancement d'un exe téléchargé, Windows SmartScreen peut demander une confirmation : clic droit sur le fichier → Propriétés → <i>Débloquer</i> avant de le copier dans NETLOGON.</p></div>`;
    const srv = () => $('#ag-srv').value.trim().replace(/\/+$/, '');
    const verif = () => { const v = srv(); if (!/^https?:\/\/[A-Za-z0-9.\-]+(:\d+)?$/.test(v)) { toast('Adresse invalide (ex. http://192.168.10.9:3100)', true); return null; } if (/\/\/(localhost|127\.0\.0\.1)/.test(v)) { toast("Indiquez l'adresse IP du serveur, pas localhost", true); return null; } return v; };
    $('#ag-app').onclick = () => { const v = verif(); if (v) download('/api/agent/application?serveur=' + encodeURIComponent(v)); };
    $('#ag-cfg').onclick = () => { const v = verif(); if (v) download('/api/agent/application?format=config&serveur=' + encodeURIComponent(v)); };
    $('#ag-save').onclick = async () => { try { await api('PUT', '/api/agent/config', { intervalle: $('#ag-int').value, fonctions_sup: $('#ag-fs').value, groupes_sup: $('#ag-gs').value, inventaire: $('#ag-inv').checked }); toast('Enregistré'); } catch (e) { toast(e.message, true); } };
    $('#ag-regen').onclick = async () => {
      if (!(await confirmBox("Générer une nouvelle clé ? Les postes ne pourront plus contacter le serveur tant que le nouveau fichier de configuration n'est pas redistribué.", 'Générer'))) return;
      try { await api('PUT', '/api/agent/config', { regenerer: true }); toast('Nouvelle clé générée'); viewParametres(); } catch (e) { toast(e.message, true); }
    };
  }
  if (paramTab === 'import') {
    box.innerHTML = `<div class="grid cols2">
      <form class="card" id="imp"><h3>Importer un export CSV de GLPI</h3>
        <p class="muted" style="margin-top:0">Dans GLPI : liste des ordinateurs, moniteurs, périphériques, imprimantes ou logiciels → Exporter en CSV. Vous pouvez sélectionner plusieurs fichiers : les ordinateurs sont importés en premier pour rattacher automatiquement écrans et périphériques à leur poste.</p>
        <label class="f"><span>Site concerné *</span><select name="site" required>${opts(L.sites, '', '— choisir —')}</select></label>
        <label class="f"><span>Type de fichier</span><select name="type"><option value="">Détection automatique</option><option value="ordinateurs">Ordinateurs</option><option value="ecrans">Écrans / moniteurs</option><option value="peripheriques">Périphériques</option><option value="imprimantes">Imprimantes</option><option value="logiciels">Logiciels</option></select></label>
        <label class="f"><span>Fichiers CSV</span><input type="file" name="files" accept=".csv,text/csv" multiple required></label>
        <label class="chk" style="display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:12px"><input type="checkbox" name="perso"> Importer aussi les téléphones et clés USB personnels branchés sur les postes</label>
        <button class="btn primary">Importer</button></form>
      <div class="card"><h3>Comment ça marche</h3><ul class="small" style="padding-left:18px;margin:0;line-height:1.7">
        <li>Un nouvel import du même fichier <b>met à jour</b> les fiches (pas de doublon). Le statut, l'emplacement et l'attribution saisis ici ne sont pas écrasés.</li>
        <li>Les fiches importées reçoivent un code EQ-xxxx et la source « GLPI ».</li>
        <li>Les statuts vides de GLPI deviennent « À vérifier ».</li>
        <li>Les mises à jour Windows (KB…) et les pilotes ne sont pas importés dans les logiciels.</li>
        <li>Par défaut, les téléphones et clés USB personnels détectés ne sont pas ajoutés au parc (ils sont seulement comptés).</li></ul>
</div></div>
      <div id="imp-res" style="margin-top:14px"></div>`;
    $('#imp').onsubmit = async e => {
      e.preventDefault();
      const f = e.target, site = f.site.value, files = [...f.files.files];
      if (!site) return toast('Choisissez le site', true);
      if (!files.length) return toast('Choisissez au moins un fichier', true);
      const items = await Promise.all(files.map(async fl => ({ fl, text: await fl.text() })));
      items.sort((a, b) => (/Numéro de série|Composants - Processeur/.test(b.text.slice(0, 600)) ? 1 : 0) - (/Numéro de série|Composants - Processeur/.test(a.text.slice(0, 600)) ? 1 : 0));
      const res = [];
      for (const it of items) {
        try {
          const r = await api('POST', `/api/import/glpi?` + qs({ site, type: f.type.value, personnels: f.perso.checked }), undefined, { body: it.text, headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
          res.push({ fichier: it.fl.name, site, ...r });
        } catch (er) { res.push({ fichier: it.fl.name, site, erreur: er.message }); }
      }
      showImportResults(res); invalidate('equipements');
    };
  }
  if (paramTab === 'journal') {
    const rows = await api('GET', '/api/journal');
    box.innerHTML = `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Détails</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td style="white-space:nowrap">${frDate(r.date)}</td><td>${esc(r.utilisateur)}</td><td><b>${esc(r.action)}</b></td><td>${esc(r.details)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Vide</td></tr>'}
      </tbody></table></div>`;
  }
  if (paramTab === 'sauvegarde') {
    box.innerHTML = `<div class="grid cols2"><div class="card"><h3>Sauvegarde de la base</h3><p class="muted">Télécharge une copie complète de la base (fichier .db). Les documents joints sont dans le dossier <span class="mono">data\\documents</span> du serveur : sauvegardez tout le dossier <span class="mono">data</span>.</p><button class="btn primary" id="bk">${ICON.dl}Télécharger une sauvegarde</button></div>
      <div class="card"><h3>Export Excel complet</h3><p class="muted">Classeur avec la synthèse et une feuille par module (équipements, personnes, tickets, journal, logiciels, fournisseurs, contrats, projets, documents, stock, mouvements, planning de la semaine).</p><button class="btn accent" id="bx">${ICON.xls}Exporter tout en Excel</button></div></div>`;
    $('#bk').onclick = () => download('/api/sauvegarde');
    $('#bx').onclick = () => download('/api/export?type=complet');
  }
}
function showImportResults(res) {
  const html = `<div class="card"><h3>Résultat de l'import</h3><div class="tablewrap"><table><thead><tr><th>Fichier</th><th>Type</th><th>Site</th><th class="num">Lignes</th><th class="num">Ajoutés</th><th class="num">Mis à jour</th><th class="num">Ignorés</th><th class="num">Rattachés à un PC</th><th>Remarques</th></tr></thead><tbody>
    ${res.map(r => r.erreur ? `<tr><td>${esc(r.fichier)}</td><td colspan="8" class="late">${esc(r.erreur)}</td></tr>` : `<tr><td>${esc(r.fichier)}</td><td>${esc(r.libelle)}</td><td>${esc(r.site)}</td><td class="num">${nf(r.lus)}</td><td class="num"><b>${nf(r.ajoutes)}</b></td><td class="num">${nf(r.mis_a_jour)}</td><td class="num">${nf(r.ignores)}</td><td class="num">${nf(r.rattaches)}</td>
      <td class="small">${r.type === 'logiciels' ? 'Mises à jour Windows et pilotes ignorés' : ''}${r.personnels && (r.personnels['téléphone'] || r.personnels['stockage amovible']) ? `${r.personnels['téléphone']} téléphone(s) et ${r.personnels['stockage amovible']} stockage(s) USB personnels détectés` : ''}</td></tr>`).join('')}
    </tbody></table></div></div>`;
  const box = $('#imp-res');
  if (box) box.innerHTML = html;
  else modal({ title: "Résultat de l'import", size: 'lg', body: html, footer: '' });
}

boot().catch(e => { document.body.innerHTML = `<div class="empty">Impossible de joindre le serveur : ${esc(e.message)}</div>`; });
