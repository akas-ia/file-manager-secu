const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const auth = require('../middlewares/auth');
const admin = require('../middlewares/admin');
const { readData, saveData, logActivity, DEFAULT_PERMISSIONS } = require('../config/database');
const { signSession } = require('../config/session');

router.use(auth, admin);

const ALLOWED_STATUSES = ['APPROVED', 'PENDING', 'DISABLED'];
const ALLOWED_SETTINGS = ['allowPublicRegister', 'requireAdminApproval'];
const ALLOWED_ROLES = ['USER', 'ADMIN'];
const ALLOWED_PERMISSIONS = Object.keys(DEFAULT_PERMISSIONS);

// Paramètres
router.get('/settings', (req, res) => res.json(readData().settings));
router.post('/settings', (req, res) => {
    const db = readData();
    // 🛡️ On ne met à jour que les clés connues
    for (const key of ALLOWED_SETTINGS) {
        if (typeof req.body[key] === 'boolean') {
            db.settings[key] = req.body[key];
        }
    }
    saveData(db);
    logActivity(req, 'SETTINGS', Object.keys(req.body).filter(k => ALLOWED_SETTINGS.includes(k)).join(', '));
    res.json({ message: 'Paramètres mis à jour.' });
});

// 📝 Journal d'activité (admin uniquement)
router.get('/activity', (req, res) => {
    const activity = readData().activity || [];
    res.json(activity);
});

router.delete('/activity', (req, res) => {
    const db = readData();
    db.activity = [];
    saveData(db);
    logActivity(req, 'ACTIVITY_CLEAR', 'Journal effacé');
    res.json({ message: 'Journal effacé.' });
});

// Gestion Utilisateurs
router.get('/users', (req, res) => {
    const db = readData();
    // 🛡️ Ne jamais exposer les hashes (mot de passe actuel ou demande en attente).
    res.json(db.users.map(({ password, passwordResetRequest, ...u }) => u));
});

// 🔑 Demandes de réinitialisation en attente (métadonnées uniquement, jamais le hash)
router.get('/password-requests', (req, res) => {
    const db = readData();
    const now = Date.now();
    const requests = db.users
        .filter(u => u.passwordResetRequest)
        .map(u => ({
            userId: u.id,
            username: u.username,
            role: u.role,
            status: u.status,
            requestedAt: u.passwordResetRequest.requestedAt,
            expiresAt: u.passwordResetRequest.expiresAt,
            ip: u.passwordResetRequest.ip || null,
            userAgent: u.passwordResetRequest.userAgent || null,
            expired: !u.passwordResetRequest.expiresAt || Date.parse(u.passwordResetRequest.expiresAt) <= now
        }));
    res.json(requests);
});

// ✅ Approuver une demande : le hash proposé devient le mot de passe actif
router.post('/password-requests/:id/approve', (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user || !user.passwordResetRequest?.passwordHash) {
        return res.status(404).json({ error: 'Demande introuvable.' });
    }

    const reset = user.passwordResetRequest;
    if (!reset.expiresAt || Date.parse(reset.expiresAt) <= Date.now()) {
        delete user.passwordResetRequest;
        saveData(db);
        logActivity(req, 'PASSWORD_REQUEST_EXPIRED', user.username);
        return res.status(400).json({ error: 'Cette demande a expiré. L’utilisateur doit en créer une nouvelle.' });
    }

    user.password = reset.passwordHash;
    delete user.passwordResetRequest;
    user.sessionVersion = (user.sessionVersion || 0) + 1; // révoque les sessions existantes
    saveData(db);
    logActivity(req, 'USER_PASSWORD', `${user.username} (demande approuvée)`);
    const response = { message: 'Demande approuvée. L’utilisateur peut se connecter avec son nouveau mot de passe.' };
    // Si l'administrateur approuve sa propre demande, on lui renvoie un jeton valide.
    if (user.id === req.user.id) response.token = signSession(user);
    res.json(response);
});

// ❌ Refuser une demande sans modifier le mot de passe actuel
router.delete('/password-requests/:id', (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user || !user.passwordResetRequest) {
        return res.status(404).json({ error: 'Demande introuvable.' });
    }

    delete user.passwordResetRequest;
    saveData(db);
    logActivity(req, 'PASSWORD_REQUEST_REJECTED', user.username);
    res.json({ message: 'Demande refusée. Le mot de passe actuel reste inchangé.' });
});

