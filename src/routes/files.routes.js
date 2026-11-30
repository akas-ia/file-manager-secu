const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const auth = require('../middlewares/auth');
const upload = require('../utils/storage');
const { readData, logActivity } = require('../config/database');
const { hasPermission } = require('../utils/permissions');

// Dossier Racine = Le point de montage du NAS
const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');

// 🛡️ Fichiers système/sensibles à masquer et bloquer absolument
const SENSITIVE_FILES = ['users.json', '.env', '.git', '.ds_store', 'thumbs.db', 'node_modules', 'dockerfile', 'docker-compose.yml'];

// 🛡️ Un nom est sensible s'il est listé, s'il commence par "users.json"
// (backups users.json.bak / .bak.1 / .tmp) ou s'il s'agit d'un fichier caché (.xxx)
function isSensitiveName(name) {
    const lower = name.toLowerCase();
    return SENSITIVE_FILES.includes(lower) || lower.startsWith('users.json') || name.startsWith('.');
}

// ✏️ Seuls les fichiers texte peuvent être modifiés en ligne (et sous une taille raisonnable)
const EDITABLE_EXT = ['txt', 'md', 'markdown', 'csv', 'json', 'js', 'jsx', 'ts', 'tsx', 'html', 'htm',
    'css', 'scss', 'xml', 'yaml', 'yml', 'ini', 'log', 'py', 'java', 'c', 'cpp', 'sh', 'sql', 'vue', 'php', 'rb', 'go', 'rs'];
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

function isEditableName(name) {
    const ext = String(name).split('.').pop().toLowerCase();
    return EDITABLE_EXT.includes(ext);
}

