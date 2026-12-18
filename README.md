# ☁️ fileManager

**fileManager** est une application web moderne et élégante d'exploration et de gestion de fichiers en nuage (type Google Drive / Nextcloud). Elle offre une interface réactive, un thème sombre/clair avec fort contraste, un système de gestion des utilisateurs avec panneau d'administration et des aperçus en ligne.

---

## ✨ Fonctionnalités Principales

### 📁 Gestion de fichiers & dossiers
- **Explorateur intuitif :** Navigation par dossiers avec fil d'Ariane (*breadcrumb*).
- **Téléversement & Drag & Drop :** Importation de fichiers simples ou multiples par glisser-déposer.
- **Aperçu multimédia :** Visualisation directe dans le navigateur pour les images, vidéos, fichiers PDF, code et texte brut.
- **Téléchargement & Suppression :** Récupération et nettoyage des fichiers en un clic.
- **Renommage & Déplacement :** Actions en un clic ou par glisser-déposer d'un élément sur un dossier, avec confirmation de la destination avant tout déplacement.
- **Tri & filtres :** Tri par nom, taille ou date de modification ; filtre par type (images, documents, médias, code…).
- **Éditeur en ligne :** Modification directe des fichiers texte (2 Mo maximum).
- **Recherche instantanée :** Filtrage dynamique des fichiers et dossiers par nom.
- **Badges colorés :** Identification visuelle par types de fichiers (Images, PDF, Code, Médias, Dossiers).

### 👥 Authentification & Utilisateurs
- Connexion / Inscription sécurisée via API REST (JWT).
- **Timeout d'inactivité :** 4 heures par défaut, configurable via `SESSION_IDLE_MINUTES` au démarrage. Toute activité prolonge la session ; à l'expiration, l'interface se déconnecte automatiquement.
- Déconnexion automatique de l'interface à l'expiration du token ou si le compte est désactivé, avec message sur l'écran de connexion.
- Changement de mot de passe sécurisé depuis l'interface utilisateur.
- **Mot de passe oublié avec approbation admin :** l'utilisateur propose un nouveau mot de passe depuis l'écran de connexion ; la demande apparaît dans l'administration et doit être approuvée ou refusée. Seul un hash bcrypt est stocké, jamais le mot de passe en clair.
- **Vérification manuelle obligatoire :** avant d'approuver, l'administrateur doit contacter l'utilisateur par un canal déjà connu (téléphone, Teams interne, en personne). L'IP et le navigateur sont affichés à titre indicatif et ne prouvent pas l'identité. Un avertissement et une confirmation explicite sont présentés dans l'interface.
- **Révocation des sessions :** toute réinitialisation ou modification de mot de passe invalide immédiatement les jetons existants du compte concerné ; l'utilisateur à l'origine du changement reçoit automatiquement un nouveau jeton.
- **Notifications admin Teams :** à chaque inscription, un message indique l'utilisateur, son rôle et le statut du compte (`APPROVED` ou `PENDING`). À chaque demande de réinitialisation, un message indique l'utilisateur, les dates, l'IP et le navigateur, avec un rappel de vérification d'identité. Aucun mot de passe ni hash n'est transmis.
- Gestion du quota de stockage avec barre de progression en dégradé.

### 🛡️ Panneau d'Administration (Rôle ADMIN)
- **Gestion des accès :** Validation ou refus manuel des nouveaux comptes.
- **Demandes de réinitialisation :** Approbation ou refus après vérification manuelle de l'identité, avec contexte technique (IP, navigateur) et confirmation obligatoire.
- **Paramètres système :** Activation/Désactivation des inscriptions publiques.
- **Gestion des comptes :** Modification des rôles, suspension ou suppression d'utilisateurs.
- **Droits par utilisateur :** Cases à cocher pour accorder/retirer l'édition du contenu, le renommage/suppression et le déplacement de fichiers/dossiers. L'administrateur est toujours autorisé ; l'ancien droit « Dossiers » reste compatible.
- **Suivi du stockage :** Visualisation de l'espace mémoire consommé par chaque utilisateur.
- **Journal d'activité :** Historique filtrable des connexions et des actions sur les fichiers et les comptes.
- **Logs applicatifs persistants :** `logs/app.log` consigne le démarrage, les avertissements, les erreurs, les échecs de connexion (identifiant et IP, jamais le mot de passe) et chaque requête API (méthode, chemin, statut, durée, IP). Rotation automatique en `app.log.1`, `app.log.2`, `app.log.3` (2 Mo max par fichier). Le dossier peut être personnalisé avec `LOGS_DIR` (par défaut `./logs`). Aucun mot de passe ni token n'est journalisé.

### 🎨 Design & Ergonomie
- **Thème Sombre / Clair :** Basculement dynamique adapté aux préférences de l'utilisateur.
- **Haute Lisibilité :** Contrastes renforcés et typographie soignée.
- **Design Responsive :** Adapté aux écrans mobiles, tablettes et ordinateurs.

---

## 🛠️ Stack Technique

- **Frontend :** HTML5, Tailwind CSS (via CDN), JavaScript Vanilla (ES6+), Lucide Icons.
- **Backend (Recommandé) :** Node.js / Express.js ou tout serveur compatible REST API.
- **Stockage & BDD :** Système de fichiers local / S3, SQLite ou PostgreSQL / MongoDB.

---

## 🚀 Installation et Démarrage

