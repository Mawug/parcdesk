'use strict';
/*
 * Définition des modules de la plateforme. Chaque entité décrit :
 *  - sa table, ses libellés, ses champs (type, liste de choix, colonnes affichées, filtres, recherche)
 *  - les listes liées à afficher dans sa fiche (related)
 * Le serveur crée les tables/colonnes et les routes à partir de ces définitions,
 * l'interface construit les listes et les formulaires à partir des mêmes définitions.
 *
 * Types : text, textarea, int, num, date, select, ref, user, email, tel, percent, bool, readonly
 */

// Listes de choix modifiables dans Paramètres
const LISTES_MODIFIABLES = {
  sites: { label: 'Sites', defaut: [] },
  categories_equipement: { label: "Catégories d'équipements", defaut: [
    'Poste fixe', 'Mini-PC', 'Ordinateur portable', 'Serveur', 'Serveur virtuel', 'Écran', 'Vidéoprojecteur',
    'Imprimante', 'Casque', 'Périphérique USB', 'Équipement réseau', 'Téléphonie', 'Stockage / NAS',
    'Onduleur / énergie', 'Caméra / vidéosurveillance', 'Autre'] },
  statuts: { label: 'Statuts des équipements', defaut: ['En service', 'En stock', 'En réparation', 'En panne', 'Hors service', 'À vérifier'] },
  categories_stock: { label: 'Catégories du stock', defaut: ['Périphérique', 'Mobilier', 'Consommable', 'Câblage', 'Autre'] },
  services: { label: 'Services / départements', defaut: ['Production / plateau', 'Supervision', 'Back-office', 'Qualité', 'Formation', 'Administration', 'Comptabilité', 'Ressources humaines', 'Informatique', 'Direction'] },
  fonctions: { label: 'Fonctions', defaut: ['Conseiller / téléopérateur', 'Superviseur', 'Responsable', 'Formateur', 'Agent back-office', 'Assistant IT', 'Responsable IT', 'Comptable', 'Assistant(e) administratif', 'Directeur', 'Autre'] },
  categories_ticket: { label: 'Catégories de tickets', defaut: ['Poste de travail', 'Écran / périphérique', 'Casque / audio', 'Téléphonie / Foniva', 'Réseau / Internet', 'Compte / mot de passe', 'Application métier', 'Imprimante', 'Électricité / onduleur', 'Demande de matériel', 'Autre'] },
  types_note: { label: 'Types de fiches du journal', defaut: ['Incident', 'Action importante', 'Intervention', 'Maintenance', 'Procédure', 'Information'] },
  types_fournisseur: { label: 'Types de fournisseurs', defaut: ['Matériel informatique', 'Opérateur télécom', 'Fournisseur Internet', 'Logiciel / licences', 'Maintenance', 'Énergie', 'Mobilier', 'Autre'] },
  types_contrat: { label: 'Types de contrats', defaut: ['Maintenance', 'Abonnement', 'Licence', 'Location', 'Assurance', 'Prestation', 'Autre'] },
  categories_document: { label: 'Catégories de documents', defaut: ['Procédure', 'Contrat', 'Facture', 'Devis', 'Bon de livraison', 'Rapport', 'Schéma / plan réseau', 'Fiche technique', 'Charte / politique', 'Autre'] },
};

// Listes fixes (utilisées par la logique de l'application)
const LISTES_FIXES = {
  priorites: ['Basse', 'Normale', 'Haute', 'Critique'],
  statuts_ticket: ['Nouveau', 'En cours', 'En attente', 'Résolu', 'Clos'],
  gravites: ['Mineure', 'Moyenne', 'Majeure', 'Critique'],
  statuts_projet: ['À lancer', 'En cours', 'En pause', 'Terminé', 'Abandonné'],
  statuts_personne: ['Actif', 'Parti'],
  statuts_contrat: ['Actif', 'À renouveler', 'Expiré', 'Résilié'],
  periodicites: ['Mensuelle', 'Trimestrielle', 'Semestrielle', 'Annuelle', 'Unique'],
  types_logiciel: ['Application', 'Composant système'],
  sources: ['Manuel', 'GLPI', 'Portail', 'Application des postes'],
};