function isInside(base, target) {
    const rel = path.relative(base, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isSensitive(p) {
    const parts = p.split(path.sep);
    return parts.some(part => isSensitiveName(part));
}

// 🔎 Résout un chemin utilisateur en chemin absolu sûr (dans UPLOADS_ROOT)
function resolveSafe(userPath) {
    const clean = (userPath || '').replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');
    const full = path.resolve(UPLOADS_ROOT, clean);
    return isInside(UPLOADS_ROOT, full) ? full : null;
}

function getFolderSize(dir) {
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    try {
        const files = fs.readdirSync(dir);
        for (const file of files) {
            const fullPath = path.join(dir, file);
            try {
                const stat = fs.statSync(fullPath);
                total += stat.isDirectory() ? getFolderSize(fullPath) : stat.size;
            } catch (err) {
                // Ignore files or directories that cannot be accessed/read
            }
        }
    } catch (err) {
        // Ignore folder read errors (e.g. EACCES)
    }
    return total;
}

// 1. Lister les fichiers
router.get('/browse', auth, (req, res) => {
    const targetDir = resolveSafe(req.query.path || '');

    if (!targetDir || !fs.existsSync(targetDir)) {
        return res.status(400).json({ error: 'Dossier introuvable.' });
    }

    let items = [];
    try {
        items = fs.readdirSync(targetDir)
            // 🛡️ Filtre : on masque les fichiers sensibles
            .filter(name => !isSensitiveName(name))
            .map(name => {
                try {
                    const stat = fs.statSync(path.join(targetDir, name));
                    return { name, size: stat.size, isDirectory: stat.isDirectory(), modified: stat.mtimeMs };
                } catch (err) {
                    return null; // Skip file if we can't read it
                }
            })
            .filter(item => item !== null);
    } catch (err) {
        return res.status(403).json({ error: 'Accès au dossier refusé.' });
    }

    const db = readData();
    const userData = db.users.find(u => u.id === req.user.id);

    res.json({
        items,
        parentPath: req.query.path ? (path.dirname(req.query.path) === '.' ? '' : path.dirname(req.query.path)) : null,
        usedBytes: getFolderSize(UPLOADS_ROOT),
        quotaBytes: (userData?.quotaMB || 2048) * 1024 * 1024
    });
});

// 2. Recherche récursive dans toute l'arborescence
router.get('/search', auth, (req, res) => {
    const q = (req.query.q || '').trim().toLowerCase();
    if (!q) return res.json({ items: [] });

    const results = [];
    const MAX_RESULTS = 200;

    function walk(dir, rel) {
        if (results.length >= MAX_RESULTS) return;
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (err) {
            return;
        }
        for (const entry of entries) {
            if (results.length >= MAX_RESULTS) break;
            if (isSensitiveName(entry.name)) continue;

            if (entry.name.toLowerCase().includes(q)) {
                const itemPath = rel ? `${rel}/${entry.name}` : entry.name;
                let size = 0;
                let modified = 0;
                try {
                    const stat = fs.statSync(path.join(dir, entry.name));
                    size = stat.size;
                    modified = stat.mtimeMs;
                } catch (err) { }
                results.push({ name: entry.name, size, modified, isDirectory: entry.isDirectory(), path: itemPath });
            }

            if (entry.isDirectory()) {
                walk(path.join(dir, entry.name), rel ? `${rel}/${entry.name}` : entry.name);
            }
        }
    }

    walk(UPLOADS_ROOT, '');
    res.json({ items: results });
});

// 2bis. Liste des dossiers (sélecteur de destination pour le déplacement)
router.get('/folders', auth, (req, res) => {
    const folders = [];

    function walk(dir, rel, level) {
        let entries;
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (err) {
            return;
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || isSensitiveName(entry.name)) continue;
            const folderPath = rel ? `${rel}/${entry.name}` : entry.name;
            folders.push({ path: folderPath, name: entry.name, level });
            walk(path.join(dir, entry.name), folderPath, level + 1);
        }
    }

    walk(UPLOADS_ROOT, '', 0);
    folders.sort((a, b) => a.path.localeCompare(b.path, 'fr'));
    res.json({ items: folders });
});

// 3. Téléverser
router.post('/upload', auth, upload.array('files'), (req, res) => {
    const files = req.files || [];
    logActivity(req, 'UPLOAD', `${files.length} fichier(s) dans ${req.body?.folderPath || 'la racine'}`);
    res.json({ message: 'Fichiers envoyés sur le NAS !' });
});

// 3. Créer un dossier
router.post('/folder', auth, (req, res) => {
    const { parentPath, folderName } = req.body;
    if (!folderName || typeof folderName !== 'string') {
        return res.status(400).json({ error: 'Nom de dossier invalide.' });
    }
    const parentDir = resolveSafe(parentPath);
    if (!parentDir) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }

    const safeName = folderName.replace(/[/\\\0]/g, '_').replace(/^[.]+$/, '');
    const target = path.resolve(parentDir, safeName);

    if (!isInside(UPLOADS_ROOT, target)) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }

    try {
        fs.mkdirSync(target, { recursive: true });
        logActivity(req, 'CREATE_FOLDER', safeName + (parentPath ? ` dans ${parentPath}` : ' à la racine'));
        res.json({ message: 'Dossier créé.' });
    } catch (err) {
        res.status(500).json({ error: 'Impossible de créer le dossier (erreur de permission).' });
    }
});

// 4. Renommer un fichier ou un dossier
router.put('/rename', auth, (req, res) => {
    const { itemPath, newName } = req.body;
    if (!itemPath || !newName || typeof newName !== 'string') {
        return res.status(400).json({ error: 'Paramètres invalides.' });
    }

    const safeName = newName.replace(/[/\\\0]/g, '_').trim();
    if (!safeName || safeName === '.' || safeName === '..') {
        return res.status(400).json({ error: 'Nom invalide.' });
    }

    const oldFull = resolveSafe(itemPath);
    if (!oldFull || !fs.existsSync(oldFull)) {
        return res.status(404).json({ error: 'Élément introuvable.' });
    }
    if (oldFull === UPLOADS_ROOT) {
        return res.status(403).json({ error: 'Impossible de renommer la racine.' });
    }
    // 🔒 Droit « Renommer / supprimer » (ou ancien droit dossiers pour un dossier)
    const isDir = fs.statSync(oldFull).isDirectory();
    if (!hasPermission(req, 'canModify', isDir)) {
        return res.status(403).json({ error: `Renommage refusé : vous n'avez pas le droit de renommer ce ${isDir ? 'dossier' : 'fichier'}.` });
    }
    // 🛡️ Interdire de renommer en fichier sensible (users.json, .env, ...)
    if (isSensitiveName(safeName)) {
        return res.status(403).json({ error: 'Ce nom est interdit.' });
    }

    const newFull = path.resolve(path.dirname(oldFull), safeName);
    if (!isInside(UPLOADS_ROOT, newFull)) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (fs.existsSync(newFull)) {
        return res.status(400).json({ error: 'Un élément porte déjà ce nom.' });
    }

    try {
        fs.renameSync(oldFull, newFull);
        logActivity(req, 'RENAME', `${itemPath} → ${safeName}`);
        res.json({ message: 'Élément renommé.' });
    } catch (err) {
        res.status(500).json({ error: 'Impossible de renommer l\'élément (erreur de permission).' });
    }
});