### 1. Prérequis
- [Node.js](https://nodejs.org/) (version 18 ou supérieure)
- Un gestionnaire de paquets (`npm` ou `yarn`)

### 2. Cloner le projet
```bash
git clone https://github.com/akasdevops/file-manager-secu.git
cd file-manager-secu
```

### 3. Installer les dépendances
```bash
npm install
```

### 4. Structure des dossiers
```text
fileManager/
├── public/
│   └── index.html       # Interface principale (Frontend)
├── src/
│   ├── config/          # Base chiffrée, session JWT
│   ├── middlewares/     # Authentification JWT, vérification des rôles
│   ├── routes/          # Routes API (auth, files, admin, user)
│   ├── utils/           # Logs, notifications, permissions, stockage
│   └── server.js        # Point d'entrée de l'application Express
├── logs/                # Logs applicatifs persistants
├── uploads/             # Dossier de stockage des fichiers utilisateur
├── data/                # Données chiffrées et sauvegardes
├── .env                 # Variables d'environnement
├── package.json
└── README.md
```

### 5. Démarrer le serveur
```bash
npm start
# ou en mode développement
npm run dev
```

Rendez-vous ensuite sur `http://localhost:8080` (ou sur le port défini par `PORT` dans `.env`).

### 6. Configuration (`.env`)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `8080` | Port d'écoute du serveur. |
| `LOGS_DIR` | `./logs` | Dossier des logs applicatifs persistants. |
| `SESSION_IDLE_MINUTES` | `240` | Timeout d'inactivité en minutes (240 = 4 h). |
| `JWT_SECRET` | — | Secret de signature des tokens (obligatoire). |
| `DB_SECRET` | — | Secret de chiffrement de la base `data/users.json`. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | — | Compte administrateur initial. |
| `ALLOW_PUBLIC_REGISTER` | `true` | Autorise l'inscription publique. |
| `REQUIRE_ADMIN_APPROVAL` | `false` | Validation manuelle des nouveaux comptes. |
| `TEAMS_WEBHOOK_URL` | — | Webhook Teams pour notifier l'admin à chaque inscription (vide = désactivé). |
| `TEAMS_NOTIFY_TIMEOUT_MS` | `5000` | Délai maximum d'envoi de la notification, en millisecondes. |

La durée d'inactivité peut aussi être surchargée au lancement sans modifier le fichier :

```bash
SESSION_IDLE_MINUTES=60 node src/server.js
```

Le token est renouvelé automatiquement tant que l'utilisateur est actif (requêtes API et interactions dans l'interface). Passé le délai sans activité, la session expire côté serveur et l'IHM revient à l'écran de connexion.

### 🔔 Notification Teams des inscriptions

1. Dans Teams, créer un **flux entrant** (Connecteur Incoming Webhook) ou un workflow Power Automate « *When a Teams webhook request is received* » dans le canal de votre choix.
2. Copier l'URL générée dans `TEAMS_WEBHOOK_URL` (dans `.env`, ou mieux, dans un Secret d'environnement en production).
3. Redémarrer l'application.

Chaque inscription envoie une carte Adaptive avec le nom d'utilisateur, le rôle, le statut du compte et la date. L'envoi est **non bloquant** : si le webhook est absent, invalide ou momentanément indisponible, l'inscription réussit quand même et un avertissement sans URL est journalisé côté serveur.

---

## 🔌 Documentation des Endpoints API

### 🔑 Authentification (`/api/auth`)
- `POST /api/auth/register` : Créer un nouveau compte.
- `POST /api/auth/login` : Se connecter et obtenir un token JWT.
- `POST /api/auth/password-reset/request` : Demander une réinitialisation de mot de passe (`username`, `newPassword`) ; la demande doit être approuvée par un administrateur.

### 📂 Fichiers (`/api/files`)
- `GET /api/files/browse?path=` : Lister les fichiers et dossiers du chemin spécifié.
- `POST /api/files/upload` : Téléverser un ou plusieurs fichiers.
- `POST /api/files/folder` : Créer un nouveau dossier.
- `GET /api/files/folders` : Lister les dossiers (sélecteur de destination).
- `PUT /api/files/move` : Déplacer un fichier ou un dossier (`itemPath`, `targetPath`).
- `GET /api/files/download?filePath=&preview=` : Télécharger ou prévisualiser un fichier.
- `GET /api/files/content?filePath=` : Lire un fichier texte pour l'éditeur en ligne.
- `PUT /api/files/content` : Enregistrer les modifications (`filePath`, `content`).
- `DELETE /api/files` : Supprimer un fichier ou un dossier.

### ⚙️ Administration (`/api/admin`)
- `GET /api/admin/settings` : Récupérer les paramètres système.
- `POST /api/admin/settings` : Mettre à jour les paramètres système.
- `GET /api/admin/users` : Lister tous les utilisateurs enregistrés (sans aucun hash).
- `GET /api/admin/password-requests` : Lister les demandes de réinitialisation en attente.
- `POST /api/admin/password-requests/:id/approve` : Approuver une demande et activer le nouveau mot de passe.
- `DELETE /api/admin/password-requests/:id` : Refuser une demande sans modifier le mot de passe.
- `POST /api/admin/users` : Créer un compte (avec ses droits : `canManageDirs`, `canEdit`, `canModify`, `canMove`).
- `PUT /api/admin/users/:id/permissions` : Accorder/retirer un droit (`canManageDirs`, `canEdit`, `canModify`, `canMove`).
- `PUT /api/admin/users/:id/status` : Approuver ou désactiver un utilisateur.
- `DELETE /api/admin/users/:id` : Supprimer un utilisateur.
- `GET /api/admin/activity` : Consulter le journal d'activité.
- `DELETE /api/admin/activity` : Effacer le journal d'activité.

### 👤 Utilisateur (`/api/user`)
- `GET /api/user/me` : Récupérer la session courante (droits et quota à jour).
- `POST /api/user/change-password` : Modifier son mot de passe.

---

## 📝 Licence

Ce projet est sous licence **MIT**. Vous êtes libre de le modifier et de le distribuer.
