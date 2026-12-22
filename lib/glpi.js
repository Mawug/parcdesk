'use strict';
// Import des exports CSV de GLPI (ordinateurs, écrans, périphériques, imprimantes, logiciels)
const crypto = require('crypto');
const { parseCsv } = require('./csv');

const TYPES = {
  ordinateurs: 'Ordinateurs',
  ecrans: 'Écrans',
  peripheriques: 'Périphériques',
  imprimantes: 'Imprimantes',
  logiciels: 'Logiciels',
};

function detecter(headers, records) {
  const h = new Set(headers);
  if (h.has('Éditeur') && h.has("Nombre d'installations")) return 'logiciels';
  if (h.has('Numéro de série') || h.has('Composants - Processeur')) return 'ordinateurs';
  if (h.has('Usager')) {
    const avecModele = records.filter(r => r['Modèle']).length;
    return avecModele > records.length / 2 ? 'ecrans' : 'peripheriques';
  }
  if (h.has('Nom') && h.has('Fabricant')) return 'imprimantes';
  return null;
}

const cle = (...parts) => crypto.createHash('sha1').update(parts.map(p => String(p || '').toLowerCase().trim()).join('|')).digest('hex').slice(0, 20);
const v = s => (s === undefined || s === null || String(s).trim() === '' || String(s).trim() === '-') ? null : String(s).trim();

function statut(s) {
  const k = (s || '').toLowerCase().trim();
  if (!k) return 'À vérifier';
  if (k.startsWith('en service')) return 'En service';
  if (k.startsWith('hors')) return 'Hors service';
  if (k.startsWith('en panne')) return 'En panne';
  if (k.startsWith('en stock')) return 'En stock';
  if (k.includes('répar') || k.includes('repar')) return 'En réparation';
  return s.trim();
}

function categorieOrdinateur(r) {
  const t = (r['Type'] || '').toLowerCase();
  const fab = (r['Fabricant'] || '').toLowerCase();
  const nom = (r['Nom'] || '').toLowerCase();
  const mod = (r['Modèle'] || '').toLowerCase();
  if (fab.includes('openvox') || nom.includes('gsm')) return 'Téléphonie';
  if (nom === 'nas' || mod.includes('readynas')) return 'Stockage / NAS';
  if (t.includes('hyper-v') || mod.includes('virtual machine')) return 'Serveur virtuel';
  if (t.includes('rack')) return 'Serveur';
  if (t.includes('notebook') || t.includes('laptop') || t.includes('portable')) return 'Ordinateur portable';
  if (t.includes('mini pc')) return 'Mini-PC';
  return 'Poste fixe';
}

const TEL = /(galaxy|gt-i9100|infinix|iphone|redmi|moov smart|nexus|pixel|p10 smartphone|tecno|unisoc|wave 2s|cyrus)/i;
const TEL_FAB = /(spreadtrum|mediatek|oppo|zte|marvell|xiaomi|apple|huawei|google)/i;
const STOCKAGE = /(flash drive|cruzer|transmemory|datatraveler|udisk|mass storage|jms5\d\d|rtl9210|attached scsi|uas)/i;
function categoriePeripherique(r) {
  const nom = r['Nom'] || '', fab = r['Fabricant'] || '';
  if (TEL.test(nom) || (/composite/i.test(nom) && TEL_FAB.test(fab))) return { cat: 'Appareil USB personnel', perso: 'téléphone' };
  if (STOCKAGE.test(nom)) return { cat: 'Appareil USB personnel', perso: 'stockage amovible' };
  if (/jabra|gn netcom/i.test(nom + ' ' + fab)) return { cat: 'Casque' };
  return { cat: 'Périphérique USB' };
}
function categorieEcran(r) {
  const n = (r['Nom'] || '') + ' ' + (r['Modèle'] || '');
  if (/\bPJ\b|X115H|projector|projecteur/i.test(n)) return 'Vidéoprojecteur';
  return 'Écran';
}

