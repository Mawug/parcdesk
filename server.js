'use strict';
/*
 * ParcDesk – gestion du parc informatique, assistance et diffusion de messages
 * © 2026 Dav Mawugbe – tous droits réservés (voir LICENSE)
 * Node.js (>= 22.13) uniquement, aucune dépendance npm. Base SQLite intégrée (node:sqlite) : ./data/inventaire.db
 * Lancement : node server.js   (port 3100 par défaut, variable PORT pour changer)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');
const { buildXlsx, zip } = require('./lib/xlsx');
const { ENTITES, LISTES_MODIFIABLES, LISTES_FIXES, sqlType } = require('./lib/entities');
const glpi = require('./lib/glpi');

const PORT = parseInt(process.env.PORT || '3100', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const DOCS_DIR = path.join(DATA_DIR, 'documents');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_HOURS = 12;
const MAX_UPLOAD = 50 * 1024 * 1024;
const VERSION = '3.3.0';

fs.mkdirSync(DOCS_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'inventaire.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

// =================================================================== Schéma
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nom TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','editeur','lecteur','superviseur')),
  actif INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS listes (type TEXT NOT NULL, valeur TEXT NOT NULL, ordre INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (type, valeur));
CREATE TABLE IF NOT EXISTS parametres (cle TEXT PRIMARY KEY, valeur TEXT);
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  designation TEXT NOT NULL, categorie TEXT, site TEXT, emplacement TEXT, unite TEXT NOT NULL DEFAULT 'pièce',
  qte_service INTEGER NOT NULL DEFAULT 0 CHECK (qte_service >= 0),
  qte_stock INTEGER NOT NULL DEFAULT 0 CHECK (qte_stock >= 0),
  qte_hs INTEGER NOT NULL DEFAULT 0 CHECK (qte_hs >= 0),
  seuil_alerte INTEGER NOT NULL DEFAULT 0 CHECK (seuil_alerte >= 0),
  commentaires TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (designation, site)
);
CREATE TABLE IF NOT EXISTS mouvements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
  article TEXT NOT NULL, site TEXT, type TEXT NOT NULL, quantite INTEGER NOT NULL, motif TEXT, utilisateur TEXT,
  date TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL DEFAULT (datetime('now','localtime')), utilisateur TEXT, action TEXT NOT NULL, details TEXT);
CREATE TABLE IF NOT EXISTS planning_membres (id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT NOT NULL, rotation INTEGER NOT NULL DEFAULT 1, ordre INTEGER NOT NULL DEFAULT 0, actif INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS planning_postes (id INTEGER PRIMARY KEY AUTOINCREMENT, libelle TEXT NOT NULL UNIQUE, ordre INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS planning (semaine TEXT NOT NULL, membre_id INTEGER NOT NULL REFERENCES planning_membres(id) ON DELETE CASCADE, jour INTEGER NOT NULL CHECK (jour BETWEEN 0 AND 6), valeur TEXT, PRIMARY KEY (semaine, membre_id, jour));
`);

// Tables des entités : colonnes créées / complétées à partir des définitions
for (const ent of Object.values(ENTITES)) {
  db.exec(`CREATE TABLE IF NOT EXISTS ${ent.table} (id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_by TEXT)`);
}
for (const ent of Object.values(ENTITES)) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${ent.table})`).all().map(c => c.name));
  for (const col of ['updated_by']) if (!existing.has(col)) db.exec(`ALTER TABLE ${ent.table} ADD COLUMN ${col} TEXT`);
  for (const f of ent.fields) {
    if (existing.has(f.k)) continue;
    db.exec(`ALTER TABLE ${ent.table} ADD COLUMN ${f.k} ${sqlType(f)}`);
    existing.add(f.k);
  }
  for (const f of ent.fields) {
    if (f.unique) db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${ent.table}_${f.k} ON ${ent.table}(${f.k}) WHERE ${f.k} IS NOT NULL`);
    if (['ref', 'user'].includes(f.type) || f.filter) db.exec(`CREATE INDEX IF NOT EXISTS ix_${ent.table}_${f.k} ON ${ent.table}(${f.k})`);
  }
  if (ent.fields.some(f => f.k === 'glpi_cle')) db.exec(`CREATE INDEX IF NOT EXISTS ix_${ent.table}_glpi ON ${ent.table}(glpi_cle)`);
}
db.exec(`
CREATE TABLE IF NOT EXISTS diffusions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, titre TEXT NOT NULL, message TEXT NOT NULL, niveau TEXT NOT NULL DEFAULT 'Info',
  cible_type TEXT NOT NULL DEFAULT 'tous', cible_valeur TEXT, expire_le TEXT NOT NULL, auteur TEXT, annulee INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS diffusion_lectures (
  diffusion_id INTEGER NOT NULL REFERENCES diffusions(id) ON DELETE CASCADE, utilisateur TEXT NOT NULL COLLATE NOCASE, poste TEXT,
  lu_le TEXT NOT NULL DEFAULT (datetime('now','localtime')), PRIMARY KEY (diffusion_id, utilisateur));
CREATE TABLE IF NOT EXISTS agents (
  poste TEXT PRIMARY KEY COLLATE NOCASE, utilisateur TEXT, domaine TEXT, groupes TEXT, ip TEXT, version TEXT, vu_le TEXT, vu_ms INTEGER);
`);
if (!db.prepare('PRAGMA table_info(diffusions)').all().some(c => c.name === 'auteur_id')) db.exec('ALTER TABLE diffusions ADD COLUMN auteur_id INTEGER');
if (!db.prepare('PRAGMA table_info(agents)').all().some(c => c.name === 'inventaire_le')) db.exec('ALTER TABLE agents ADD COLUMN inventaire_le TEXT');
if (!db.prepare('PRAGMA table_info(sessions)').all().some(c => c.name === 'type')) db.exec("ALTER TABLE sessions ADD COLUMN type TEXT NOT NULL DEFAULT 'web'");
db.exec(`CREATE TABLE IF NOT EXISTS ticket_suivis (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  auteur TEXT, texte TEXT NOT NULL, systeme INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL DEFAULT (datetime('now','localtime')))`);

// Listes de choix : valeurs par défaut des listes absentes
{
  const has = new Set(db.prepare('SELECT DISTINCT type FROM listes').all().map(r => r.type));
  const ins = db.prepare('INSERT OR IGNORE INTO listes (type, valeur, ordre) VALUES (?, ?, ?)');
  for (const [type, def] of Object.entries(LISTES_MODIFIABLES)) {
    if (!has.has(type)) def.defaut.forEach((v, i) => ins.run(type, v, i));
  }
}
// Paramètres et planning par défaut
{
  const insP = db.prepare('INSERT OR IGNORE INTO parametres (cle, valeur) VALUES (?, ?)');
  insP.run('portail_actif', '1');
  insP.run('organisation', '');
  insP.run('titre_planning', 'Planning hebdomadaire du service informatique');
  insP.run('agent_cle', crypto.randomBytes(18).toString('base64url'));
  insP.run('agent_intervalle', '15');
  insP.run('agent_fonctions_sup', 'Superviseur, Responsable');
  insP.run('agent_groupes_sup', '');
  insP.run('agent_inventaire', '1');
  if (!db.prepare('SELECT COUNT(*) n FROM planning_postes').get().n) {
    const i = db.prepare('INSERT INTO planning_postes (libelle, ordre) VALUES (?,?)');
    ['Matin 07:00 - 14:00', 'Après-midi 14:00 - 20:00', 'Journée 08:00 - 17:00', 'Repos', 'Congé', 'Garde', 'Astreinte'].forEach((p, k) => i.run(p, k));
  }
}
const param = k => (db.prepare('SELECT valeur FROM parametres WHERE cle = ?').get(k) || {}).valeur;

// =================================================================== Outils
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [algo, saltHex, hashHex] = stored.split('$');
    if (algo !== 'scrypt') return false;
    const hash = crypto.scryptSync(pw, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
    const ref = Buffer.from(hashHex, 'hex');
    return ref.length === hash.length && crypto.timingSafeEqual(ref, hash);
  } catch { return false; }
}
// hachage factice : la vérification prend le même temps que l'identifiant existe ou non
const HASH_FACTICE = hashPassword(crypto.randomBytes(16).toString('hex'));
function verifierConnexion(identifiant, motDePasse) {
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND actif = 1').get(String(identifiant || '').slice(0, 50));
  const ok = verifyPassword(String(motDePasse || '').slice(0, 200), u ? u.pass_hash : HASH_FACTICE);
  return u && ok ? u : null;
}
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const ENTETES_SECURITE = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' };
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', ...ENTETES_SECURITE, ...headers,
  });
  res.end(isBuf ? body : JSON.stringify(body));
}
function readRaw(req, max) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { reject(new HttpError(413, `Fichier trop volumineux (max ${Math.round(max / 1048576)} Mo)`)); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readRaw(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'JSON invalide'); }
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch { /* cookie ignoré */ } } });
  return out;
}
function str(v, max = 500) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s.slice(0, max);
}
function int(v, def = 0) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'Les quantités doivent être des nombres entiers positifs');
  return n;
}
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function journal(user, action, details) {
  db.prepare('INSERT INTO journal (utilisateur, action, details) VALUES (?, ?, ?)').run(user ? user.nom : null, action, details ? String(details).slice(0, 1000) : null);
}
let enTransaction = false;
function tx(fn) {
  if (enTransaction) return fn(); // appel imbriqué : il rejoint la transaction en cours
  db.exec('BEGIN IMMEDIATE');
  enTransaction = true;
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } finally { enTransaction = false; }
}
function getListes() {
  const out = {};
  for (const t of Object.keys(LISTES_MODIFIABLES)) out[t] = [];
  for (const r of db.prepare('SELECT type, valeur FROM listes ORDER BY type, ordre, valeur').all()) if (out[r.type]) out[r.type].push(r.valeur);
  return { ...out, ...LISTES_FIXES };
}
const likeEsc = s => '%' + String(s).replace(/[%_\\]/g, m => '\\' + m) + '%';