const ENTITES = {
  personnes: {
    label: 'Personnes', singulier: 'personne', genre: 'f', table: 'personnes',
    libelle: "{t}.nom",
    ordre: 'nom COLLATE NOCASE',
    fields: [
      { k: 'nom', label: 'Nom et prénom', type: 'text', required: true, list: true, search: true, section: 'Identité' },
      { k: 'fonction', label: 'Fonction', type: 'select', opts: 'fonctions', list: true, filter: true, section: 'Identité' },
      { k: 'service', label: 'Service', type: 'select', opts: 'services', list: true, filter: true, section: 'Identité' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Identité' },
      { k: 'identifiant', label: 'Identifiant (session / AD)', type: 'text', list: true, search: true, section: 'Identité', aide: 'ex. AGENT050' },
      { k: 'matricule', label: 'Matricule', type: 'text', search: true, section: 'Identité' },
      { k: 'telephone', label: 'Téléphone', type: 'tel', list: true, search: true, section: 'Contact' },
      { k: 'email', label: 'E-mail', type: 'email', search: true, section: 'Contact' },
      { k: 'poste', label: 'Poste de travail / place', type: 'text', search: true, section: 'Contact' },
      { k: 'statut', label: 'Statut', type: 'select', opts: 'statuts_personne', def: 'Actif', list: true, filter: true, section: 'Contact' },
      { k: 'commentaires', label: 'Commentaires', type: 'textarea', section: 'Notes' },
    ],
    related: [
      { entite: 'equipements', champ: 'personne_id', titre: 'Équipements attribués' },
      { entite: 'tickets', champ: 'demandeur_id', titre: 'Tickets' },
    ],
  },

  equipements: {
    label: 'Équipements', singulier: 'équipement', table: 'equipements',
    libelle: "COALESCE({t}.code,'') || ' – ' || {t}.designation",
    ordre: 'site, code',
    code: { champ: 'code', prefixe: 'EQ-', chiffres: 4 },
    fields: [
      { k: 'code', label: 'Code inventaire', type: 'text', list: true, search: true, section: 'Identification', aide: 'Automatique si vide (EQ-0001…)', unique: true },
      { k: 'designation', label: 'Nom / désignation', type: 'text', required: true, list: true, search: true, section: 'Identification', aide: "Nom d'hôte pour un PC (ex. S1-032), modèle pour un écran" },
      { k: 'categorie', label: 'Catégorie', type: 'select', opts: 'categories_equipement', required: true, list: true, filter: true, section: 'Identification' },
      { k: 'statut', label: 'Statut', type: 'select', opts: 'statuts', list: true, filter: true, section: 'Identification', def: 'En service' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Localisation et attribution' },
      { k: 'emplacement', label: 'Emplacement', type: 'text', search: true, section: 'Localisation et attribution', aide: 'Salle, plateau, rangée, bureau' },
      { k: 'personne_id', label: 'Attribué à', type: 'ref', ref: 'personnes', list: true, filter: true, section: 'Localisation et attribution' },
      { k: 'rattache_a', label: 'Rattaché au poste', type: 'ref', ref: 'equipements', section: 'Localisation et attribution', aide: "Pour un écran, un casque… : le PC auquel il est branché" },
      { k: 'dernier_utilisateur', label: 'Dernière session connue', type: 'text', search: true, section: 'Localisation et attribution', aide: "Remontée par GLPI ou par l'application des postes" },
      { k: 'fabricant', label: 'Fabricant', type: 'text', search: true, filter: 'texte', section: 'Matériel' },
      { k: 'modele', label: 'Modèle', type: 'text', list: true, search: true, section: 'Matériel' },
      { k: 'type_materiel', label: 'Type (format)', type: 'text', section: 'Matériel', aide: 'Desktop, Mini Tower, Notebook…' },
      { k: 'num_serie', label: 'N° de série', type: 'text', list: true, search: true, section: 'Matériel' },
      { k: 'systeme', label: "Système d'exploitation", type: 'text', search: true, section: 'Matériel' },
      { k: 'processeur', label: 'Processeur', type: 'text', section: 'Matériel' },
      { k: 'ram', label: 'RAM', type: 'text', section: 'Matériel' },
      { k: 'stockage', label: 'Stockage', type: 'text', section: 'Matériel' },
      { k: 'adresse_ip', label: 'Adresse IP', type: 'text', search: true, section: 'Réseau' },
      { k: 'adresse_mac', label: 'Adresse MAC', type: 'text', search: true, section: 'Réseau' },
      { k: 'fournisseur_id', label: 'Fournisseur', type: 'ref', ref: 'fournisseurs', section: 'Achat et garantie' },
      { k: 'date_achat', label: "Date d'achat", type: 'date', section: 'Achat et garantie' },
      { k: 'fin_garantie', label: 'Fin de garantie', type: 'date', section: 'Achat et garantie' },
      { k: 'source', label: 'Source', type: 'readonly', section: 'Achat et garantie', def: 'Manuel' },
      { k: 'glpi_maj', label: 'Dernière remontée GLPI', type: 'readonly', section: 'Achat et garantie' },
      { k: 'inventaire_maj', label: "Dernière remontée de l'application des postes", type: 'readonly', section: 'Achat et garantie' },
      { k: 'commentaires', label: 'Commentaires', type: 'textarea', search: true, section: 'Notes' },
      { k: 'glpi_cle', type: 'hidden' },
      { k: 'affecte_a', type: 'hidden' },
    ],
    related: [
      { entite: 'equipements', champ: 'rattache_a', titre: 'Équipements rattachés à ce poste' },
      { entite: 'tickets', champ: 'equipement_id', titre: 'Tickets' },
      { entite: 'notes', champ: 'equipement_id', titre: 'Journal de bord' },
      { entite: 'documents', champ: 'equipement_id', titre: 'Documents' },
    ],
  },

  logiciels: {
    label: 'Logiciels', singulier: 'logiciel', table: 'logiciels',
    libelle: "{t}.nom",
    ordre: 'nb_installations DESC, nom COLLATE NOCASE',
    fields: [
      { k: 'nom', label: 'Logiciel', type: 'text', required: true, list: true, search: true, section: 'Logiciel' },
      { k: 'editeur', label: 'Éditeur', type: 'text', list: true, search: true, section: 'Logiciel' },
      { k: 'type', label: 'Type', type: 'select', opts: 'types_logiciel', def: 'Application', list: true, filter: true, section: 'Logiciel' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Logiciel' },
      { k: 'nb_installations', label: 'Installations', type: 'int', list: true, section: 'Licences' },
      { k: 'nb_licences', label: 'Licences achetées', type: 'int', list: true, section: 'Licences' },
      { k: 'expiration_licence', label: 'Expiration de la licence', type: 'date', section: 'Licences' },
      { k: 'fournisseur_id', label: 'Fournisseur', type: 'ref', ref: 'fournisseurs', section: 'Licences' },
      { k: 'versions', label: 'Versions installées', type: 'textarea', section: 'Détails' },
      { k: 'systemes', label: "Systèmes d'exploitation", type: 'textarea', section: 'Détails' },
      { k: 'source', label: 'Source', type: 'readonly', section: 'Détails', def: 'Manuel' },
      { k: 'commentaires', label: 'Commentaires', type: 'textarea', section: 'Détails' },
      { k: 'glpi_cle', type: 'hidden' },
    ],
  },

  tickets: {
    label: 'Tickets', singulier: 'ticket', table: 'tickets',
    libelle: "{t}.numero || ' – ' || {t}.titre",
    ordre: "CASE WHEN statut IN ('Résolu','Clos') THEN 1 ELSE 0 END, CASE priorite WHEN 'Critique' THEN 0 WHEN 'Haute' THEN 1 WHEN 'Normale' THEN 2 ELSE 3 END, id DESC",
    code: { champ: 'numero', prefixe: 'T-', annuel: true, chiffres: 4 },
    fields: [
      { k: 'numero', label: 'N°', type: 'readonly', list: true, search: true, section: 'Demande', unique: true },
      { k: 'titre', label: 'Objet', type: 'text', required: true, list: true, search: true, section: 'Demande' },
      { k: 'description', label: 'Description', type: 'textarea', search: true, section: 'Demande' },
      { k: 'categorie', label: 'Catégorie', type: 'select', opts: 'categories_ticket', list: true, filter: true, section: 'Demande' },
      { k: 'priorite', label: 'Priorité', type: 'select', opts: 'priorites', def: 'Normale', list: true, filter: true, section: 'Demande' },
      { k: 'statut', label: 'Statut', type: 'select', opts: 'statuts_ticket', def: 'Nouveau', list: true, filter: true, section: 'Demande' },
      { k: 'demandeur_id', label: 'Demandeur', type: 'ref', ref: 'personnes', list: true, filter: true, section: 'Qui et où' },
      { k: 'demandeur_nom', label: 'Demandeur (si absent de l’annuaire)', type: 'text', search: true, section: 'Qui et où' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Qui et où' },
      { k: 'equipement_id', label: 'Équipement concerné', type: 'ref', ref: 'equipements', section: 'Qui et où' },
      { k: 'technicien_id', label: 'Pris en charge par', type: 'user', list: true, filter: true, section: 'Qui et où' },
      { k: 'source', label: 'Source', type: 'readonly', def: 'Interne', section: 'Suivi' },
      { k: 'created_at', label: 'Ouvert le', type: 'readonly', list: true, section: 'Suivi' },
      { k: 'resolu_le', label: 'Résolu le', type: 'readonly', section: 'Suivi' },
      { k: 'solution', label: 'Solution apportée', type: 'textarea', search: true, section: 'Suivi' },
    ],
    related: [
      { entite: 'notes', champ: 'ticket_id', titre: 'Fiches du journal liées' },
    ],
  },

  notes: {
    label: 'Journal de bord', singulier: 'fiche', genre: 'f', table: 'notes',
    libelle: "{t}.titre",
    ordre: 'date_evenement DESC, id DESC',
    fields: [
      { k: 'date_evenement', label: 'Date', type: 'date', list: true, section: 'Événement', def: '@today' },
      { k: 'type', label: 'Type', type: 'select', opts: 'types_note', list: true, filter: true, section: 'Événement', def: 'Incident' },
      { k: 'titre', label: 'Titre', type: 'text', required: true, list: true, search: true, section: 'Événement' },
      { k: 'gravite', label: 'Gravité', type: 'select', opts: 'gravites', list: true, filter: true, section: 'Événement' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Événement' },
      { k: 'equipement_id', label: 'Équipement concerné', type: 'ref', ref: 'equipements', section: 'Événement' },
      { k: 'ticket_id', label: 'Ticket lié', type: 'ref', ref: 'tickets', section: 'Événement' },
      { k: 'duree', label: "Durée d'interruption / d'intervention", type: 'text', section: 'Événement', aide: 'ex. 45 min' },
      { k: 'description', label: 'Description / symptômes', type: 'textarea', search: true, section: 'Analyse' },
      { k: 'cause', label: 'Cause', type: 'textarea', search: true, section: 'Analyse' },
      { k: 'solution', label: 'Solution / action réalisée', type: 'textarea', search: true, section: 'Analyse' },
      { k: 'prevention', label: 'Actions préventives / à suivre', type: 'textarea', search: true, section: 'Analyse' },
      { k: 'mots_cles', label: 'Mots-clés', type: 'text', search: true, section: 'Analyse', aide: 'ex. MOOV, SBC, coupure' },
      { k: 'auteur', label: 'Rédigé par', type: 'readonly', list: true, section: 'Analyse' },
    ],
  },

  projets: {
    label: 'Projets', singulier: 'projet', table: 'projets',
    libelle: "{t}.nom",
    ordre: "CASE statut WHEN 'En cours' THEN 0 WHEN 'À lancer' THEN 1 WHEN 'En pause' THEN 2 ELSE 3 END, echeance IS NULL, echeance",
    fields: [
      { k: 'nom', label: 'Projet', type: 'text', required: true, list: true, search: true, section: 'Projet' },
      { k: 'statut', label: 'Statut', type: 'select', opts: 'statuts_projet', def: 'À lancer', list: true, filter: true, section: 'Projet' },
      { k: 'priorite', label: 'Priorité', type: 'select', opts: 'priorites', def: 'Normale', list: true, filter: true, section: 'Projet' },
      { k: 'responsable_id', label: 'Responsable', type: 'user', list: true, filter: true, section: 'Projet' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', list: true, filter: true, section: 'Projet' },
      { k: 'date_debut', label: 'Début', type: 'date', section: 'Planification' },
      { k: 'echeance', label: 'Échéance', type: 'date', list: true, section: 'Planification' },
      { k: 'avancement', label: 'Avancement', type: 'percent', list: true, section: 'Planification' },
      { k: 'budget', label: 'Budget (FCFA)', type: 'num', section: 'Planification' },
      { k: 'description', label: 'Description / objectifs', type: 'textarea', search: true, section: 'Détails' },
      { k: 'commentaires', label: 'Points de suivi', type: 'textarea', section: 'Détails' },
    ],
    related: [
      { entite: 'documents', champ: 'projet_id', titre: 'Documents' },
    ],
  },

  taches: {
    label: 'Tâches', singulier: 'tâche', genre: 'f', table: 'taches', interne: true,
    libelle: "{t}.titre",
    ordre: 'fait, ordre, id',
    fields: [
      { k: 'projet_id', label: 'Projet', type: 'ref', ref: 'projets', required: true },
      { k: 'titre', label: 'Tâche', type: 'text', required: true, list: true },
      { k: 'fait', label: 'Fait', type: 'bool', list: true },
      { k: 'echeance', label: 'Échéance', type: 'date', list: true },
      { k: 'ordre', label: 'Ordre', type: 'int' },
    ],
  },

  fournisseurs: {
    label: 'Fournisseurs', singulier: 'fournisseur', table: 'fournisseurs',
    libelle: "{t}.nom",
    ordre: 'nom COLLATE NOCASE',
    fields: [
      { k: 'nom', label: 'Fournisseur', type: 'text', required: true, list: true, search: true, section: 'Fournisseur' },
      { k: 'type', label: 'Type', type: 'select', opts: 'types_fournisseur', list: true, filter: true, section: 'Fournisseur' },
      { k: 'contact', label: 'Personne à contacter', type: 'text', list: true, search: true, section: 'Contact' },
      { k: 'telephone', label: 'Téléphone', type: 'tel', list: true, search: true, section: 'Contact' },
      { k: 'telephone_support', label: 'Téléphone support / urgence', type: 'tel', search: true, section: 'Contact' },
      { k: 'email', label: 'E-mail', type: 'email', list: true, search: true, section: 'Contact' },
      { k: 'adresse', label: 'Adresse', type: 'text', section: 'Contact' },
      { k: 'site_web', label: 'Site web / portail client', type: 'text', section: 'Contact' },
      { k: 'numero_client', label: 'N° client / compte', type: 'text', search: true, section: 'Contact' },
      { k: 'commentaires', label: 'Commentaires', type: 'textarea', search: true, section: 'Notes' },
    ],
    related: [
      { entite: 'contrats', champ: 'fournisseur_id', titre: 'Contrats' },
      { entite: 'documents', champ: 'fournisseur_id', titre: 'Documents' },
      { entite: 'equipements', champ: 'fournisseur_id', titre: 'Équipements fournis' },
    ],
  },

  contrats: {
    label: 'Contrats', singulier: 'contrat', table: 'contrats',
    libelle: "{t}.objet",
    ordre: 'date_fin IS NULL, date_fin',
    fields: [
      { k: 'objet', label: 'Objet du contrat', type: 'text', required: true, list: true, search: true, section: 'Contrat' },
      { k: 'fournisseur_id', label: 'Fournisseur', type: 'ref', ref: 'fournisseurs', list: true, filter: true, section: 'Contrat' },
      { k: 'type', label: 'Type', type: 'select', opts: 'types_contrat', list: true, filter: true, section: 'Contrat' },
      { k: 'reference', label: 'Référence', type: 'text', search: true, section: 'Contrat' },
      { k: 'statut', label: 'Statut', type: 'select', opts: 'statuts_contrat', def: 'Actif', list: true, filter: true, section: 'Contrat' },
      { k: 'site', label: 'Site', type: 'select', opts: 'sites', filter: true, section: 'Contrat' },
      { k: 'date_debut', label: 'Début', type: 'date', section: 'Dates et montant' },
      { k: 'date_fin', label: 'Fin / renouvellement', type: 'date', list: true, section: 'Dates et montant' },
      { k: 'preavis_jours', label: 'Préavis (jours)', type: 'int', section: 'Dates et montant' },
      { k: 'montant', label: 'Montant (FCFA)', type: 'num', list: true, section: 'Dates et montant' },
      { k: 'periodicite', label: 'Périodicité', type: 'select', opts: 'periodicites', section: 'Dates et montant' },
      { k: 'commentaires', label: 'Commentaires', type: 'textarea', section: 'Notes' },
    ],
    related: [
      { entite: 'documents', champ: 'contrat_id', titre: 'Documents' },
    ],
  },

  documents: {
    label: 'Documents', singulier: 'document', table: 'documents',
    libelle: "{t}.titre",
    ordre: 'id DESC',
    fields: [
      { k: 'titre', label: 'Titre', type: 'text', required: true, list: true, search: true, section: 'Document' },
      { k: 'categorie', label: 'Catégorie', type: 'select', opts: 'categories_document', list: true, filter: true, section: 'Document' },
      { k: 'date_document', label: 'Date du document', type: 'date', list: true, section: 'Document' },
      { k: 'description', label: 'Description', type: 'textarea', search: true, section: 'Document' },
      { k: 'fournisseur_id', label: 'Fournisseur', type: 'ref', ref: 'fournisseurs', filter: true, section: 'Lié à' },
      { k: 'contrat_id', label: 'Contrat', type: 'ref', ref: 'contrats', section: 'Lié à' },
      { k: 'projet_id', label: 'Projet', type: 'ref', ref: 'projets', filter: true, section: 'Lié à' },
      { k: 'equipement_id', label: 'Équipement', type: 'ref', ref: 'equipements', section: 'Lié à' },
      { k: 'fichier_nom', label: 'Fichier', type: 'readonly', list: true, search: true, section: 'Fichier' },
      { k: 'fichier_taille', type: 'hidden' },
      { k: 'fichier_type', type: 'hidden' },
      { k: 'fichier_chemin', type: 'hidden' },
    ],
  },
};

// Colonnes SQL
function sqlType(f) {
  if (['int', 'bool', 'percent'].includes(f.type)) return 'INTEGER';
  if (f.type === 'ref') return `INTEGER REFERENCES ${ENTITES[f.ref].table}(id) ON DELETE SET NULL`;
  if (f.type === 'user') return 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  if (f.type === 'num') return 'REAL';
  return 'TEXT';
}

module.exports = { ENTITES, LISTES_MODIFIABLES, LISTES_FIXES, sqlType };