/**
 * ctx : { db, site, user, inclurePersonnels, nextCode() }
 */
function importer(texte, typeForce, ctx) {
  const { headers, records } = parseCsv(texte);
  if (!records.length) throw Object.assign(new Error('Fichier vide ou illisible'), { status: 400 });
  const type = typeForce || detecter(headers, records);
  if (!type || !TYPES[type]) throw Object.assign(new Error("Type d'export GLPI non reconnu : choisissez-le manuellement"), { status: 400 });
  if (!records[0].hasOwnProperty('Nom')) throw Object.assign(new Error('Colonne « Nom » absente : est-ce bien un export GLPI ?'), { status: 400 });
  const { db, site, user } = ctx;
  const res = { type, libelle: TYPES[type], lus: records.length, ajoutes: 0, mis_a_jour: 0, ignores: 0, rattaches: 0, personnels: { 'téléphone': 0, 'stockage amovible': 0 } };

  if (type === 'logiciels') {
    const sel = db.prepare('SELECT id FROM logiciels WHERE glpi_cle = ?');
    const ins = db.prepare(`INSERT INTO logiciels (nom, editeur, type, site, nb_installations, nb_licences, versions, systemes, source, glpi_cle, updated_by)
      VALUES (?,?,?,?,?,?,?,?,'GLPI',?,?)`);
    const upd = db.prepare(`UPDATE logiciels SET editeur=?, type=?, nb_installations=?, versions=?, systemes=?, updated_at=datetime('now','localtime'), updated_by=? WHERE id=?`);
    for (const r of records) {
      const nom = v(r['Nom']);
      if (!nom) { res.ignores++; continue; }
      if (/^Package de pilotes Windows/i.test(nom) || /\bKB\d{6,}\b/.test(nom)) { res.ignores++; continue; }
      const editeur = v(r['Éditeur']);
      const appMs = /(office professionnel|office standard|office 20\d\d|microsoft 365|\bteams\b|\bvisio\b|project 20|sql server|onedrive|skype|^microsoft edge$)/i.test(nom);
      const systeme = /(microsoft|votre organisation|your organization)/i.test(editeur || '') || /^windows /i.test(nom) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(nom) || (!editeur && /^(microsoft|windows)/i.test(nom)) ||
        /(runtime|redistributable|driver|pilote|\.net |visual c\+\+|webview2|hotfix|\bsdk\b|framework|xaml|vclibs|click-to-run|component|composant|chipset|firmware)/i.test(nom);
      const typeL = systeme && !appMs ? 'Composant système' : 'Application';
      const uniq = s => [...new Set(String(s || '').split(/<br\s*\/?>/i).map(x => x.trim()).filter(Boolean))];
      const versions = uniq(r['Versions - Nom']); const sys = uniq(r["Versions - Système d'exploitation"]);
      const versionsTxt = versions.slice(0, 40).join(', ') + (versions.length > 40 ? ` … (+${versions.length - 40})` : '');
      const nb = parseInt(r["Nombre d'installations"] || '0', 10) || 0;
      const k = cle('log', site, nom, editeur);
      const ex = sel.get(k);
      if (ex) { upd.run(editeur, typeL, nb, versionsTxt || null, sys.join(', ') || null, user, ex.id); res.mis_a_jour++; }
      else { ins.run(nom, editeur, typeL, site, nb, parseInt(r['Licences - Nombre de licences'] || '0', 10) || 0, versionsTxt || null, sys.join(', ') || null, k, user); res.ajoutes++; }
    }
    return res;
  }

  const sel = db.prepare('SELECT id FROM equipements WHERE glpi_cle = ?');
  const cols = ['code', 'designation', 'categorie', 'statut', 'site', 'emplacement', 'dernier_utilisateur', 'fabricant', 'modele',
    'type_materiel', 'num_serie', 'systeme', 'processeur', 'source', 'glpi_maj', 'glpi_cle', 'updated_by'];
  const ins = db.prepare(`INSERT INTO equipements (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
  // à la mise à jour, on ne touche pas au statut, au site, à l'emplacement ni à l'attribution saisis dans l'application
  const upd = db.prepare(`UPDATE equipements SET designation=?, dernier_utilisateur=COALESCE(?, dernier_utilisateur), fabricant=COALESCE(?, fabricant),
    modele=COALESCE(?, modele), type_materiel=COALESCE(?, type_materiel), systeme=COALESCE(?, systeme), processeur=COALESCE(?, processeur),
    glpi_maj=?, updated_at=datetime('now','localtime'), updated_by=? WHERE id=?`);
  const lier = [];
  const occ = {};

  for (const r of records) {
    const nom = v(r['Nom']);
    if (!nom) { res.ignores++; continue; }
    let categorie, perso = null;
    if (type === 'ordinateurs') categorie = categorieOrdinateur(r);
    else if (type === 'ecrans') categorie = categorieEcran(r);
    else if (type === 'imprimantes') categorie = 'Imprimante';
    else { const c = categoriePeripherique(r); categorie = c.cat; perso = c.perso; }
    if (perso) { res.personnels[perso]++; if (!ctx.inclurePersonnels) { res.ignores++; continue; } }

    let serie = v(r['Numéro de série']);
    if (serie && !/[a-z0-9]{3,}/i.test(serie)) serie = null;
    const usager = v(r['Usager']);
    const lieu = v(r['Lieu']);
    const emplacement = lieu && !/^benin$/i.test(lieu) ? lieu : null;
    // plusieurs lignes identiques = plusieurs appareils (ex. deux écrans sur le même poste) : on numérote les occurrences
    const base = serie ? cle('eq', serie) : cle('eq', type, site, nom, r['Modèle'], r['Fabricant'], usager);
    occ[base] = (occ[base] || 0) + 1;
    const k = occ[base] === 1 ? base : base + '#' + occ[base];
    const e = {
      designation: nom, categorie, statut: statut(r['Statut']), site, emplacement, dernier_utilisateur: usager,
      fabricant: v(r['Fabricant']), modele: v(r['Modèle']), type_materiel: v(r['Type']), num_serie: serie,
      systeme: v(r["Système d'exploitation - Nom"]), processeur: v(r['Composants - Processeur']),
      glpi_maj: v(r['Dernière modification']),
    };
    const ex = sel.get(k);
    let id;
    if (ex) {
      upd.run(e.designation, e.dernier_utilisateur, e.fabricant, e.modele, e.type_materiel, e.systeme, e.processeur, e.glpi_maj, user, ex.id);
      id = ex.id; res.mis_a_jour++;
    } else {
      const r2 = ins.run(ctx.nextCode(), e.designation, e.categorie, e.statut, e.site, e.emplacement, e.dernier_utilisateur, e.fabricant, e.modele,
        e.type_materiel, e.num_serie, e.systeme, e.processeur, 'GLPI', e.glpi_maj, k, user);
      id = Number(r2.lastInsertRowid); res.ajoutes++;
    }
    if (usager && usager.includes('@') && type !== 'ordinateurs') lier.push({ id, machine: usager.split('@').pop() });
  }

  // Rattachement des écrans / périphériques au PC indiqué dans la session (compte@MACHINE)
  const POSTES = "('Poste fixe','Mini-PC','Ordinateur portable','Serveur','Serveur virtuel')";
  const cand = db.prepare(`SELECT id, statut FROM equipements WHERE designation = ? COLLATE NOCASE AND site IS ? AND categorie IN ${POSTES}`);
  const setR = db.prepare('UPDATE equipements SET rattache_a = ? WHERE id = ? AND rattache_a IS NULL');
  for (const { id, machine } of lier) {
    let c = cand.all(machine, site);
    if (c.length > 1) c = c.filter(x => x.statut === 'En service');
    if (c.length === 1 && setR.run(c[0].id, id).changes) res.rattaches++;
  }
  return res;
}

module.exports = { importer, TYPES, detecter };
