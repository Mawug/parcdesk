# ParcDesk

Gestion du parc informatique, assistance par tickets et diffusion de messages sur les postes, pour les entreprises multi-sites (centres d'appels, PME), **hébergée sur le serveur local de l'entreprise**.

- **Aucune dépendance** : Node.js 22.13 ou plus récent suffit (SQLite intégré, pas de npm install, pas d'Internet).
- **Une instance par entreprise (ou par site)** : le nom de l'entreprise et ses sites sont demandés à la première installation.
- **Application des postes « ParcDesk Assistance »** (`ParcDesk-Assistance.exe`) pour les agents et les superviseurs : Windows 10/11, rien d'autre à installer.

© 2026 Dav Mawugbe – tous droits réservés. Voir [LICENSE](LICENSE).

---

## Fonctionnalités

| Section | Module | Contenu |
|---|---|---|
| | Tableau de bord | Parc, tickets à traiter, planning du jour, messages en cours, alertes (stock bas, contrats, garanties, projets, licences) |
| Parc | Équipements | Suivi un par un : n° de série, IP, statut, attribution à une personne, rattachement écran/casque → PC |
| | Logiciels | Inventaire GLPI (installations, versions), licences |
| | Stock et quantités | Souris, claviers, casques, mobilier… en service / en stock / HS, seuil d'alerte, mouvements |
| Assistance | Tickets | Priorité, technicien, suivi commenté, solution, portail `/demande` sans compte |
| | Diffusion de messages | Message au premier plan sur les postes (tous, activité, rôle, groupe AD), accusé de lecture, postes connectés |
| | Journal de bord | Incidents (cause, solution, prévention), actions importantes, procédures |
| Équipe | Personnes | Annuaire, équipements attribués, tickets |
| | Planning IT | Planning hebdomadaire, recopie avec rotation des postes, export Excel |
| Gestion | Projets, fournisseurs, contrats, documents | Tâches, échéances, alertes de renouvellement, fichiers sur le serveur |
| Administration | Paramètres | Entreprise, listes de choix, comptes et rôles, application des postes, import GLPI, journal d'audit, sauvegarde |

Export Excel partout (liste filtrée ou classeur complet).

## Rôles

| Rôle | Accès |
|---|---|
| Administrateur | Tout : comptes, paramètres, import, suppressions |
| Technicien / éditeur | Parc, tickets, diffusion, planning, gestion |
| Lecture seule | Consultation et exports |
| Superviseur / responsable | **Pas d'accès web.** Dans ParcDesk Assistance : diffuser un message, voir les tickets du site, créer un ticket pour un agent |

---

## Installation chez un client

1. Vérifier Node.js : `node -v` → v22.13 ou plus.
2. Copier le dossier sur le serveur (ex. `C:\ParcDesk`).
3. Lancer **`demarrer.bat`** : il vérifie Node.js, propose d'ouvrir l'accès réseau, démarre la plateforme et ouvre `http://localhost:3100`.
4. **Première installation, sur le serveur lui-même** (refusée depuis un autre poste) : nom de l'entreprise, ses sites (un par ligne), compte administrateur.
5. Importer l'existant : *Paramètres → Import GLPI*.

Les données sont dans `data\` (base `inventaire.db` + `documents\`). Ce dossier appartient au client et n'est jamais versionné.

### Accès réseau
Port par défaut **3100**. **`ouvrir-acces-reseau.bat`** (demande les droits administrateur) crée la règle de pare-feu « ParcDesk » limitée au réseau local et affiche les adresses à utiliser depuis les postes.
Contrôles : `netstat -ano | findstr :3100` sur le serveur, `Test-NetConnection IP-serveur -Port 3100` depuis un poste.

### Démarrage automatique
`installer-demarrage-auto.bat` (en administrateur) crée la tâche planifiée « ParcDesk » au démarrage du serveur, sous le compte limité *Service réseau* (droits d'écriture uniquement sur `data\`), et ouvre le port au réseau local.

### Mise à jour
Remplacer les fichiers **sans toucher au dossier `data\`** ; la base est mise à niveau automatiquement au démarrage.

---

## Application des postes « ParcDesk Assistance »

*Paramètres → Application des postes* : l'adresse IP du serveur est proposée automatiquement. Deux téléchargements :
- **ParcDesk-Assistance.zip** : `ParcDesk-Assistance.exe`, `ParcDesk-Assistance.config` (adresse + clé), `LISEZMOI.txt` ;
- **ParcDesk-Assistance.config** seul, à importer sur un poste déjà installé.

**Un poste** : lancer l'exe. L'assistant reprend la configuration du dossier (ou demande l'adresse du serveur et la clé, ou un fichier à importer), teste la connexion et installe l'application dans `%LOCALAPPDATA%\ParcDesk` : démarrage à l'ouverture de session, raccourci « Signaler un problème informatique » sur le bureau, désinstallation depuis *À propos*.

**Tous les postes (GPO)** : copier l'exe et le `.config` dans `\\domaine\NETLOGON\ParcDesk-Assistance\`, puis *Configuration utilisateur → Stratégies → Paramètres Windows → Scripts → Ouverture de session* → `\\domaine\NETLOGON\ParcDesk-Assistance\ParcDesk-Assistance.exe`. Lancé depuis un partage, l'exe démarre directement.

### Inventaire automatique du matériel
Une fois par jour, l'application envoie les caractéristiques du poste lues dans le BIOS et Windows (WMI, sans droits administrateur) : fabricant, modèle, numéro de série, format (fixe, portable, mini-PC, machine virtuelle), processeur, RAM, disques, système, adresse MAC, et les **écrans externes** (marque, modèle, numéro de série lus dans l'EDID ; la dalle d'un portable est ignorée). Les logiciels installés ne sont pas remontés.
- Un équipement déjà connu est **mis à jour** : reconnu par son numéro de série, sinon par le nom du poste ; un écran importé de GLPI sans numéro de série est reconnu par son modèle et le poste ou la session, puis complété.
- Un équipement nouveau est créé au statut **« À vérifier »** et apparaît dans **Parc → Postes à valider** (compteur dans le menu, alerte au tableau de bord) : *Mettre en service*, *Mettre en stock* ou *Supprimer*.
- Les numéros de série génériques (« To be filled by O.E.M. », « Default string »…) sont ignorés ; le poste est alors suivi par son nom.
- Désactivable dans *Paramètres → Application des postes*. Commande de contrôle sur un poste : `ParcDesk-Assistance.exe --inventaire`.

Options : `--test` (diagnostic en ligne de commande), `--inventaire` (affiche et envoie l'inventaire du poste), `--installer`, `--desinstaller`, `--signaler`, `--config <fichier>`. Journal du poste : `%LOCALAPPDATA%\ParcDesk\journal.log`.

Agents : messages au premier plan (« J'ai lu »), *Signaler un problème*, *Mes demandes*.
Superviseurs (fonction ou groupe AD autorisés, compte « Superviseur » de la plateforme) : *Diffuser un message*, *Messages diffusés*, *Tickets du site*, *Ticket pour un agent*. Un clic sur l'icône ouvre l'écran d'accueil.

Ciblage par activité / rôle : le champ « Identifiant (session / AD) » de la fiche Personne doit correspondre à la session Windows.

---

## Sécurité

- Accès limité au réseau local (règle de pare-feu `remoteip=localsubnet`), aucun service Internet.
- Mots de passe hachés (scrypt), 8 caractères minimum ; connexion en temps constant, 5 essais par 5 minutes et par poste.
- Sessions en cookie `HttpOnly` / `SameSite=Strict` (12 h), coupées au changement de rôle, de mot de passe ou à la désactivation.
- Protection CSRF (en-tête obligatoire sur toute écriture), CSP stricte sans script en ligne, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- Requêtes SQL paramétrées ; fichiers joints stockés sous un nom aléatoire et toujours servis en téléchargement.
- Première installation possible uniquement depuis le serveur lui-même.
- Application des postes : clé partagée (régénérable dans *Paramètres*), comptes superviseurs avec jeton de session séparé ; aucun accès web pour le rôle Superviseur.
- Service Windows sous le compte limité *Service réseau*.

Limites connues : la plateforme fonctionne en HTTP sur le réseau local (pas de chiffrement des échanges) ; la clé des postes est lisible sur chaque poste équipé. Pour un réseau partagé avec des tiers, placer la plateforme derrière un proxy HTTPS.

---

## Structure

```
server.js            serveur HTTP + API (Node.js, aucune dépendance)
lib/entities.js      définition des modules (champs, listes, relations)
lib/glpi.js          import des exports CSV de GLPI
lib/xlsx.js          génération des fichiers Excel
lib/csv.js           lecture CSV
public/              interface web (index.html, app.js, style.css) et portail /demande
agent/               application des postes compilée (ParcDesk-Assistance.exe)
desktop/             sources C# de ParcDesk-Assistance.exe, icône, build.sh (mono) / build.bat (csc de Windows)
demarrer.bat                   démarrage manuel (vérifie Node.js, propose l'ouverture du port)
ouvrir-acces-reseau.bat        règle de pare-feu « ParcDesk » (réseau local uniquement)
installer-demarrage-auto.bat   démarrage automatique avec le serveur (compte Service réseau)
```