// =================================================================== Sessions et droits
function currentUser(req) {
  const token = parseCookies(req).pd_session;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = db.prepare(`SELECT u.id, u.username, u.nom, u.role, u.actif, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.type = 'web'`).get(token);
  if (!row || row.expires < Date.now() || !row.actif || row.role === 'superviseur') return null;
  return { id: row.id, username: row.username, nom: row.nom, role: row.role, token };
}
const sessionCookie = (token, maxAge) => `pd_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
function createSession(userId, type = 'web') {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires, type) VALUES (?, ?, ?, ?)').run(token, userId, Date.now() + SESSION_HOURS * 3600 * 1000, type);
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  return token;
}
const limites = new Map(); // clé -> { n, debut }
setInterval(() => { const t = Date.now(); for (const [k, v] of limites) if (t - v.debut > 2 * 3600 * 1000) limites.delete(k); }, 10 * 60 * 1000).unref();
function limiter(key, max, fenetreMs, msg) {
  const now = Date.now();
  const a = limites.get(key);
  if (!a || now - a.debut > fenetreMs) { limites.set(key, { n: 1, debut: now }); return; }
  a.n++;
  if (a.n > max) throw new HttpError(429, msg);
}
const estLocal = ip => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
function adressesServeur() {
  return Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
}
const ROLE_RANK = { superviseur: 0, lecteur: 1, editeur: 2, admin: 3 };
function need(user, role) {
  if (!user) throw new HttpError(401, 'Connexion requise');
  if (ROLE_RANK[user.role] < ROLE_RANK[role]) throw new HttpError(403, 'Droits insuffisants');
}

// =================================================================== Moteur d'entités
const userField = f => f.type === 'user';
function labelSql(entName, alias) { return ENTITES[entName].libelle.replace(/\{t\}/g, alias); }
function selectSql(ent) {
  const extra = ent.fields.filter(f => f.type === 'ref' || userField(f)).map(f => f.type === 'ref'
    ? `(SELECT ${labelSql(f.ref, 'r')} FROM ${ENTITES[f.ref].table} r WHERE r.id = t.${f.k}) AS ${f.k}__label`
    : `(SELECT u.nom FROM users u WHERE u.id = t.${f.k}) AS ${f.k}__label`);
  return `SELECT t.*${extra.length ? ', ' + extra.join(', ') : ''} FROM ${ent.table} t`;
}
function listEntite(name, q = {}, opts = {}) {
  const ent = ENTITES[name];
  const where = [], params = [];
  for (const f of ent.fields) {
    const val = q[f.k];
    if (val === undefined || val === '') continue;
    if (f.type === 'ref' || f.type === 'user' || f.type === 'int' || f.type === 'bool') {
      if (val === 'aucun') { where.push(`t.${f.k} IS NULL`); continue; }
      where.push(`t.${f.k} = ?`); params.push(Number(val));
    } else if (f.filter || f.type === 'select') { where.push(`t.${f.k} = ?`); params.push(String(val)); }
  }
  if (name === 'tickets' && q.ouverts === '1') where.push("t.statut NOT IN ('Résolu','Clos')");
  if (q.q) {
    const sf = ent.fields.filter(f => f.search).map(f => `t.${f.k} LIKE ? ESCAPE '\\'`);
    const rf = ent.fields.filter(f => f.type === 'ref' && f.list).map(f => `(SELECT ${labelSql(f.ref, 'r')} FROM ${ENTITES[f.ref].table} r WHERE r.id = t.${f.k}) LIKE ? ESCAPE '\\'`);
    const all = [...sf, ...rf];
    if (all.length) { where.push('(' + all.join(' OR ') + ')'); all.forEach(() => params.push(likeEsc(q.q))); }
  }
  const order = ent.ordre.split(',').map(s => s.trim()).map(s => /^[a-z_]+( |$)/.test(s) ? 't.' + s : s).join(', ');
  const limit = opts.limit ? ` LIMIT ${Number(opts.limit)}` : '';
  return db.prepare(`${selectSql(ent)} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}${limit}`).all(...params);
}
function getEntite(name, id) {
  const ent = ENTITES[name];
  return db.prepare(`${selectSql(ent)} WHERE t.id = ?`).get(id);
}
function nextCode(ent, field) {
  const c = ent.code;
  const prefix = c.prefixe + (c.annuel ? new Date().getFullYear() + '-' : '');
  const rows = db.prepare(`SELECT ${c.champ} AS c FROM ${ent.table} WHERE ${c.champ} LIKE ?`).all(prefix + '%');
  let max = 0;
  for (const r of rows) { const n = parseInt(String(r.c).slice(prefix.length), 10); if (n > max) max = n; }
  return prefix + String(max + 1).padStart(c.chiffres, '0');
}
function cleanEntite(name, body, old) {
  const ent = ENTITES[name];
  const out = {};
  for (const f of ent.fields) {
    if (['readonly', 'hidden'].includes(f.type)) continue;
    if (!(f.k in body)) { if (!old && f.def !== undefined) out[f.k] = f.def === '@today' ? today() : f.def; continue; }
    let v = body[f.k];
    switch (f.type) {
      case 'int': case 'percent':
        if (v === '' || v === null || v === undefined) { v = null; break; }
        v = Number(v);
        if (!Number.isInteger(v) || v < 0) throw new HttpError(400, `${f.label} : nombre entier positif attendu`);
        if (f.type === 'percent' && v > 100) v = 100;
        break;
      case 'num':
        if (v === '' || v === null || v === undefined) { v = null; break; }
        v = Number(String(v).replace(/\s/g, '').replace(',', '.'));
        if (!Number.isFinite(v)) throw new HttpError(400, `${f.label} : nombre attendu`);
        break;
      case 'bool': v = v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0; break;
      case 'date':
        v = str(v, 10);
        if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, `${f.label} : date invalide`);
        break;
      case 'ref': case 'user':
        if (v === '' || v === null || v === undefined) { v = null; break; }
        v = Number(v);
        if (!Number.isInteger(v)) throw new HttpError(400, `${f.label} : valeur invalide`);
        if (!db.prepare(`SELECT 1 FROM ${f.type === 'user' ? 'users' : ENTITES[f.ref].table} WHERE id = ?`).get(v)) throw new HttpError(400, `${f.label} : élément introuvable`);
        break;
      case 'textarea': v = str(v, 10000); break;
      default: v = str(v, 300);
    }
    out[f.k] = v;
  }
  for (const f of ent.fields) {
    if (f.required && !['readonly', 'hidden'].includes(f.type)) {
      const val = f.k in out ? out[f.k] : old && old[f.k];
      if (val === null || val === undefined || val === '') throw new HttpError(400, `${f.label} : champ obligatoire`);
    }
  }
  return out;
}
// Règles propres à certains modules
const HOOKS = {
  equipements: {
    avant(data, old) { if (!old && !data.code) data.code = nextCode(ENTITES.equipements); if (old && 'code' in data && !data.code) data.code = old.code; },
  },
  tickets: {
    avant(data, old, user) {
      if (!old) { data.numero = nextCode(ENTITES.tickets); data.source = data.source || 'Interne'; }
      const ferme = s => s === 'Résolu' || s === 'Clos';
      if (data.statut && ferme(data.statut) && !(old && old.resolu_le)) data.resolu_le = new Date().toLocaleString('sv-SE').slice(0, 16);
      if (data.statut && !ferme(data.statut) && old && old.resolu_le) data.resolu_le = null;
      if (!old && data.statut === 'Nouveau' && data.technicien_id) data.statut = 'En cours';
    },
    apres(id, data, old, user) {
      const add = (t) => db.prepare('INSERT INTO ticket_suivis (ticket_id, auteur, texte, systeme) VALUES (?,?,?,1)').run(id, user ? user.nom : 'Portail', t);
      if (!old) { add('Ticket créé' + (data.source === 'Portail' ? ' depuis le portail de demande' : '')); return; }
      if ('statut' in data && data.statut !== old.statut) add(`Statut : ${old.statut || '—'} → ${data.statut}`);
      if ('technicien_id' in data && data.technicien_id !== old.technicien_id) {
        const n = data.technicien_id ? (db.prepare('SELECT nom FROM users WHERE id=?').get(data.technicien_id) || {}).nom : 'personne';
        add(`Pris en charge par : ${n}`);
      }
      if ('priorite' in data && data.priorite !== old.priorite) add(`Priorité : ${old.priorite || '—'} → ${data.priorite}`);
    },
  },
  notes: { avant(data, old, user) { if (!old) data.auteur = user.nom; } },
  projets: { supprimer(id) { db.prepare('DELETE FROM taches WHERE projet_id = ?').run(id); } },
  documents: {
    supprimer(id, old) { if (old.fichier_chemin) fs.rm(path.join(DOCS_DIR, old.fichier_chemin), { force: true }, () => {}); },
  },
};
function saveEntite(name, body, user, id) {
  const ent = ENTITES[name];
  const old = id ? db.prepare(`SELECT * FROM ${ent.table} WHERE id = ?`).get(id) : null;
  if (id && !old) throw new HttpError(404, 'Élément introuvable');
  const data = cleanEntite(name, body, old);
  if (name === 'equipements' && data.rattache_a && id && data.rattache_a === id) throw new HttpError(400, 'Un équipement ne peut pas être rattaché à lui-même');
  const h = HOOKS[name] || {};
  if (h.avant) h.avant(data, old, user);
  data.updated_by = user ? user.nom : 'Portail';
  const keys = Object.keys(data);
  try {
    let newId = id;
    tx(() => {
      if (old) {
        db.prepare(`UPDATE ${ent.table} SET ${keys.map(k => k + ' = ?').join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`).run(...keys.map(k => data[k]), id);
      } else {
        newId = Number(db.prepare(`INSERT INTO ${ent.table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map(k => data[k])).lastInsertRowid);
      }
      if (h.apres) h.apres(newId, data, old, user);
    });
    const lib = db.prepare(`SELECT ${labelSql(name, 't')} AS l FROM ${ent.table} t WHERE id = ?`).get(newId).l;
    if (!ent.interne) {
      if (old) {
        const ch = keys.filter(k => k !== 'updated_by' && (old[k] ?? null) !== (data[k] ?? null)).map(k => (ent.fields.find(f => f.k === k) || {}).label || k);
        if (ch.length) journal(user, `Modification ${ent.singulier}`, `${lib} (${ch.join(', ')})`);
      } else journal(user, `Ajout ${ent.singulier}`, lib);
    }
    return getEntite(name, newId);
  } catch (err) {
    if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'Cette valeur existe déjà (code ou numéro en double)');
    throw err;
  }
}
function relatedOf(name, id) {
  const ent = ENTITES[name];
  const out = [];
  for (const r of ent.related || []) out.push({ ...r, lignes: listEntite(r.entite, { [r.champ]: id }, { limit: 300 }) });
  if (name === 'tickets') out.push({ suivis: db.prepare('SELECT * FROM ticket_suivis WHERE ticket_id = ? ORDER BY id').all(id) });
  if (name === 'projets') out.push({ taches: listEntite('taches', { projet_id: id }) });
  return out;
}

// =================================================================== Stock (quantités)
const MOUVEMENTS = {
  entree: { label: 'Entrée en stock', stock: +1 },
  affectation: { label: 'Mise en service', stock: -1, service: +1 },
  retour: { label: 'Retour en stock', service: -1, stock: +1 },
  panne_service: { label: 'Panne (en service)', service: -1, hs: +1 },
  panne_stock: { label: 'Panne (en stock)', stock: -1, hs: +1 },
  reparation: { label: 'Réparé (retour stock)', hs: -1, stock: +1 },
  rebut: { label: 'Mise au rebut', hs: -1 },
  sortie: { label: 'Sortie définitive (stock)', stock: -1 },
};
const libelleMouvement = t => t === 'inventaire' ? 'Inventaire initial' : t === 'ajustement' ? 'Correction manuelle' : (MOUVEMENTS[t] || {}).label || t;
function cleanArticle(b) {
  const a = {
    designation: str(b.designation, 150), categorie: str(b.categorie, 100), site: str(b.site, 100), emplacement: str(b.emplacement, 150),
    unite: str(b.unite, 30) || 'pièce', qte_service: int(b.qte_service), qte_stock: int(b.qte_stock), qte_hs: int(b.qte_hs),
    seuil_alerte: int(b.seuil_alerte), commentaires: str(b.commentaires, 2000),
  };
  if (!a.designation) throw new HttpError(400, 'La désignation est obligatoire');
  return a;
}
function listArticles(q) {
  const where = [], params = [];
  if (q.site) { where.push('site = ?'); params.push(q.site); }
  if (q.categorie) { where.push('categorie = ?'); params.push(q.categorie); }
  if (q.q) { where.push("(designation LIKE ? ESCAPE '\\' OR emplacement LIKE ? ESCAPE '\\' OR commentaires LIKE ? ESCAPE '\\')"); params.push(likeEsc(q.q), likeEsc(q.q), likeEsc(q.q)); }
  if (q.alerte === '1') where.push('seuil_alerte > 0 AND qte_stock <= seuil_alerte');
  return db.prepare(`SELECT *, (qte_service + qte_stock + qte_hs) AS qte_totale FROM articles ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY site, categorie, designation`).all(...params);
}
function listMouvements(q) {
  const where = [], params = [];
  if (q.article_id) { where.push('article_id = ?'); params.push(Number(q.article_id)); }
  if (q.site) { where.push('site = ?'); params.push(q.site); }
  if (q.du) { where.push('date >= ?'); params.push(q.du); }
  if (q.au) { where.push('date <= ?'); params.push(q.au + ' 23:59:59'); }
  const limit = Math.min(parseInt(q.limit || '500', 10) || 500, 10000);
  return db.prepare(`SELECT * FROM mouvements ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, id DESC LIMIT ${limit}`).all(...params)
    .map(m => ({ ...m, type_libelle: libelleMouvement(m.type) }));
}