// Créer un utilisateur (directement approuvé, rôle et quota au choix)
router.post('/users', async (req, res) => {
    const { username, password, role, quotaMB, ...rawPermissions } = req.body;

    if (!username || !password) return res.status(400).json({ error: 'Identifiants incomplets.' });

    const cleanUsername = String(username).trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleanUsername)) {
        return res.status(400).json({ error: 'Nom d\'utilisateur invalide (3 à 32 caractères : lettres, chiffres, _ . -).' });
    }
    if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    }

    const newRole = ALLOWED_ROLES.includes(role) ? role : 'USER';
    let newQuota = parseInt(quotaMB, 10);
    if (!Number.isInteger(newQuota) || newQuota <= 0) {
        newQuota = 2048; // 2 Go
    }
    const permissions = {};
    for (const key of ALLOWED_PERMISSIONS) {
        permissions[key] = typeof rawPermissions[key] === 'boolean'
            ? rawPermissions[key]
            : DEFAULT_PERMISSIONS[key];
    }

    const db = readData();
    if (db.users.find(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
        return res.status(400).json({ error: 'Cet utilisateur existe déjà.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = {
        id: Date.now().toString(),
        username: cleanUsername,
        password: hashedPassword,
        role: newRole,
        status: 'APPROVED',
        quotaMB: newQuota,
        ...permissions
    };

    db.users.push(newUser);
    saveData(db);
    logActivity(req, 'USER_CREATE', `${cleanUsername} (${newRole})`);

    res.json({ message: 'Utilisateur créé avec succès.' });
});

// 🔒 Droits accordés/retirés par l'administrateur (édition, renommage/suppression, déplacement, dossiers)
router.put('/users/:id/permissions', (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    const perm = req.body;
    for (const key of ALLOWED_PERMISSIONS) {
        if (typeof perm[key] === 'boolean') {
            user[key] = perm[key];
        }
    }

    saveData(db);
    logActivity(req, 'PERMISSIONS', `${user.username} : ${ALLOWED_PERMISSIONS.map(k => `${k}=${!!user[k]}`).join(', ')}`);
    res.json({ message: 'Droits mis à jour.' });
});

router.put('/users/:id/status', (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    const newStatus = req.body.status;
    if (!ALLOWED_STATUSES.includes(newStatus)) {
        return res.status(400).json({ error: 'Statut invalide.' });
    }

    // 🛡️ Un administrateur ne peut pas se désactiver lui-même
    if (user.id === req.user.id && newStatus !== 'APPROVED') {
        return res.status(400).json({ error: 'Impossible de modifier son propre statut.' });
    }

    // 🛡️ Impossible de désactiver le dernier administrateur actif
    const activeAdmins = db.users.filter(u => u.role === 'ADMIN' && u.status === 'APPROVED');
    if (user.role === 'ADMIN' && user.status === 'APPROVED' && newStatus !== 'APPROVED' && activeAdmins.length <= 1) {
        return res.status(400).json({ error: 'Impossible de désactiver le dernier administrateur.' });
    }

    user.status = newStatus;
    saveData(db);
    logActivity(req, 'USER_STATUS', `${user.username} → ${newStatus}`);
    res.json({ message: 'Statut mis à jour.' });
});

// Réinitialiser le mot de passe d'un utilisateur
router.put('/users/:id/password', async (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    const newPassword = req.body.password;
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    }

    user.password = await bcrypt.hash(newPassword, 10);
    delete user.passwordResetRequest; // une demande en attente devient obsolète
    user.sessionVersion = (user.sessionVersion || 0) + 1; // révoque les sessions existantes
    saveData(db);
    logActivity(req, 'USER_PASSWORD', user.username);
    const response = { message: 'Mot de passe réinitialisé avec succès.' };
    // Si l'administrateur réinitialise son propre mot de passe, on lui renvoie un jeton valide.
    if (user.id === req.user.id) response.token = signSession(user);
    res.json(response);
});

router.delete('/users/:id', (req, res) => {
    const db = readData();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable.' });

    // 🛡️ Un administrateur ne peut pas se supprimer lui-même
    if (user.id === req.user.id) {
        return res.status(400).json({ error: 'Impossible de supprimer son propre compte.' });
    }

    // 🛡️ Impossible de supprimer le dernier administrateur actif
    const activeAdmins = db.users.filter(u => u.role === 'ADMIN' && u.status === 'APPROVED');
    if (user.role === 'ADMIN' && user.status === 'APPROVED' && activeAdmins.length <= 1) {
        return res.status(400).json({ error: 'Impossible de supprimer le dernier administrateur.' });
    }

    db.users = db.users.filter(u => u.id !== req.params.id);
    saveData(db);
    logActivity(req, 'USER_DELETE', user.username);
    res.json({ message: 'Utilisateur supprimé.' });
});

module.exports = router;