// 4bis. Déplacer un fichier ou un dossier vers un autre dossier
router.put('/move', auth, (req, res) => {
    const { itemPath, targetPath } = req.body || {};
    if (!itemPath || typeof itemPath !== 'string' || typeof targetPath !== 'string') {
        return res.status(400).json({ error: 'Paramètres invalides.' });
    }

    const oldFull = resolveSafe(itemPath);
    const targetFull = resolveSafe(targetPath);
    if (!oldFull || !targetFull) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (!fs.existsSync(oldFull)) {
        return res.status(404).json({ error: 'Élément introuvable.' });
    }
    if (!fs.existsSync(targetFull) || !fs.statSync(targetFull).isDirectory()) {
        return res.status(400).json({ error: 'Dossier de destination introuvable.' });
    }
    if (oldFull === UPLOADS_ROOT) {
        return res.status(403).json({ error: 'Impossible de déplacer la racine.' });
    }
    // 🛡️ Ni la source ni la destination ne doivent toucher un fichier système/sensible
    if (isSensitive(oldFull) || isSensitive(targetFull)) {
        return res.status(403).json({ error: 'Chemin interdit.' });
    }

    const sourceIsDir = fs.statSync(oldFull).isDirectory();
    // 🔒 Droit « Déplacement » (ou ancien droit dossiers pour un dossier)
    if (!hasPermission(req, 'canMove', sourceIsDir)) {
        return res.status(403).json({ error: `Déplacement refusé : vous n'avez pas le droit de déplacer ce ${sourceIsDir ? 'dossier' : 'fichier'}.` });
    }
    // 🛡️ Interdire de déplacer un dossier dans lui-même ou dans un de ses descendants
    if (sourceIsDir && isInside(oldFull, targetFull)) {
        return res.status(400).json({ error: 'Impossible de déplacer un dossier dans lui-même.' });
    }

    const newFull = path.resolve(targetFull, path.basename(oldFull));
    if (!isInside(UPLOADS_ROOT, newFull)) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (fs.existsSync(newFull)) {
        return res.status(400).json({ error: 'Un élément porte déjà ce nom dans le dossier cible.' });
    }

    try {
        fs.renameSync(oldFull, newFull);
        logActivity(req, 'MOVE', `${itemPath} → ${targetPath || 'racine'}`);
        res.json({ message: 'Élément déplacé.' });
    } catch (err) {
        res.status(500).json({ error: 'Impossible de déplacer l\'élément (erreur de permission).' });
    }
});

// 5. Télécharger / Aperçu
router.get('/download', auth, (req, res) => {
    const fullPath = resolveSafe(req.query.filePath);

    if (!fullPath || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return res.status(404).send('Fichier introuvable.');
    }

    // 🛡️ Bloquer les fichiers sensibles (users.json, .env, ...)
    if (isSensitive(fullPath)) {
        return res.status(403).send('Accès interdit.');
    }

    if (req.query.preview === 'true') {
        return res.sendFile(fullPath);
    }
    logActivity(req, 'DOWNLOAD', String(req.query.filePath || ''));
    res.download(fullPath);
});