// =================================================================== Planning
function lundi(d) {
  const x = d ? new Date(d + 'T12:00:00') : new Date();
  if (isNaN(x)) throw new HttpError(400, 'Date invalide');
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
function decaler(semaine, jours) {
  const x = new Date(semaine + 'T12:00:00'); x.setDate(x.getDate() + jours);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
function getPlanning(semaine) {
  const membres = db.prepare('SELECT * FROM planning_membres WHERE actif = 1 ORDER BY ordre, id').all();
  const postes = db.prepare('SELECT * FROM planning_postes ORDER BY ordre, id').all();
  const cells = db.prepare('SELECT membre_id, jour, valeur FROM planning WHERE semaine = ?').all(semaine);
  return { semaine, titre: param('titre_planning'), membres, postes, cells };
}
function planningXlsx(semaine) {
  const p = getPlanning(semaine);
  const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  const dates = JOURS.map((j, i) => { const d = decaler(semaine, i); return `${j} ${d.slice(8)}/${d.slice(5, 7)}`; });
  const rows = p.membres.map(m => [m.nom, ...JOURS.map((_, i) => (p.cells.find(c => c.membre_id === m.id && c.jour === i) || {}).valeur || '')]);
  return { name: `Planning ${semaine.slice(8)}-${semaine.slice(5, 7)}`, columns: [{ header: 'Nom', width: 14 }, ...dates.map(h => ({ header: h, width: 24 }))], rows };
}

// =================================================================== Tableau de bord
function tableauDeBord() {
  const q = (sql, ...p) => db.prepare(sql).all(...p);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const auj = today();
  const sem = lundi(), jour = (new Date().getDay() + 6) % 7;
  return {
    parc: one(`SELECT COUNT(*) total, SUM(statut='En service') service, SUM(statut IN ('En panne','En réparation')) panne,
      SUM(statut='Hors service') hs, SUM(statut='À vérifier') verifier, SUM(personne_id IS NOT NULL) attribues FROM equipements`),
    parSite: q("SELECT COALESCE(site,'—') cle, COUNT(*) n FROM equipements WHERE statut <> 'Hors service' GROUP BY 1 ORDER BY n DESC"),
    parCategorie: q("SELECT categorie cle, COUNT(*) n FROM equipements WHERE statut <> 'Hors service' GROUP BY 1 ORDER BY n DESC LIMIT 8"),
    tickets: one(`SELECT SUM(statut NOT IN ('Résolu','Clos')) ouverts, SUM(statut NOT IN ('Résolu','Clos') AND technicien_id IS NULL) non_assignes,
      SUM(statut NOT IN ('Résolu','Clos') AND priorite IN ('Haute','Critique')) urgents,
      SUM(date(created_at) = date('now','localtime')) aujourdhui, SUM(resolu_le >= date('now','localtime','-7 days')) resolus7 FROM tickets`),
    ticketsOuverts: listEntite('tickets', { ouverts: '1' }, { limit: 8 }),
    planningJour: db.prepare(`SELECT m.nom, p.valeur FROM planning_membres m LEFT JOIN planning p ON p.membre_id = m.id AND p.semaine = ? AND p.jour = ?
      WHERE m.actif = 1 ORDER BY m.ordre, m.id`).all(sem, jour),
    stock: one('SELECT COUNT(*) articles, COALESCE(SUM(qte_service),0) service, COALESCE(SUM(qte_stock),0) stock, COALESCE(SUM(qte_hs),0) hs FROM articles'),
    alertes: {
      stock: q('SELECT id, designation, site, qte_stock, seuil_alerte FROM articles WHERE seuil_alerte > 0 AND qte_stock <= seuil_alerte ORDER BY qte_stock LIMIT 10'),
      garanties: q(`SELECT id, code, designation, fin_garantie FROM equipements WHERE fin_garantie BETWEEN ? AND date(?, '+60 days') ORDER BY fin_garantie LIMIT 10`, auj, auj),
      contrats: q(`SELECT c.id, c.objet, c.date_fin, f.nom fournisseur FROM contrats c LEFT JOIN fournisseurs f ON f.id = c.fournisseur_id
        WHERE c.statut IN ('Actif','À renouveler') AND c.date_fin IS NOT NULL AND c.date_fin <= date(?, '+60 days') ORDER BY c.date_fin LIMIT 10`, auj),
      projets: q(`SELECT id, nom, echeance, avancement FROM projets WHERE statut NOT IN ('Terminé','Abandonné') AND echeance IS NOT NULL AND echeance < ? ORDER BY echeance LIMIT 10`, auj),
      licences: q(`SELECT id, nom, expiration_licence FROM logiciels WHERE expiration_licence IS NOT NULL AND expiration_licence <= date(?, '+60 days') ORDER BY expiration_licence LIMIT 10`, auj),
    },
    journal: listEntite('notes', {}, { limit: 6 }),
    postes: one('SELECT COUNT(*) total, SUM(vu_ms > ?) en_ligne FROM agents', Date.now() - ENLIGNE_MS),
    aValider: one("SELECT COUNT(*) n FROM equipements WHERE statut = 'À vérifier' AND source = 'Application des postes'").n,
    diffusions: q(`SELECT d.id, d.titre, d.niveau, (SELECT COUNT(*) FROM diffusion_lectures l WHERE l.diffusion_id = d.id) lus FROM diffusions d
      WHERE d.annulee = 0 AND d.expire_le > datetime('now','localtime') ORDER BY d.id DESC LIMIT 5`),
    projets: q(`SELECT id, nom, statut, avancement, echeance FROM projets WHERE statut IN ('En cours','À lancer') ORDER BY echeance IS NULL, echeance LIMIT 6`),
  };
}

// =================================================================== Export Excel
function fr(d) { if (!d) return d; const m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(d); return m ? `${m[3]}/${m[2]}/${m[1]}${m[4]}` : d; }
function sheetEntite(name, q) {
  const ent = ENTITES[name];
  const fields = ent.fields.filter(f => f.type !== 'hidden');
  const rows = listEntite(name, q);
  const cols = fields.map(f => ({ header: f.label, width: f.type === 'textarea' ? 45 : ['date', 'int', 'num', 'percent', 'bool'].includes(f.type) ? 13 : 20 }));
  cols.push({ header: 'Créé le', width: 18 }, { header: 'Modifié le', width: 18 }, { header: 'Modifié par', width: 16 });
  return {
    name: ent.label, columns: cols,
    rows: rows.map(r => [...fields.map(f => {
      let v = (f.type === 'ref' || f.type === 'user') ? r[f.k + '__label'] : r[f.k];
      if (f.type === 'bool') return v ? 'Oui' : 'Non';
      if (f.type === 'date' || f.k === 'created_at') return fr(v);
      return v;
    }), fr(r.created_at), fr(r.updated_at), r.updated_by]),
  };
}
const ART_COLS = [['designation', 'Article', 24], ['categorie', 'Catégorie', 15], ['site', 'Site', 13], ['emplacement', 'Emplacement', 18], ['unite', 'Unité', 9],
  ['qte_service', 'En service', 11], ['qte_stock', 'En stock', 10], ['qte_hs', 'Hors service', 12], ['qte_totale', 'Total', 9], ['seuil_alerte', "Seuil d'alerte", 13],
  ['alerte', 'Alerte', 12], ['commentaires', 'Commentaires', 40], ['updated_at', 'Dernière modification', 19]];
const MV_COLS = [['date', 'Date', 19], ['article', 'Article', 24], ['site', 'Site', 13], ['type_libelle', 'Mouvement', 22], ['quantite', 'Quantité', 10], ['motif', 'Motif / bénéficiaire', 34], ['utilisateur', 'Par', 18]];
const toSheet = (name, cols, rows) => ({ name, columns: cols.map(([, h, w]) => ({ header: h, width: w })), rows: rows.map(r => cols.map(([k]) => ['updated_at', 'date'].includes(k) ? fr(r[k]) : r[k])) });
function sheetStock(q) { return toSheet('Stock et quantités', ART_COLS, listArticles(q).map(a => ({ ...a, alerte: a.seuil_alerte > 0 && a.qte_stock <= a.seuil_alerte ? 'Stock bas' : '' }))); }
function exportWorkbook(type, q) {
  const sheets = [];
  if (type === 'complet') {
    const t = tableauDeBord();
    sheets.push({ name: 'Synthèse', columns: [{ header: 'Indicateur', width: 42 }, { header: 'Valeur', width: 22 }], rows: [
      ['Organisation', param('organisation')], ["Date de l'export", new Date().toLocaleString('fr-FR')],
      ['Équipements (total)', t.parc.total], ['  En service', t.parc.service || 0], ['  En panne / réparation', t.parc.panne || 0], ['  Hors service', t.parc.hs || 0], ['  À vérifier', t.parc.verifier || 0], ['  Attribués à une personne', t.parc.attribues || 0],
      ...t.parSite.map(r => ['  Site (hors HS) : ' + r.cle, r.n]),
      ['Tickets ouverts', t.tickets.ouverts || 0], ['  Non assignés', t.tickets.non_assignes || 0], ['  Urgents (haute / critique)', t.tickets.urgents || 0],
      ['Articles suivis en quantité', t.stock.articles], ['  Quantité en service', t.stock.service], ['  Quantité en stock', t.stock.stock], ['  Quantité hors service', t.stock.hs],
      ['Articles en stock bas', t.alertes.stock.length], ['Contrats à renouveler (60 j)', t.alertes.contrats.length], ['Projets en retard', t.alertes.projets.length],
    ] });
    for (const n of ['equipements', 'personnes', 'tickets', 'notes', 'logiciels', 'fournisseurs', 'contrats', 'projets', 'documents']) sheets.push(sheetEntite(n, {}));
    sheets.push(sheetStock({}));
    sheets.push(toSheet('Mouvements', MV_COLS, listMouvements({ limit: '10000' })));
    sheets.push(planningXlsx(lundi()));
  } else if (type === 'stock') sheets.push(sheetStock(q));
  else if (type === 'mouvements') sheets.push(toSheet('Mouvements', MV_COLS, listMouvements({ ...q, limit: '10000' })));
  else if (type === 'planning') sheets.push(planningXlsx(lundi(q.semaine)));
  else if (ENTITES[type] && !ENTITES[type].interne) sheets.push(sheetEntite(type, q));
  else throw new HttpError(400, "Type d'export inconnu");
  return buildXlsx(sheets);
}
function sendXlsx(res, buf, nom) {
  send(res, 200, buf, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="ParcDesk-${nom}-${today()}.xlsx"`,
  });
}


// =================================================================== Diffusion de messages et application des postes
const ENLIGNE_MS = 2 * 60 * 1000;
const NIVEAUX = ['Info', 'Important', 'Urgent'];
const CIBLES = { tous: 'Tout le monde', activite: 'Activité / service', role: 'Rôle / fonction', groupe: 'Groupe AD' };
const norm = s => String(s || '').trim().toLowerCase();
function profilPoste(utilisateur, groupes) {
  const p = utilisateur ? db.prepare("SELECT id, nom, service, fonction, site FROM personnes WHERE identifiant = ? COLLATE NOCASE ORDER BY statut = 'Actif' DESC LIMIT 1").get(utilisateur) : null;
  return { personne: p || null, service: norm(p && p.service), fonction: norm(p && p.fonction), groupes: new Set((groupes || []).map(g => norm(String(g).split('\\').pop()))) };
}
function cibleOk(d, prof) {
  const v = norm(d.cible_valeur);
  if (d.cible_type === 'tous') return true;
  if (d.cible_type === 'activite') return !!v && prof.service === v;
  if (d.cible_type === 'role') return !!v && prof.fonction === v;
  if (d.cible_type === 'groupe') return !!v && prof.groupes.has(v);
  return false;
}
const libCible = d => d.cible_type === 'tous' ? 'Tout le monde' : `${CIBLES[d.cible_type] || d.cible_type} : ${d.cible_valeur || ''}`;
function diffusionsActives() {
  return db.prepare("SELECT * FROM diffusions WHERE annulee = 0 AND expire_le > datetime('now','localtime') ORDER BY id").all();
}
function agentAuth(req) {
  const cle = String(req.headers['x-agent-key'] || '');
  const ref = param('agent_cle') || '';
  if (!cle || cle.length !== ref.length || !crypto.timingSafeEqual(Buffer.from(cle), Buffer.from(ref))) throw new HttpError(403, "Clé de l'application invalide : redéployez la version fournie par la plateforme");
}
function agentsAvecProfil() {
  return db.prepare('SELECT * FROM agents ORDER BY poste').all().map(a => {
    const groupes = (() => { try { return JSON.parse(a.groupes || '[]'); } catch { return []; } })();
    const prof = profilPoste(a.utilisateur, groupes);
    return { ...a, groupes, en_ligne: !!a.vu_ms && Date.now() - a.vu_ms < ENLIGNE_MS, personne: prof.personne, _prof: prof };
  });
}
function detailDiffusion(id) {
  const d = db.prepare('SELECT * FROM diffusions WHERE id = ?').get(id);
  if (!d) throw new HttpError(404, 'Message introuvable');
  const lectures = db.prepare('SELECT * FROM diffusion_lectures WHERE diffusion_id = ? ORDER BY lu_le').all(id);
  const lus = new Set(lectures.map(l => norm(l.utilisateur)));
  const actif = !d.annulee && d.expire_le > new Date().toLocaleString('sv-SE');
  const attente = agentsAvecProfil().filter(a => a.en_ligne && a.utilisateur && !lus.has(norm(a.utilisateur)) && cibleOk(d, a._prof))
    .map(a => ({ poste: a.poste, utilisateur: a.utilisateur, personne: a.personne && a.personne.nom }));
  const pers = u => { const p = profilPoste(u, []).personne; return p ? p.nom : null; };
  return { ...d, cible: libCible(d), actif, lectures: lectures.map(l => ({ ...l, personne: pers(l.utilisateur) })), en_attente: actif ? attente : [] };
}

function creerDiffusion(b, user, origine) {
  const titre = str(b.titre, 150), message = str(b.message, 4000);
  if (!titre || !message) throw new HttpError(400, 'Le titre et le message sont obligatoires');
  const niveau = NIVEAUX.includes(b.niveau) ? b.niveau : 'Info';
  const cible_type = CIBLES[b.cible_type] ? b.cible_type : 'tous';
  const cible_valeur = cible_type === 'tous' ? null : str(b.cible_valeur, 120);
  if (cible_type !== 'tous' && !cible_valeur) throw new HttpError(400, 'Choisissez les destinataires');
  const minutes = Math.min(Math.max(parseInt(b.duree_minutes, 10) || 240, 5), 60 * 24 * 30);
  const expire = new Date(Date.now() + minutes * 60000).toLocaleString('sv-SE').slice(0, 19);
  const r = db.prepare('INSERT INTO diffusions (titre, message, niveau, cible_type, cible_valeur, expire_le, auteur, auteur_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(titre, message, niveau, cible_type, cible_valeur, expire, user.nom, user.id);
  journal(user, 'Diffusion', `${niveau} – ${titre} → ${libCible({ cible_type, cible_valeur })} (${origine})`);
  return Number(r.lastInsertRowid);
}
function ciblesDiffusion() {
  const groupes = new Set();
  for (const a of db.prepare('SELECT groupes FROM agents').all()) { try { JSON.parse(a.groupes || '[]').forEach(g => groupes.add(String(g))); } catch {} }
  const L = getListes();
  return { activites: L.services, roles: L.fonctions, groupes: [...groupes].sort((a, b) => a.localeCompare(b, 'fr')), niveaux: NIVEAUX, types: CIBLES };
}
const listeParam = k => String(param(k) || '').split(/[,;\n]/).map(x => norm(x)).filter(Boolean);
// Affiche l'« Espace superviseur » dans l'application si la session correspond à une fonction ou à un groupe autorisés
function espaceSuperviseurVisible(prof) {
  const fonctions = listeParam('agent_fonctions_sup'), groupes = listeParam('agent_groupes_sup');
  if (prof.fonction && fonctions.some(f => prof.fonction.includes(f))) return true;
  return groupes.some(g => prof.groupes.has(g));
}
function agentUser(req) {
  const m = /^Bearer ([a-f0-9]{64})$/.exec(String(req.headers.authorization || ''));
  if (!m) throw new HttpError(401, 'Connexion superviseur requise');
  const row = db.prepare(`SELECT u.id, u.username, u.nom, u.role, u.actif, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.type = 'agent'`).get(m[1]);
  if (!row || row.expires < Date.now() || !row.actif || !['superviseur', 'editeur', 'admin'].includes(row.role)) throw new HttpError(401, 'Session superviseur expirée : reconnectez-vous');
  return { id: row.id, username: row.username, nom: row.nom, role: row.role, token: m[1] };
}


// =================================================================== Inventaire remonté par l'application des postes
// Numéros de série génériques des PC montés / machines virtuelles : inutilisables pour identifier un équipement
const SERIE_BIDON = /^(to be filled.*|default string|system serial number|chassis serial number|not specified|not applicable|none|n\/?a|o\.?e\.?m\.?.*|0+|1+|x+|123456789\d*|unknown|empty|base board serial number|\s*)$/i;
function serieValide(s) {
  const v = (str(s, 100) || '').trim();
  return v.length >= 4 && !SERIE_BIDON.test(v) ? v : '';
}
const TEXTE_BIDON = /^(to be filled.*|default string|system manufacturer|system product name|system version|not specified|o\.?e\.?m\.?.*|none|unknown|\s*)$/i;
function texteValide(v, max) { const t = (str(v, max) || '').trim(); return t && !TEXTE_BIDON.test(t) ? t : null; }
function categoriePoste(m) {
  const chassis = Array.isArray(m.chassis) ? m.chassis.map(Number) : [];
  if (Number(m.type_produit) > 1) return { categorie: 'Serveur', format: m.virtuel ? 'Machine virtuelle' : 'Serveur' };
  if (m.virtuel) return { categorie: 'Poste fixe', format: 'Machine virtuelle' };
  if (chassis.some(c => [8, 9, 10, 14, 30, 31, 32].includes(c))) return { categorie: 'Ordinateur portable', format: 'Portable' };
  if (chassis.some(c => [35, 36].includes(c))) return { categorie: 'Mini-PC', format: 'Mini-PC' };
  if (chassis.some(c => [13].includes(c))) return { categorie: 'Poste fixe', format: 'Tout-en-un' };
  return { categorie: 'Poste fixe', format: chassis.includes(6) ? 'Mini Tower' : chassis.includes(7) ? 'Tower' : 'Desktop' };
}
function inventaireDemande(poste) {
  if (param('agent_inventaire') === '0') return false;
  const a = db.prepare("SELECT inventaire_le FROM agents WHERE poste = ?").get(poste);
  return !a || !a.inventaire_le || a.inventaire_le < db.prepare("SELECT strftime('%Y-%m-%d %H:%M', 'now', 'localtime', '-20 hours') AS t").get().t;
}
function enregistrerInventaire(b, { poste, utilisateur, domaine, ip }) {
  const m = b.materiel && typeof b.materiel === 'object' ? { ...b.materiel } : {};
  m.fabricant = texteValide(m.fabricant, 100); m.modele = texteValide(m.modele, 150);
  const maintenant = db.prepare("SELECT strftime('%Y-%m-%d %H:%M', 'now', 'localtime') AS t").get().t;
  const sites = getListes().sites || [];
  const siteDefaut = sites.length === 1 ? sites[0] : null;
  const prof = profilPoste(utilisateur, []);
  const session = utilisateur ? `${utilisateur}@${poste}` : null;
  const L = getListes();
  const cat = categoriePoste(m);
  const categorie = L.categories_equipement.includes(cat.categorie) ? cat.categorie : (L.categories_equipement.includes('Autre') ? 'Autre' : L.categories_equipement[0]);
  const serie = serieValide(m.serie);
  const pcCats = ['Poste fixe', 'Mini-PC', 'Ordinateur portable', 'Serveur', 'Serveur virtuel'];
  const champsPc = {
    systeme: str(m.systeme, 150) || null, processeur: str(m.processeur, 150) || null, ram: str(m.ram, 50) || null,
    stockage: str(m.stockage, 200) || null, adresse_ip: str(b.ip, 45) || ip.replace(/^::ffff:/, '') || null,
    adresse_mac: str(m.mac, 120) || null,
  };
  const resultat = { poste: null, ecrans: [], nouveaux: 0 };

  // 1. le PC : par numéro de série, sinon par nom de poste
  let pc = serie ? db.prepare('SELECT * FROM equipements WHERE num_serie = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(serie) : null;
  if (!pc) pc = db.prepare(`SELECT * FROM equipements WHERE designation = ? COLLATE NOCASE AND categorie IN (${pcCats.map(() => '?').join(',')}) ORDER BY statut = 'En service' DESC, id DESC LIMIT 1`).get(poste, ...pcCats);
  if (pc) {
    db.prepare(`UPDATE equipements SET designation = ?, fabricant = COALESCE(NULLIF(fabricant,''), ?), modele = COALESCE(NULLIF(modele,''), ?),
      type_materiel = COALESCE(NULLIF(type_materiel,''), ?), num_serie = COALESCE(NULLIF(num_serie,''), ?),
      systeme = COALESCE(?, systeme), processeur = COALESCE(?, processeur), ram = COALESCE(?, ram), stockage = COALESCE(?, stockage),
      adresse_ip = COALESCE(?, adresse_ip), adresse_mac = COALESCE(?, adresse_mac), dernier_utilisateur = COALESCE(?, dernier_utilisateur),
      personne_id = COALESCE(personne_id, ?), site = COALESCE(site, ?), inventaire_maj = ? WHERE id = ?`).run(
      poste, str(m.fabricant, 100) || null, str(m.modele, 150) || null, cat.format, serie || null,
      champsPc.systeme, champsPc.processeur, champsPc.ram, champsPc.stockage, champsPc.adresse_ip, champsPc.adresse_mac, session,
      prof.personne ? prof.personne.id : null, siteDefaut, maintenant, pc.id);
    resultat.poste = { code: pc.code, statut: pc.statut, nouveau: false };
  } else {
    const e = saveEntite('equipements', {
      designation: poste, categorie, statut: 'À vérifier', site: siteDefaut, fabricant: str(m.fabricant, 100) || null, modele: str(m.modele, 150) || null,
      type_materiel: cat.format, num_serie: serie || null, ...champsPc, personne_id: prof.personne ? prof.personne.id : null,
      commentaires: serie ? null : "Numéro de série non fourni par le BIOS : à relever sur l'étiquette.",
    }, null);
    db.prepare("UPDATE equipements SET source = 'Application des postes', dernier_utilisateur = ?, inventaire_maj = ? WHERE id = ?").run(session, maintenant, e.id);
    pc = db.prepare('SELECT * FROM equipements WHERE id = ?').get(e.id);
    resultat.poste = { code: pc.code, statut: pc.statut, nouveau: true };
    resultat.nouveaux++;
    journal(null, 'Inventaire automatique', `Nouveau poste ${pc.code} – ${poste} (${[m.fabricant, m.modele].filter(Boolean).join(' ')}) à vérifier`);
  }

  // 2. les écrans : seulement ceux qui ont un vrai numéro de série (sinon doublons impossibles à éviter)
  const ecrans = Array.isArray(m.ecrans) ? m.ecrans.slice(0, 8) : [];
  const catEcran = L.categories_equipement.includes('Écran') ? 'Écran' : categorie;
  for (const x of ecrans) {
    if (!x || typeof x !== 'object') continue;
    const s = serieValide(x.serie);
    const nom = [str(x.fabricant, 60), str(x.modele, 100)].filter(Boolean).join(' ') || 'Écran';
    if (!s) { resultat.ecrans.push({ designation: nom, ignore: 'sans numéro de série' }); continue; }
    let ex = db.prepare('SELECT * FROM equipements WHERE num_serie = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(s);
    // écran importé de GLPI sans numéro de série : même modèle, branché sur ce PC ou vu sur la même session → on le complète
    if (!ex) {
      const cle = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const mod = cle(x.modele);
      if (mod.length >= 3) {
        const cands = db.prepare(`SELECT * FROM equipements WHERE categorie = ? AND (num_serie IS NULL OR num_serie = '') AND statut <> 'Hors service'
          AND (rattache_a = ? OR dernier_utilisateur LIKE ? OR dernier_utilisateur LIKE ? OR (? <> '' AND dernier_utilisateur LIKE ?)) ORDER BY rattache_a = ? DESC, id`)
          .all(catEcran, pc.id, '%@' + poste, '%@' + poste + '.%', utilisateur || '', (utilisateur || '') + '@%', pc.id);
        ex = cands.find(c => { const a = cle(c.modele || c.designation); return a.length >= 3 && (a.includes(mod) || mod.includes(a)); }) || null;
        if (ex && !utilisateur && ex.rattache_a !== pc.id) ex = null;
      }
      if (ex) db.prepare('UPDATE equipements SET num_serie = ? WHERE id = ?').run(s, ex.id);
    }
    if (ex) {
      db.prepare(`UPDATE equipements SET rattache_a = ?, fabricant = COALESCE(NULLIF(fabricant,''), ?), modele = COALESCE(NULLIF(modele,''), ?),
        dernier_utilisateur = COALESCE(?, dernier_utilisateur), site = COALESCE(site, ?), inventaire_maj = ? WHERE id = ?`).run(
        ex.id === pc.id ? null : pc.id, str(x.fabricant, 60) || null, str(x.modele, 100) || null, session, siteDefaut, maintenant, ex.id);
      resultat.ecrans.push({ code: ex.code, designation: ex.designation, nouveau: false });
    } else {
      const e = saveEntite('equipements', {
        designation: nom, categorie: catEcran, statut: 'À vérifier', site: siteDefaut, fabricant: str(x.fabricant, 60) || null,
        modele: str(x.modele, 100) || null, num_serie: s, rattache_a: pc.id, personne_id: prof.personne ? prof.personne.id : null,
      }, null);
      db.prepare("UPDATE equipements SET source = 'Application des postes', dernier_utilisateur = ?, inventaire_maj = ? WHERE id = ?").run(session, maintenant, e.id);
      resultat.ecrans.push({ code: e.code, designation: nom, nouveau: true });
      resultat.nouveaux++;
    }
  }
  db.prepare('UPDATE agents SET inventaire_le = ? WHERE poste = ?').run(maintenant, poste);
  return resultat;
}

// =================================================================== Routes API
async function api(req, res, url) {
  const method = req.method;
  const p = url.pathname;
  const q = Object.fromEntries(url.searchParams);
  const ip = req.socket.remoteAddress || '';
  let m;

  // Protection CSRF : toute écriture doit porter l'en-tête X-ParcDesk (impossible à envoyer depuis un autre site)
  if (method !== 'GET' && req.headers['x-parcdesk'] !== '1') throw new HttpError(403, 'Requête refusée');

  // ---------- Routes publiques
  if (p === '/api/etat' && method === 'GET') {
    const user = currentUser(req);
    const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const preconfig = n === 0 && !!param('organisation') && getListes().sites.length > 0;
    return send(res, 200, { installation: n === 0, preconfiguree: preconfig, sites: preconfig ? getListes().sites : undefined,
      user: user && { id: user.id, nom: user.nom, username: user.username, role: user.role }, version: VERSION, organisation: param('organisation') });
  }
  if (p === '/api/installation' && method === 'POST') {
    const body = await readJson(req);
    if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) throw new HttpError(403, 'Installation déjà effectuée');
    // tant qu'aucun compte n'existe, n'importe quel poste pourrait créer l'administrateur : on l'impose depuis le serveur
    if (!estLocal(ip)) throw new HttpError(403, "Pour des raisons de sécurité, l'installation se fait depuis le serveur lui-même (http://localhost:" + PORT + ')');
    const username = str(body.username, 50), nom = str(body.nom, 100), pw = String(body.password || '');
    // une base livrée préconfigurée (entreprise et sites déjà renseignés) ne demande que le compte administrateur
    const dejaConfiguree = !!param('organisation') && getListes().sites.length > 0;
    const organisation = dejaConfiguree ? param('organisation') : str(body.organisation, 100);
    const sites = dejaConfiguree ? getListes().sites : [...new Set((Array.isArray(body.sites) ? body.sites : String(body.sites || '').split(/[\n,;]/)).map(v => str(v, 100)).filter(Boolean))];
    if (!organisation) throw new HttpError(400, "Le nom de l'entreprise est obligatoire");
    if (!sites.length) throw new HttpError(400, 'Indiquez au moins un site');
    if (!username || !nom) throw new HttpError(400, 'Identifiant et nom obligatoires');
    if (pw.length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum');
    const r = tx(() => {
      if (!dejaConfiguree) {
        db.prepare("INSERT INTO parametres (cle, valeur) VALUES ('organisation', ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur").run(organisation);
        db.prepare("DELETE FROM listes WHERE type = 'sites'").run();
        const ins = db.prepare("INSERT INTO listes (type, valeur, ordre) VALUES ('sites', ?, ?)");
        sites.forEach((v, i) => ins.run(v, i));
      }
      return db.prepare("INSERT INTO users (username, nom, pass_hash, role) VALUES (?, ?, ?, 'admin')").run(username, nom, hashPassword(pw));
    });
    journal({ nom }, 'Installation', `${organisation} – sites : ${sites.join(', ')}`);
    journal({ nom }, 'Installation', `Compte administrateur ${username} créé`);
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(createSession(r.lastInsertRowid), SESSION_HOURS * 3600) });
  }
  if (p === '/api/connexion' && method === 'POST') {
    const body = await readJson(req);
    const k = 'login:' + ip;
    const a = limites.get(k);
    if (a && Date.now() - a.debut > 5 * 60 * 1000) limites.delete(k);
    else if (a && a.n >= 5) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
    const u = verifierConnexion(body.username, body.password);
    if (!u) {
      const b = limites.get(k) || { n: 0, debut: Date.now() };
      b.n++; limites.set(k, b);
      throw new HttpError(401, 'Identifiant ou mot de passe incorrect');
    }
    limites.delete(k);
    if (u.role === 'superviseur') throw new HttpError(403, "L'accès web est réservé au service informatique. Utilisez l'application ParcDesk Assistance de votre poste.");
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(createSession(u.id), SESSION_HOURS * 3600) });
  }
  if (p === '/api/deconnexion' && method === 'POST') {
    const user = currentUser(req);
    if (user) db.prepare('DELETE FROM sessions WHERE token = ?').run(user.token);
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
  }
  if (p === '/api/public/info' && method === 'GET') {
    const L = getListes();
    return send(res, 200, { actif: param('portail_actif') === '1', organisation: param('organisation'), sites: L.sites, categories: L.categories_ticket });
  }
  if (p === '/api/public/demande' && method === 'POST') {
    if (param('portail_actif') !== '1') throw new HttpError(403, 'Le portail de demande est désactivé');
    limiter('portail:' + ip, 10, 60 * 60 * 1000, 'Trop de demandes envoyées depuis ce poste. Contactez directement le service informatique.');
    const b = await readJson(req);
    const nom = str(b.nom, 100), titre = str(b.titre, 200), desc = str(b.description, 4000);
    if (!nom || !titre) throw new HttpError(400, 'Votre nom et l’objet de la demande sont obligatoires');
    const details = [desc, b.poste ? `Poste / place : ${str(b.poste, 100)}` : null, b.telephone ? `Téléphone : ${str(b.telephone, 40)}` : null, b.service ? `Service : ${str(b.service, 100)}` : null].filter(Boolean).join('\n');
    const L = getListes();
    const t = saveEntite('tickets', {
      titre, description: details, demandeur_nom: nom, site: L.sites.includes(b.site) ? b.site : null,
      categorie: L.categories_ticket.includes(b.categorie) ? b.categorie : null, priorite: 'Normale', statut: 'Nouveau',
    }, null);
    db.prepare("UPDATE tickets SET source='Portail' WHERE id=?").run(t.id);
    db.prepare("UPDATE ticket_suivis SET texte='Ticket créé depuis le portail de demande' WHERE ticket_id=?").run(t.id);
    journal(null, 'Ticket du portail', `${t.numero} – ${titre} (${nom})`);
    return send(res, 201, { numero: t.numero });
  }


  // ---------- Application des postes (authentifiée par la clé d'application)
  if (p.startsWith('/api/agent/') && method === 'POST') {
    agentAuth(req);
    const b = await readJson(req);
    const poste = str(b.poste, 64), utilisateur = str(b.utilisateur, 100), domaine = str(b.domaine, 64);
    if (!poste) throw new HttpError(400, 'Poste inconnu');
    if (p === '/api/agent/poll') {
      if (!db.prepare('SELECT 1 FROM agents WHERE poste = ?').get(poste) && db.prepare('SELECT COUNT(*) n FROM agents').get().n >= 5000) throw new HttpError(429, 'Nombre maximal de postes atteint');
      const groupes = Array.isArray(b.groupes) ? b.groupes.slice(0, 300).map(g => str(g, 120)).filter(Boolean) : [];
      db.prepare(`INSERT INTO agents (poste, utilisateur, domaine, groupes, ip, version, vu_le, vu_ms) VALUES (?,?,?,?,?,?,datetime('now','localtime'),?)
        ON CONFLICT(poste) DO UPDATE SET utilisateur=excluded.utilisateur, domaine=excluded.domaine, groupes=excluded.groupes, ip=excluded.ip, version=excluded.version, vu_le=excluded.vu_le, vu_ms=excluded.vu_ms`)
        .run(poste, utilisateur, domaine, JSON.stringify(groupes), str(b.ip, 45) || ip.replace(/^::ffff:/, ''), str(b.version, 20), Date.now());
      const prof = profilPoste(utilisateur, groupes);
      const lus = new Set(db.prepare('SELECT diffusion_id FROM diffusion_lectures WHERE utilisateur = ?').all(utilisateur || '').map(r => r.diffusion_id));
      const messages = utilisateur ? diffusionsActives().filter(d => !lus.has(d.id) && cibleOk(d, prof))
        .map(d => ({ id: d.id, titre: d.titre, message: d.message, niveau: d.niveau, auteur: d.auteur, date: d.created_at })) : [];
      return send(res, 200, { messages, intervalle: Number(param('agent_intervalle')) || 15, categories: getListes().categories_ticket, organisation: param('organisation'),
        espace_superviseur: espaceSuperviseurVisible(prof), inventaire: inventaireDemande(poste) });
    }
    if (p === '/api/agent/lu') {
      const id = Number(b.diffusion_id);
      if (!utilisateur || !Number.isInteger(id) || !db.prepare('SELECT 1 FROM diffusions WHERE id=?').get(id)) throw new HttpError(400, 'Message inconnu');
      db.prepare('INSERT OR IGNORE INTO diffusion_lectures (diffusion_id, utilisateur, poste) VALUES (?,?,?)').run(id, utilisateur, poste);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/agent/ticket') {
      limiter('agent-ticket:' + poste, 15, 60 * 60 * 1000, 'Trop de demandes envoyées depuis ce poste. Appelez le service informatique.');
      const titre = str(b.titre, 200);
      if (!titre) throw new HttpError(400, "Indiquez l'objet de la demande");
      const prof = profilPoste(utilisateur, []);
      const eq = db.prepare(`SELECT id, site FROM equipements WHERE designation = ? COLLATE NOCASE ORDER BY statut = 'En service' DESC, id DESC LIMIT 1`).get(poste);
      const L = getListes();
      const desc = [str(b.description, 4000), '', `Poste : ${poste}`, `Session : ${domaine ? domaine + '\\' : ''}${utilisateur || '?'}`,
        `Adresse IP : ${str(b.ip, 45) || ip.replace(/^::ffff:/, '')}`, b.telephone ? `Téléphone : ${str(b.telephone, 40)}` : null].filter(x => x !== null).join('\n').trim();
      const t = saveEntite('tickets', {
        titre, description: desc, categorie: L.categories_ticket.includes(b.categorie) ? b.categorie : null, priorite: 'Normale', statut: 'Nouveau',
        demandeur_id: prof.personne ? prof.personne.id : null, demandeur_nom: prof.personne ? null : (utilisateur || null),
        equipement_id: eq ? eq.id : null, site: (eq && eq.site) || (prof.personne && prof.personne.site) || null,
      }, null);
      db.prepare("UPDATE tickets SET source='Application poste', updated_by=? WHERE id=?").run(`${utilisateur || '?'}@${poste}`, t.id);
      db.prepare("UPDATE ticket_suivis SET texte=? WHERE ticket_id=? AND systeme=1").run(`Ticket créé depuis l'application ParcDesk Assistance (${poste})`, t.id);
      journal(null, 'Ticket application poste', `${t.numero} – ${titre} (${utilisateur || '?'}@${poste})`);
      return send(res, 201, { numero: t.numero });
    }
    if (p === '/api/agent/mes-tickets') {
      const prof = profilPoste(utilisateur, []);
      const rows = db.prepare(`SELECT t.numero, t.titre, t.statut, t.created_at, t.solution, (SELECT nom FROM users u WHERE u.id = t.technicien_id) AS technicien
        FROM tickets t WHERE (t.demandeur_id IS NOT NULL AND t.demandeur_id = ?) OR (t.demandeur_nom IS NOT NULL AND t.demandeur_nom = ? COLLATE NOCASE)
        ORDER BY t.id DESC LIMIT 15`).all(prof.personne ? prof.personne.id : -1, utilisateur || '');
      return send(res, 200, { tickets: rows });
    }
    // ----- Inventaire matériel remonté par l'application (PC + écrans). Les nouveaux équipements sont « À vérifier ».
    if (p === '/api/agent/inventaire') {
      if (param('agent_inventaire') === '0') throw new HttpError(403, "L'inventaire automatique est désactivé");
      limiter('agent-inv:' + poste, 6, 60 * 60 * 1000, "Trop d'envois d'inventaire depuis ce poste");
      const r = tx(() => enregistrerInventaire(b, { poste, utilisateur, domaine, ip }));
      return send(res, 200, r);
    }
    // ----- Espace superviseur / responsable (compte de la plateforme, rôle superviseur, technicien ou admin)
    if (p === '/api/agent/connexion') {
      const k = 'login:' + ip;
      const a = limites.get(k);
      if (a && Date.now() - a.debut > 5 * 60 * 1000) limites.delete(k);
      else if (a && a.n >= 5) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
      const u = verifierConnexion(b.identifiant, b.mot_de_passe);
      if (!u) {
        const c = limites.get(k) || { n: 0, debut: Date.now() }; c.n++; limites.set(k, c);
        throw new HttpError(401, 'Identifiant ou mot de passe incorrect');
      }
      limites.delete(k);
      if (!['superviseur', 'editeur', 'admin'].includes(u.role)) throw new HttpError(403, "Ce compte n'a pas accès à l'espace superviseur");
      journal({ nom: u.nom }, 'Connexion espace superviseur', `${u.username} depuis ${poste} (${utilisateur || '?'})`);
      return send(res, 200, { jeton: createSession(u.id, 'agent'), nom: u.nom, role: u.role });
    }
    if (p.startsWith('/api/agent/sup/')) {
      const su = agentUser(req);
      if (p === '/api/agent/sup/deconnexion') { db.prepare('DELETE FROM sessions WHERE token = ?').run(su.token); return send(res, 200, { ok: true }); }
      if (p === '/api/agent/sup/cibles') return send(res, 200, ciblesDiffusion());
      if (p === '/api/agent/sup/diffuser') {
        limiter('sup-diff:' + su.id, 30, 60 * 60 * 1000, 'Trop de messages envoyés en une heure');
        const id = creerDiffusion(b, su, `application ParcDesk Assistance, poste ${poste}`);
        return send(res, 201, { id });
      }
      if (p === '/api/agent/sup/diffusions') {
        const rows = db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM diffusion_lectures l WHERE l.diffusion_id = d.id) AS lus FROM diffusions d
          WHERE d.auteur_id = ? ORDER BY d.id DESC LIMIT 50`).all(su.id);
        const now = new Date().toLocaleString('sv-SE');
        return send(res, 200, { diffusions: rows.map(d => {
          const etat = d.annulee ? 'Arrêté' : d.expire_le > now ? 'En cours' : 'Terminé';
          const att = etat === 'En cours' ? detailDiffusion(d.id).en_attente.length : 0;
          return { id: d.id, date: d.created_at, titre: d.titre, niveau: d.niveau, cible: libCible(d), etat, lus: d.lus, en_attente: att, expire_le: d.expire_le };
        }) });
      }
      if (p === '/api/agent/sup/arreter') {
        const d = db.prepare('SELECT * FROM diffusions WHERE id = ?').get(Number(b.id));
        if (!d) throw new HttpError(404, 'Message introuvable');
        if (d.auteur_id !== su.id && su.role === 'superviseur') throw new HttpError(403, 'Vous ne pouvez arrêter que vos propres messages');
        db.prepare('UPDATE diffusions SET annulee = 1 WHERE id = ?').run(d.id);
        journal(su, 'Diffusion arrêtée', d.titre);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/agent/sup/tickets') {
        const where = b.filtre === 'tous' ? "t.created_at >= date('now','localtime','-30 days') OR t.statut NOT IN ('Résolu','Clos')" : "t.statut NOT IN ('Résolu','Clos')";
        const rows = db.prepare(`SELECT t.id, t.numero, t.titre, t.statut, t.priorite, t.created_at, t.site,
            COALESCE((SELECT nom FROM personnes pe WHERE pe.id = t.demandeur_id), t.demandeur_nom) AS demandeur,
            (SELECT designation FROM equipements e WHERE e.id = t.equipement_id) AS poste,
            (SELECT nom FROM users u WHERE u.id = t.technicien_id) AS technicien
          FROM tickets t WHERE ${where} ORDER BY CASE WHEN t.statut IN ('Résolu','Clos') THEN 1 ELSE 0 END,
            CASE t.priorite WHEN 'Critique' THEN 0 WHEN 'Haute' THEN 1 WHEN 'Normale' THEN 2 ELSE 3 END, t.id DESC LIMIT 300`).all();
        return send(res, 200, { tickets: rows });
      }
      if (p === '/api/agent/sup/ticket') {
        const t = getEntite('tickets', Number(b.id));
        if (!t) throw new HttpError(404, 'Ticket introuvable');
        const suivis = db.prepare('SELECT date, auteur, texte, systeme FROM ticket_suivis WHERE ticket_id = ? ORDER BY id').all(t.id);
        return send(res, 200, { numero: t.numero, titre: t.titre, statut: t.statut, priorite: t.priorite, categorie: t.categorie, site: t.site,
          demandeur: t.demandeur_id__label || t.demandeur_nom, poste: t.equipement_id__label, technicien: t.technicien_id__label,
          created_at: t.created_at, resolu_le: t.resolu_le, description: t.description, solution: t.solution, suivis });
      }
      if (p === '/api/agent/sup/commenter') {
        const t = db.prepare('SELECT id FROM tickets WHERE id = ?').get(Number(b.id));
        const texte = str(b.texte, 3000);
        if (!t || !texte) throw new HttpError(400, 'Commentaire vide');
        db.prepare('INSERT INTO ticket_suivis (ticket_id, auteur, texte) VALUES (?,?,?)').run(t.id, `${su.nom} (superviseur)`, texte);
        db.prepare("UPDATE tickets SET updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?").run(su.nom, t.id);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/agent/sup/nouveau-ticket') {
        const titre = str(b.titre, 200);
        if (!titre) throw new HttpError(400, "Indiquez l'objet de la demande");
        const L = getListes();
        const posteVise = str(b.poste_concerne, 64) || null;
        const eq = posteVise ? db.prepare(`SELECT id, site FROM equipements WHERE designation = ? COLLATE NOCASE ORDER BY statut = 'En service' DESC, id DESC LIMIT 1`).get(posteVise) : null;
        const pour = str(b.pour, 100);
        const pers = pour ? db.prepare("SELECT id, site FROM personnes WHERE identifiant = ? COLLATE NOCASE OR nom = ? COLLATE NOCASE ORDER BY statut = 'Actif' DESC LIMIT 1").get(pour, pour) : null;
        const desc = [str(b.description, 4000), '', `Signalé par : ${su.nom} (superviseur) depuis le poste ${poste}`, posteVise ? `Poste concerné : ${posteVise}` : null,
          b.telephone ? `Téléphone : ${str(b.telephone, 40)}` : null].filter(x => x !== null).join('\n').trim();
        const t = saveEntite('tickets', {
          titre, description: desc, categorie: L.categories_ticket.includes(b.categorie) ? b.categorie : null,
          priorite: LISTES_FIXES.priorites.includes(b.priorite) ? b.priorite : 'Normale', statut: 'Nouveau',
          demandeur_id: pers ? pers.id : null, demandeur_nom: pers ? null : (pour || su.nom),
          equipement_id: eq ? eq.id : null, site: (eq && eq.site) || (pers && pers.site) || null,
        }, null);
        db.prepare("UPDATE tickets SET source='Application poste', updated_by = ? WHERE id=?").run(su.nom, t.id);
        db.prepare("UPDATE ticket_suivis SET texte=? WHERE ticket_id=? AND systeme=1").run(`Ticket créé par ${su.nom} (superviseur) depuis l'application ParcDesk Assistance`, t.id);
        journal(su, 'Ticket superviseur', `${t.numero} – ${titre}`);
        return send(res, 201, { numero: t.numero });
      }
      throw new HttpError(404, 'Route inconnue');
    }
    throw new HttpError(404, 'Route inconnue');
  }

  // ---------- À partir d'ici, connexion obligatoire
  const user = currentUser(req);
  need(user, 'lecteur');

  if (p === '/api/mot-de-passe' && method === 'POST') {
    const body = await readJson(req);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!verifyPassword(String(body.actuel || ''), u.pass_hash)) throw new HttpError(400, 'Mot de passe actuel incorrect');
    const pw = String(body.nouveau || '');
    if (pw.length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(pw), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(user.id, user.token);
    journal(user, 'Mot de passe', 'Changement de son mot de passe');
    return send(res, 200, { ok: true });
  }

  if (p === '/api/schema' && method === 'GET') {
    const ents = {};
    for (const [k, e] of Object.entries(ENTITES)) ents[k] = { label: e.label, singulier: e.singulier, genre: e.genre || 'm', interne: !!e.interne, fields: e.fields.filter(f => f.type !== 'hidden'), related: e.related || [] };
    return send(res, 200, {
      entites: ents, listes: getListes(), listesModifiables: Object.fromEntries(Object.entries(LISTES_MODIFIABLES).map(([k, v]) => [k, v.label])),
      mouvements: Object.fromEntries(Object.entries(MOUVEMENTS).map(([k, v]) => [k, v.label])),
      parametres: { portail_actif: param('portail_actif'), organisation: param('organisation'), titre_planning: param('titre_planning') },
      techniciens: db.prepare("SELECT id, nom FROM users WHERE actif = 1 AND role IN ('admin','editeur') ORDER BY nom").all(),
    });
  }
  if (p === '/api/listes' && method === 'PUT') {
    need(user, 'admin');
    const body = await readJson(req);
    const type = String(body.type || '');
    if (!LISTES_MODIFIABLES[type]) throw new HttpError(400, 'Liste inconnue');
    const vals = [...new Set((Array.isArray(body.valeurs) ? body.valeurs : []).map(v => str(v, 100)).filter(Boolean))];
    if (!vals.length) throw new HttpError(400, 'La liste ne peut pas être vide');
    tx(() => {
      db.prepare('DELETE FROM listes WHERE type = ?').run(type);
      const ins = db.prepare('INSERT INTO listes (type, valeur, ordre) VALUES (?, ?, ?)');
      vals.forEach((v, i) => ins.run(type, v, i));
    });
    journal(user, 'Paramètres', `Liste ${LISTES_MODIFIABLES[type].label} : ${vals.join(', ')}`);
    return send(res, 200, getListes());
  }
  if (p === '/api/parametres' && method === 'PUT') {
    need(user, 'admin');
    const body = await readJson(req);
    const set = db.prepare('INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur');
    if ('portail_actif' in body) set.run('portail_actif', body.portail_actif ? '1' : '0');
    if ('organisation' in body && str(body.organisation)) set.run('organisation', str(body.organisation, 100));
    if ('titre_planning' in body && str(body.titre_planning)) set.run('titre_planning', str(body.titre_planning, 150));
    journal(user, 'Paramètres', JSON.stringify(body).slice(0, 300));
    return send(res, 200, { ok: true });
  }

  if (p === '/api/tableau-de-bord' && method === 'GET') return send(res, 200, tableauDeBord());

  // ---------- Équipements remontés par l'application des postes, en attente de validation
  if (p === '/api/inventaire/a-valider' && method === 'GET') {
    const rows = db.prepare(`SELECT e.id, e.code, e.designation, e.categorie, e.fabricant, e.modele, e.type_materiel, e.num_serie, e.systeme, e.processeur, e.ram,
        e.stockage, e.adresse_ip, e.site, e.dernier_utilisateur, e.inventaire_maj, e.created_at, e.rattache_a,
        (SELECT r.code || ' – ' || r.designation FROM equipements r WHERE r.id = e.rattache_a) AS rattache_libelle,
        (SELECT nom FROM personnes p WHERE p.id = e.personne_id) AS personne
      FROM equipements e WHERE e.statut = 'À vérifier' AND e.source = 'Application des postes'
      ORDER BY COALESCE(e.rattache_a, e.id), e.rattache_a IS NOT NULL, e.id`).all();
    const postes = db.prepare('SELECT COUNT(*) total, COUNT(inventaire_le) inventories FROM agents').get();
    return send(res, 200, { equipements: rows, postes, actif: param('agent_inventaire') !== '0' });
  }
  if (p === '/api/inventaire/valider' && method === 'POST') {
    need(user, 'editeur');
    const b = await readJson(req);
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Number.isInteger).slice(0, 1000) : [];
    if (!ids.length) throw new HttpError(400, 'Aucun équipement sélectionné');
    const statut = getListes().statuts.includes(b.statut) ? b.statut : 'En service';
    const n = tx(() => {
      let c = 0;
      const up = db.prepare("UPDATE equipements SET statut = ?, updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ? AND statut = 'À vérifier'");
      for (const id of ids) c += up.run(statut, user.nom, id).changes;
      return c;
    });
    journal(user, 'Inventaire automatique', `${n} équipement(s) validé(s) : ${statut}`);
    return send(res, 200, { valides: n });
  }

  if (p === '/api/recherche' && method === 'GET') {
    const s = str(q.q, 100);
    if (!s || s.length < 2) return send(res, 200, []);
    const out = [];
    for (const n of ['equipements', 'personnes', 'tickets', 'notes', 'fournisseurs', 'projets', 'documents', 'contrats', 'logiciels']) {
      const rows = listEntite(n, { q: s }, { limit: 6 });
      if (rows.length) out.push({ entite: n, label: ENTITES[n].label, lignes: rows.map(r => ({ id: r.id, libelle: db.prepare(`SELECT ${labelSql(n, 't')} l FROM ${ENTITES[n].table} t WHERE id=?`).get(r.id).l, sous: n === 'equipements' ? [r.categorie, r.site, r.personne_id__label, r.num_serie].filter(Boolean).join(' · ') : n === 'personnes' ? [r.fonction, r.service, r.site].filter(Boolean).join(' · ') : n === 'tickets' ? [r.statut, r.demandeur_id__label || r.demandeur_nom].filter(Boolean).join(' · ') : '' })) });
    }
    return send(res, 200, out);
  }

  // ---------- Entités génériques
  if ((m = p.match(/^\/api\/options\/([a-z_]+)$/)) && method === 'GET') {
    if (m[1] === 'users') return send(res, 200, db.prepare("SELECT id, nom AS label FROM users WHERE actif = 1 AND role IN ('admin','editeur') ORDER BY nom").all());
    const ent = ENTITES[m[1]];
    if (!ent) throw new HttpError(404, 'Module inconnu');
    const extra = m[1] === 'equipements' ? ", t.categorie AS info, t.site AS site" : m[1] === 'personnes' ? ", t.service AS info, t.site AS site" : '';
    return send(res, 200, db.prepare(`SELECT t.id, ${labelSql(m[1], 't')} AS label${extra} FROM ${ent.table} t ORDER BY 2 COLLATE NOCASE`).all());
  }
  if ((m = p.match(/^\/api\/e\/([a-z_]+)(?:\/(\d+))?$/))) {
    const name = m[1], id = m[2] ? Number(m[2]) : null;
    const ent = ENTITES[name];
    if (!ent) throw new HttpError(404, 'Module inconnu');
    if (method === 'GET' && !id) return send(res, 200, listEntite(name, q));
    if (method === 'GET') {
      const row = getEntite(name, id);
      if (!row) throw new HttpError(404, 'Élément introuvable');
      return send(res, 200, { ...row, __related: relatedOf(name, id) });
    }
    if (method === 'POST' && !id) { need(user, 'editeur'); return send(res, 201, saveEntite(name, await readJson(req), user)); }
    if (method === 'PUT' && id) { need(user, 'editeur'); return send(res, 200, saveEntite(name, await readJson(req), user, id)); }
    if (method === 'DELETE' && id) {
      need(user, name === 'taches' ? 'editeur' : 'admin');
      const old = db.prepare(`SELECT * FROM ${ent.table} WHERE id = ?`).get(id);
      if (!old) throw new HttpError(404, 'Élément introuvable');
      const lib = db.prepare(`SELECT ${labelSql(name, 't')} l FROM ${ent.table} t WHERE id=?`).get(id).l;
      tx(() => {
        if (HOOKS[name] && HOOKS[name].supprimer) HOOKS[name].supprimer(id, old);
        db.prepare(`DELETE FROM ${ent.table} WHERE id = ?`).run(id);
      });
      if (!ent.interne) journal(user, `Suppression ${ent.singulier}`, lib);
      return send(res, 200, { ok: true });
    }
  }


  // ---------- Diffusion (interface)
  if (p === '/api/diffusions' && method === 'GET') {
    const rows = db.prepare(`SELECT d.*, (SELECT COUNT(*) FROM diffusion_lectures l WHERE l.diffusion_id = d.id) AS lus FROM diffusions d ORDER BY d.id DESC LIMIT 300`).all();
    const now = new Date().toLocaleString('sv-SE');
    return send(res, 200, rows.map(d => ({ ...d, cible: libCible(d), etat: d.annulee ? 'Annulé' : d.expire_le > now ? 'En cours' : 'Terminé' })));
  }
  if (p === '/api/diffusions/cibles' && method === 'GET') return send(res, 200, ciblesDiffusion());
  if (p === '/api/diffusions' && method === 'POST') {
    need(user, 'editeur');
    return send(res, 201, detailDiffusion(creerDiffusion(await readJson(req), user, 'plateforme web')));
  }
  if ((m = p.match(/^\/api\/diffusions\/(\d+)$/)) && method === 'GET') return send(res, 200, detailDiffusion(Number(m[1])));
  if ((m = p.match(/^\/api\/diffusions\/(\d+)\/annuler$/)) && method === 'POST') {
    need(user, 'editeur');
    const d = detailDiffusion(Number(m[1]));
    db.prepare('UPDATE diffusions SET annulee = 1 WHERE id = ?').run(d.id);
    journal(user, 'Diffusion annulée', d.titre);
    return send(res, 200, detailDiffusion(d.id));
  }
  if (p === '/api/agents' && method === 'GET') {
    return send(res, 200, agentsAvecProfil().map(({ _prof, ...a }) => ({
      ...a, personne: a.personne && a.personne.nom, activite: a.personne && a.personne.service, role: a.personne && a.personne.fonction,
      equipement: (db.prepare("SELECT id, code FROM equipements WHERE designation = ? COLLATE NOCASE ORDER BY statut = 'En service' DESC LIMIT 1").get(a.poste) || null),
    })));
  }
  if (p === '/api/agent/application' && method === 'GET') {
    need(user, 'admin');
    const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const host = str(q.serveur, 200) || `${proto}://${req.headers.host}`;
    if (!/^https?:\/\/[A-Za-z0-9.\-]+(:\d+)?$/.test(host)) throw new HttpError(400, 'Adresse du serveur invalide (ex. http://192.168.1.10:3100)');
    const crlf = t => Buffer.from(t.replace(/\r?\n/g, '\r\n'), 'utf8');
    const org = param('organisation') || '';
    const config = crlf(`# ParcDesk Assistance – configuration${org ? ' (' + org + ')' : ''}\n# Générée le ${today()}. Si la clé est régénérée sur la plateforme, redistribuez ce fichier.\nserveur=${host}\ncle=${param('agent_cle')}\n`);
    if (q.format === 'config') {
      journal(user, 'Application poste', `Configuration téléchargée (serveur ${host})`);
      return send(res, 200, config, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="ParcDesk-Assistance.config"' });
    }
    const lisezmoi = `ParcDesk Assistance – application des postes${org ? ' – ' + org : ''}
==========================================================

Contenu
  ParcDesk-Assistance.exe       l'application (Windows 10/11, rien d'autre à installer)
  ParcDesk-Assistance.config    adresse du serveur (${host}) et clé, à garder à côté de l'exe

Installer sur un poste
  Lancez ParcDesk-Assistance.exe : l'assistant reprend la configuration du dossier, testez la connexion
  puis cliquez sur « Installer ». L'application est copiée dans %LOCALAPPDATA%\\ParcDesk, démarre à chaque
  ouverture de session et un raccourci « Signaler un problème informatique » est créé sur le bureau.
  Sans le fichier .config, l'assistant demande l'adresse du serveur et la clé, ou un fichier à importer.

Déployer sur tous les postes (GPO)
  1. Copiez ParcDesk-Assistance.exe et ParcDesk-Assistance.config dans
     \\\\votre-domaine\\NETLOGON\\ParcDesk-Assistance\\
  2. GPO liée à l'OU des utilisateurs : Configuration utilisateur > Stratégies > Paramètres Windows >
     Scripts > Ouverture de session > Ajouter : \\\\votre-domaine\\NETLOGON\\ParcDesk-Assistance\\ParcDesk-Assistance.exe
  3. Lancé depuis le partage, l'exe démarre directement (pas d'assistant). Mise à jour : remplacez les fichiers.

Vérifier un poste
  Invite de commandes dans le dossier de l'exe :  ParcDesk-Assistance.exe --test
  Journal d'erreurs du poste : %LOCALAPPDATA%\\ParcDesk\\journal.log
  Si « connexion refusée ou bloquée » : lancez ouvrir-acces-reseau.bat sur le serveur ParcDesk.

Inventaire : le matériel du poste (PC et écrans) est envoyé une fois par jour à la plateforme ;
  contrôle manuel : ParcDesk-Assistance.exe --inventaire

Autres options : --installer (réinstaller), --desinstaller, --signaler (formulaire seul), --config <fichier>

Windows SmartScreen peut demander une confirmation au premier lancement d'un exe téléchargé :
clic droit sur le fichier > Propriétés > « Débloquer », avant de le copier dans NETLOGON.
`;
    const data = zip([
      ['ParcDesk-Assistance/ParcDesk-Assistance.exe', fs.readFileSync(path.join(__dirname, 'agent', 'ParcDesk-Assistance.exe'))],
      ['ParcDesk-Assistance/ParcDesk-Assistance.config', config],
      ['ParcDesk-Assistance/LISEZMOI.txt', Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), crlf(lisezmoi)])],
    ]);
    journal(user, 'Application poste', `Application téléchargée (serveur ${host})`);
    return send(res, 200, data, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="ParcDesk-Assistance.zip"' });
  }
  if (p === '/api/agent/config' && method === 'GET') {
    need(user, 'admin');
    return send(res, 200, { cle: param('agent_cle'), intervalle: Number(param('agent_intervalle')) || 15, fonctions_sup: param('agent_fonctions_sup') || '', groupes_sup: param('agent_groupes_sup') || '', inventaire: param('agent_inventaire') !== '0',
      adresses: adressesServeur().map(a => `http://${a}:${PORT}`) });
  }
  if (p === '/api/agent/config' && method === 'PUT') {
    need(user, 'admin');
    const b = await readJson(req);
    const set = db.prepare('INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur');
    if (b.regenerer) set.run('agent_cle', crypto.randomBytes(18).toString('base64url'));
    if (b.intervalle !== undefined) set.run('agent_intervalle', String(Math.min(Math.max(parseInt(b.intervalle, 10) || 15, 5), 300)));
    if (b.fonctions_sup !== undefined) set.run('agent_fonctions_sup', String(str(b.fonctions_sup, 500) || ''));
    if (b.groupes_sup !== undefined) set.run('agent_groupes_sup', String(str(b.groupes_sup, 500) || ''));
    if (b.inventaire !== undefined) set.run('agent_inventaire', b.inventaire ? '1' : '0');
    journal(user, 'Application poste', b.regenerer ? 'Nouvelle clé générée' : 'Réglages modifiés');
    return send(res, 200, { cle: param('agent_cle'), intervalle: Number(param('agent_intervalle')), fonctions_sup: param('agent_fonctions_sup') || '', groupes_sup: param('agent_groupes_sup') || '', inventaire: param('agent_inventaire') !== '0' });
  }

  // ---------- Tickets : suivis
  if ((m = p.match(/^\/api\/tickets\/(\d+)\/suivi$/)) && method === 'POST') {
    need(user, 'editeur');
    const id = Number(m[1]);
    if (!db.prepare('SELECT 1 FROM tickets WHERE id=?').get(id)) throw new HttpError(404, 'Ticket introuvable');
    const b = await readJson(req);
    const texte = str(b.texte, 5000);
    if (!texte) throw new HttpError(400, 'Le commentaire est vide');
    db.prepare('INSERT INTO ticket_suivis (ticket_id, auteur, texte) VALUES (?,?,?)').run(id, user.nom, texte);
    db.prepare("UPDATE tickets SET updated_at = datetime('now','localtime'), updated_by = ? WHERE id = ?").run(user.nom, id);
    return send(res, 201, db.prepare('SELECT * FROM ticket_suivis WHERE ticket_id = ? ORDER BY id').all(id));
  }

  // ---------- Documents : fichier
  if ((m = p.match(/^\/api\/documents\/(\d+)\/fichier$/))) {
    const id = Number(m[1]);
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
    if (!doc) throw new HttpError(404, 'Document introuvable');
    if (method === 'GET') {
      if (!doc.fichier_chemin) throw new HttpError(404, 'Aucun fichier joint');
      const full = path.join(DOCS_DIR, doc.fichier_chemin);
      if (!full.startsWith(DOCS_DIR + path.sep) || !fs.existsSync(full)) throw new HttpError(404, 'Fichier introuvable sur le serveur');
      const nom = doc.fichier_nom || 'document';
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', ...ENTETES_SECURITE, 'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${nom.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`,
        'Content-Length': fs.statSync(full).size,
      });
      return fs.createReadStream(full).pipe(res);
    }
    if (method === 'PUT') {
      need(user, 'editeur');
      let nom;
      try { nom = str(decodeURIComponent(req.headers['x-filename'] || ''), 200) || 'document'; } catch { throw new HttpError(400, 'Nom de fichier invalide'); }
      nom = nom.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
      const buf = await readRaw(req, MAX_UPLOAD);
      if (!buf.length) throw new HttpError(400, 'Fichier vide');
      const ext = (path.extname(nom).toLowerCase().match(/^\.[a-z0-9]{1,8}$/) || [''])[0];
      const fichier = `${id}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      fs.writeFileSync(path.join(DOCS_DIR, fichier), buf);
      if (doc.fichier_chemin) fs.rm(path.join(DOCS_DIR, doc.fichier_chemin), { force: true }, () => {});
      db.prepare("UPDATE documents SET fichier_nom=?, fichier_taille=?, fichier_type=?, fichier_chemin=?, updated_at=datetime('now','localtime'), updated_by=? WHERE id=?")
        .run(nom, String(buf.length), str(req.headers['content-type'], 100), fichier, user.nom, id);
      journal(user, 'Document', `Fichier « ${nom} » joint à « ${doc.titre} »`);
      return send(res, 200, getEntite('documents', id));
    }
  }

  // ---------- Stock (quantités)
  if (p === '/api/articles' && method === 'GET') return send(res, 200, listArticles(q));
  if (p === '/api/articles' && method === 'POST') {
    need(user, 'editeur');
    const a = cleanArticle(await readJson(req));
    try {
      const id = tx(() => {
        const r = db.prepare(`INSERT INTO articles (designation, categorie, site, emplacement, unite, qte_service, qte_stock, qte_hs, seuil_alerte, commentaires) VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(a.designation, a.categorie, a.site, a.emplacement, a.unite, a.qte_service, a.qte_stock, a.qte_hs, a.seuil_alerte, a.commentaires);
        db.prepare('INSERT INTO mouvements (article_id, article, site, type, quantite, motif, utilisateur) VALUES (?,?,?,?,?,?,?)')
          .run(r.lastInsertRowid, a.designation, a.site, 'inventaire', a.qte_service + a.qte_stock + a.qte_hs, `Inventaire initial : ${a.qte_service} en service, ${a.qte_stock} en stock, ${a.qte_hs} HS`, user.nom);
        return r.lastInsertRowid;
      });
      journal(user, 'Ajout article', `${a.designation} (${a.site || ''})`);
      return send(res, 201, db.prepare('SELECT * FROM articles WHERE id = ?').get(id));
    } catch (err) {
      if (/UNIQUE/.test(err.message)) throw new HttpError(409, `« ${a.designation} » existe déjà pour ce site`);
      throw err;
    }
  }
  if ((m = p.match(/^\/api\/articles\/(\d+)$/))) {
    const id = Number(m[1]);
    const old = db.prepare('SELECT * FROM articles WHERE id = ?').get(id);
    if (!old) throw new HttpError(404, 'Article introuvable');
    if (method === 'GET') return send(res, 200, old);
    if (method === 'PUT') {
      need(user, 'editeur');
      const body = await readJson(req);
      const a = cleanArticle(body);
      try {
        tx(() => {
          db.prepare(`UPDATE articles SET designation=?, categorie=?, site=?, emplacement=?, unite=?, qte_service=?, qte_stock=?, qte_hs=?, seuil_alerte=?, commentaires=?, updated_at=datetime('now','localtime') WHERE id=?`)
            .run(a.designation, a.categorie, a.site, a.emplacement, a.unite, a.qte_service, a.qte_stock, a.qte_hs, a.seuil_alerte, a.commentaires, id);
          if (a.qte_service !== old.qte_service || a.qte_stock !== old.qte_stock || a.qte_hs !== old.qte_hs) {
            db.prepare('INSERT INTO mouvements (article_id, article, site, type, quantite, motif, utilisateur) VALUES (?,?,?,?,?,?,?)')
              .run(id, a.designation, a.site, 'ajustement', (a.qte_service + a.qte_stock + a.qte_hs) - (old.qte_service + old.qte_stock + old.qte_hs),
                `Correction : service ${old.qte_service}→${a.qte_service}, stock ${old.qte_stock}→${a.qte_stock}, HS ${old.qte_hs}→${a.qte_hs}` + (str(body.motif_ajustement) ? ` (${str(body.motif_ajustement)})` : ''), user.nom);
          }
        });
      } catch (err) {
        if (/UNIQUE/.test(err.message)) throw new HttpError(409, `« ${a.designation} » existe déjà pour ce site`);
        throw err;
      }
      journal(user, 'Modification article', a.designation);
      return send(res, 200, db.prepare('SELECT * FROM articles WHERE id = ?').get(id));
    }
    if (method === 'DELETE') {
      need(user, 'admin');
      db.prepare('DELETE FROM articles WHERE id = ?').run(id);
      journal(user, 'Suppression article', `${old.designation} (${old.site || ''})`);
      return send(res, 200, { ok: true });
    }
  }
  if ((m = p.match(/^\/api\/articles\/(\d+)\/mouvement$/)) && method === 'POST') {
    need(user, 'editeur');
    const id = Number(m[1]);
    const body = await readJson(req);
    const def = MOUVEMENTS[body.type];
    if (!def) throw new HttpError(400, 'Type de mouvement inconnu');
    const n = int(body.quantite);
    if (n < 1) throw new HttpError(400, 'La quantité doit être au moins 1');
    const motif = str(body.motif, 300);
    const art = tx(() => {
      const a = db.prepare('SELECT * FROM articles WHERE id = ?').get(id);
      if (!a) throw new HttpError(404, 'Article introuvable');
      const nv = { qte_service: a.qte_service + (def.service || 0) * n, qte_stock: a.qte_stock + (def.stock || 0) * n, qte_hs: a.qte_hs + (def.hs || 0) * n };
      const lib = { qte_service: 'en service', qte_stock: 'en stock', qte_hs: 'hors service' };
      for (const k of Object.keys(nv)) if (nv[k] < 0) throw new HttpError(400, `Quantité ${lib[k]} insuffisante (disponible : ${a[k]})`);
      db.prepare("UPDATE articles SET qte_service=?, qte_stock=?, qte_hs=?, updated_at=datetime('now','localtime') WHERE id=?").run(nv.qte_service, nv.qte_stock, nv.qte_hs, id);
      db.prepare('INSERT INTO mouvements (article_id, article, site, type, quantite, motif, utilisateur) VALUES (?,?,?,?,?,?,?)').run(id, a.designation, a.site, body.type, n, motif, user.nom);
      return db.prepare('SELECT * FROM articles WHERE id = ?').get(id);
    });
    return send(res, 200, art);
  }
  if (p === '/api/mouvements' && method === 'GET') return send(res, 200, listMouvements(q));

  // ---------- Planning
  if (p === '/api/planning' && method === 'GET') return send(res, 200, getPlanning(lundi(q.semaine)));
  if (p === '/api/planning' && method === 'PUT') {
    need(user, 'editeur');
    const b = await readJson(req);
    const semaine = lundi(b.semaine);
    const cells = Array.isArray(b.cells) ? b.cells : [];
    tx(() => {
      const up = db.prepare('INSERT INTO planning (semaine, membre_id, jour, valeur) VALUES (?,?,?,?) ON CONFLICT(semaine, membre_id, jour) DO UPDATE SET valeur = excluded.valeur');
      const del = db.prepare('DELETE FROM planning WHERE semaine=? AND membre_id=? AND jour=?');
      for (const c of cells) {
        const mid = Number(c.membre_id), j = Number(c.jour), v = str(c.valeur, 80);
        if (!Number.isInteger(mid) || !(j >= 0 && j <= 6)) continue;
        if (v) up.run(semaine, mid, j, v); else del.run(semaine, mid, j);
      }
    });
    journal(user, 'Planning', `Semaine du ${fr(semaine)} mise à jour`);
    return send(res, 200, getPlanning(semaine));
  }
  if (p === '/api/planning/generer' && method === 'POST') {
    need(user, 'editeur');
    const b = await readJson(req);
    const semaine = lundi(b.semaine), source = decaler(semaine, -7);
    const membres = db.prepare('SELECT * FROM planning_membres WHERE actif = 1 ORDER BY ordre, id').all();
    const prev = db.prepare('SELECT membre_id, jour, valeur FROM planning WHERE semaine = ?').all(source);
    if (!prev.length) throw new HttpError(400, 'La semaine précédente est vide : rien à recopier');
    const ligne = mid => Array.from({ length: 7 }, (_, j) => (prev.find(c => c.membre_id === mid && c.jour === j) || {}).valeur || null);
    const rot = membres.filter(x => x.rotation);
    const nouv = {};
    for (const mb of membres) nouv[mb.id] = ligne(mb.id);
    if (b.rotation && rot.length > 1) rot.forEach((mb, i) => { nouv[mb.id] = ligne(rot[(i - 1 + rot.length) % rot.length].id); });
    tx(() => {
      db.prepare('DELETE FROM planning WHERE semaine = ?').run(semaine);
      const ins = db.prepare('INSERT INTO planning (semaine, membre_id, jour, valeur) VALUES (?,?,?,?)');
      for (const [mid, vals] of Object.entries(nouv)) vals.forEach((v, j) => { if (v) ins.run(semaine, Number(mid), j, v); });
    });
    journal(user, 'Planning', `Semaine du ${fr(semaine)} générée depuis la semaine précédente${b.rotation ? ' avec rotation' : ''}`);
    return send(res, 200, getPlanning(semaine));
  }
  if (p === '/api/planning/config' && method === 'PUT') {
    need(user, 'admin');
    const b = await readJson(req);
    tx(() => {
      if (Array.isArray(b.membres)) {
        const keep = [];
        b.membres.forEach((mb, i) => {
          const nom = str(mb.nom, 60); if (!nom) return;
          if (mb.id && db.prepare('SELECT 1 FROM planning_membres WHERE id=?').get(Number(mb.id))) {
            db.prepare('UPDATE planning_membres SET nom=?, rotation=?, ordre=?, actif=1 WHERE id=?').run(nom, mb.rotation ? 1 : 0, i, Number(mb.id)); keep.push(Number(mb.id));
          } else keep.push(Number(db.prepare('INSERT INTO planning_membres (nom, rotation, ordre) VALUES (?,?,?)').run(nom, mb.rotation ? 1 : 0, i).lastInsertRowid));
        });
        // les membres retirés sont désactivés (leur historique est conservé)
        db.prepare(`UPDATE planning_membres SET actif = 0 WHERE id NOT IN (${keep.map(() => '?').join(',') || 'NULL'})`).run(...keep);
      }
      if (Array.isArray(b.postes)) {
        const vals = [...new Set(b.postes.map(x => str(x, 80)).filter(Boolean))];
        db.prepare('DELETE FROM planning_postes').run();
        const ins = db.prepare('INSERT INTO planning_postes (libelle, ordre) VALUES (?,?)');
        vals.forEach((v, i) => ins.run(v, i));
      }
      if (str(b.titre)) db.prepare("INSERT INTO parametres (cle, valeur) VALUES ('titre_planning', ?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur").run(str(b.titre, 150));
    });
    journal(user, 'Planning', "Configuration de l'équipe et des postes");
    return send(res, 200, getPlanning(lundi(b.semaine)));
  }

  // ---------- Import GLPI
  if (p === '/api/import/glpi' && method === 'POST') {
    need(user, 'admin');
    const site = str(q.site, 100);
    if (!site) throw new HttpError(400, 'Choisissez le site concerné');
    const buf = await readRaw(req, 20 * 1024 * 1024);
    const r = tx(() => glpi.importer(buf.toString('utf8'), q.type || null, { db, site, user: user.nom, inclurePersonnels: q.personnels === '1', nextCode: () => nextCode(ENTITES.equipements) }));
    journal(user, 'Import GLPI', `${r.libelle} – ${site} : ${r.ajoutes} ajoutés, ${r.mis_a_jour} mis à jour, ${r.ignores} ignorés`);
    return send(res, 200, r);
  }

  // ---------- Export Excel
  if (p === '/api/export' && method === 'GET') {
    const type = q.type || 'complet';
    const noms = { complet: 'Parc-complet', stock: 'Stock', mouvements: 'Mouvements', planning: 'Planning-' + lundi(q.semaine) };
    const buf = exportWorkbook(type, q);
    journal(user, 'Export Excel', type);
    return sendXlsx(res, buf, noms[type] || (ENTITES[type] ? ENTITES[type].label.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, '-') : type));
  }

  // ---------- Administration
  if (p === '/api/utilisateurs' && method === 'GET') {
    need(user, 'admin');
    return send(res, 200, db.prepare('SELECT id, username, nom, role, actif, created_at FROM users ORDER BY nom').all());
  }
  if (p === '/api/utilisateurs' && method === 'POST') {
    need(user, 'admin');
    const body = await readJson(req);
    const username = str(body.username, 50), nom = str(body.nom, 100), role = String(body.role || ''), pw = String(body.password || '');
    if (!username || !nom) throw new HttpError(400, 'Identifiant et nom obligatoires');
    if (!(role in ROLE_RANK)) throw new HttpError(400, 'Rôle invalide');
    if (pw.length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum');
    try { db.prepare('INSERT INTO users (username, nom, pass_hash, role) VALUES (?,?,?,?)').run(username, nom, hashPassword(pw), role); }
    catch (err) { if (/UNIQUE/.test(err.message)) throw new HttpError(409, 'Cet identifiant existe déjà'); throw err; }
    journal(user, 'Ajout utilisateur', `${username} (${role})`);
    return send(res, 201, { ok: true });
  }
  if ((m = p.match(/^\/api\/utilisateurs\/(\d+)$/)) && method === 'PUT') {
    need(user, 'admin');
    const body = await readJson(req);
    const id = Number(m[1]);
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'Utilisateur introuvable');
    const role = body.role !== undefined ? String(body.role) : u.role;
    const actif = body.actif !== undefined ? (body.actif ? 1 : 0) : u.actif;
    if (!(role in ROLE_RANK)) throw new HttpError(400, 'Rôle invalide');
    if (u.role === 'admin' && (role !== 'admin' || !actif) && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND actif=1").get().n <= 1) throw new HttpError(400, 'Il doit rester au moins un administrateur actif');
    if (body.password && String(body.password).length < 8) throw new HttpError(400, 'Mot de passe : 8 caractères minimum');
    db.prepare('UPDATE users SET nom=?, role=?, actif=? WHERE id=?').run(str(body.nom, 100) || u.nom, role, actif, id);
    if (body.password) db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(hashPassword(String(body.password)), id);
    if (!actif || body.password || role !== u.role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    journal(user, 'Modification utilisateur', `${u.username} : rôle ${role}, ${actif ? 'actif' : 'désactivé'}${body.password ? ', mot de passe réinitialisé' : ''}`);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/journal' && method === 'GET') {
    need(user, 'admin');
    return send(res, 200, db.prepare('SELECT * FROM journal ORDER BY id DESC LIMIT 1000').all());
  }
  if (p === '/api/sauvegarde' && method === 'GET') {
    need(user, 'admin');
    const tmp = path.join(os.tmpdir(), `parcdesk-sauvegarde-${crypto.randomBytes(8).toString('hex')}.db`);
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    let buf;
    try { buf = fs.readFileSync(tmp); } finally { fs.rmSync(tmp, { force: true }); }
    journal(user, 'Sauvegarde', 'Téléchargement de la base');
    return send(res, 200, buf, { 'Content-Disposition': `attachment; filename="ParcDesk-sauvegarde-${today()}.db"` });
  }

  throw new HttpError(404, 'Route inconnue');
}

// =================================================================== Fichiers statiques
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none'";
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return send(res, 400, { erreur: 'Adresse invalide' }); }
  if (rel.includes('\0')) return send(res, 400, { erreur: 'Adresse invalide' });
  if (rel === '/') rel = '/index.html';
  if (rel === '/demande' || rel === '/demande/') rel = '/demande.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { erreur: 'Interdit' });
  const headers = ext => ({ 'Content-Type': MIME[ext] || 'application/octet-stream', ...ENTETES_SECURITE, 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' });
  fs.readFile(file, (err, data) => {
    if (err) {
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, d2) => {
        if (e2) return send(res, 404, { erreur: 'Introuvable' });
        res.writeHead(200, headers('.html')); res.end(d2);
      });
    }
    res.writeHead(200, headers(path.extname(file))); res.end(data);
  });
}

// =================================================================== Serveur
const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, { erreur: 'Adresse invalide' }); }
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { erreur: 'Méthode non autorisée' });
    return serveStatic(req, res, url);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError || err.status) return send(res, err.status || 400, { erreur: err.message });
    console.error(new Date().toISOString(), err);
    return send(res, 500, { erreur: 'Erreur interne du serveur' });
  }
});

server.requestTimeout = 120000;
server.headersTimeout = 30000;
server.listen(PORT, HOST, () => {
  const ips = adressesServeur();
  console.log(`ParcDesk v${VERSION}${param('organisation') ? ' – ' + param('organisation') : ''}`);
  console.log(`Base de données : ${path.join(DATA_DIR, 'inventaire.db')}`);
  console.log(`Accès local     : http://localhost:${PORT}`);
  ips.forEach(ip => console.log(`Accès réseau    : http://${ip}:${PORT}      (portail de demande : http://${ip}:${PORT}/demande)`));
});