// 5bis. Lire le contenu d'un fichier texte (éditeur en ligne)
router.get('/content', auth, (req, res) => {
    const filePath = req.query.filePath;
    const fullPath = resolveSafe(filePath);

    if (!fullPath) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (!hasPermission(req, 'canEdit')) {
        return res.status(403).json({ error: 'Édition refusée : vous n\'avez pas le droit de modifier le contenu des fichiers.' });
    }
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return res.status(404).json({ error: 'Fichier introuvable.' });
    }
    if (isSensitive(fullPath) || !isEditableName(path.basename(fullPath))) {
        return res.status(403).json({ error: 'Ce fichier ne peut pas être édité.' });
    }
    try {
        const stat = fs.statSync(fullPath);
        if (stat.size > MAX_EDIT_BYTES) {
            return res.status(400).json({ error: 'Fichier trop volumineux pour être édité (2 Mo max).' });
        }
        res.json({ content: fs.readFileSync(fullPath, 'utf8'), name: path.basename(fullPath), modified: stat.mtimeMs });
    } catch (err) {
        res.status(500).json({ error: 'Impossible de lire le fichier.' });
    }
});

// 5ter. Enregistrer les modifications de l'éditeur
router.put('/content', auth, (req, res) => {
    const { filePath, content } = req.body || {};
    if (!filePath || typeof content !== 'string') {
        return res.status(400).json({ error: 'Paramètres invalides.' });
    }
    const fullPath = resolveSafe(filePath);

    if (!fullPath) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (!hasPermission(req, 'canEdit')) {
        return res.status(403).json({ error: 'Édition refusée : vous n\'avez pas le droit de modifier le contenu des fichiers.' });
    }
    if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return res.status(404).json({ error: 'Fichier introuvable.' });
    }
    if (isSensitive(fullPath) || !isEditableName(path.basename(fullPath))) {
        return res.status(403).json({ error: 'Ce fichier ne peut pas être édité.' });
    }
    const size = Buffer.byteLength(content, 'utf8');
    if (size > MAX_EDIT_BYTES) {
        return res.status(400).json({ error: 'Contenu trop volumineux (2 Mo max).' });
    }

    try {
        const before = fs.statSync(fullPath).size;
        const db = readData();
        const userData = db.users.find(u => u.id === req.user.id);
        const quotaBytes = (userData?.quotaMB || 2048) * 1024 * 1024;
        if (getFolderSize(UPLOADS_ROOT) - before + size > quotaBytes) {
            return res.status(400).json({ error: 'Quota dépassé : réduisez le contenu avant d’enregistrer.' });
        }
        fs.writeFileSync(fullPath, content, 'utf8');
        logActivity(req, 'EDIT', String(filePath));
        res.json({ message: 'Fichier enregistré.', modified: fs.statSync(fullPath).mtimeMs });
    } catch (err) {
        res.status(500).json({ error: 'Impossible d\'enregistrer le fichier.' });
    }
});

// 5. Supprimer
router.delete('/', auth, (req, res) => {
    const fullPath = resolveSafe(req.body?.itemPath);

    if (!fullPath) {
        return res.status(400).json({ error: 'Chemin interdit.' });
    }
    if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Élément introuvable.' });
    }
    if (fullPath === UPLOADS_ROOT) {
        return res.status(403).json({ error: 'Impossible de supprimer la racine.' });
    }
    // 🔒 Droit « Renommer / supprimer » (ou ancien droit dossiers pour un dossier)
    const isDir = fs.statSync(fullPath).isDirectory();
    if (!hasPermission(req, 'canModify', isDir)) {
        return res.status(403).json({ error: `Suppression refusée : vous n'avez pas le droit de supprimer ce ${isDir ? 'dossier' : 'fichier'}.` });
    }

    try {
        fs.rmSync(fullPath, { recursive: true, force: true });
        logActivity(req, 'DELETE', String(req.body?.itemPath || ''));
        return res.json({ message: 'Élément supprimé.' });
    } catch (err) {
        return res.status(500).json({ error: 'Impossible de supprimer l\'élément (erreur de permission).' });
    }
});

module.exports = router;
