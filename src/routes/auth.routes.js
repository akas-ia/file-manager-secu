const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const { readData, saveData, logActivity, DEFAULT_PERMISSIONS } = require('../config/database');
const { publicUser } = require('../utils/permissions');
const { notifyRegistration, notifyPasswordResetRequest } = require('../utils/notify');
const { signSession } = require('../config/session');
const logger = require('../utils/logger');

const PASSWORD_RESET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours

function safeLog(value) {
    return String(value || '').replace(/[\r\n\t]/g, ' ').slice(0, 64);
}
function requestIp(req) {
    return safeLog(req.ip || req.socket?.remoteAddress || '-');
}

// Inscription
router.post('/register', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Identifiants incomplets.' });

    // 🛡️ Validation du nom d'utilisateur
    const cleanUsername = String(username).trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleanUsername)) {
        return res.status(400).json({ error: 'Nom d\'utilisateur invalide (3 à 32 caractères : lettres, chiffres, _ . -).' });
    }
    // 🛡️ Validation du mot de passe (minimum 8 caractères)
    if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    }

    const db = readData();
    if (!db.settings.allowPublicRegister) {
        return res.status(403).json({ error: 'Les inscriptions sont actuellement fermées.' });
    }

    if (db.users.find(u => u.username.toLowerCase() === cleanUsername.toLowerCase())) {
        return res.status(400).json({ error: 'Cet utilisateur existe déjà.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const isFirstUser = db.users.length === 0;

    const newUser = {
        id: Date.now().toString(),
        username: cleanUsername,
        password: hashedPassword,
        role: isFirstUser ? 'ADMIN' : 'USER',
        status: (isFirstUser || !db.settings.requireAdminApproval) ? 'APPROVED' : 'PENDING',
        quotaMB: 2048, // 2 Go
        ...DEFAULT_PERMISSIONS
    };

    db.users.push(newUser);
    saveData(db);
    logActivity({ user: { id: newUser.id, username: newUser.username } }, 'REGISTER', cleanUsername);

    // 🔔 Notification admin (fire-and-forget) : Teams peut être absent ou en panne
    // sans faire échouer l'inscription. Le mot de passe n'est jamais transmis.
    void notifyRegistration({
        username: newUser.username,
        role: newUser.role,
        status: newUser.status
    });

    // Créer le dossier racine de l'utilisateur
    //fs.mkdirSync(path.join(__dirname, '../../uploads', username), { recursive: true });

    const msg = newUser.status === 'PENDING'
        ? 'Compte créé. En attente d\'approbation par l\'administrateur.'
        : 'Compte créé avec succès !';

    res.json({ message: msg });
});

// 🔑 Demande de réinitialisation : l'utilisateur propose un nouveau mot de passe,
// l'administrateur doit l'approuver. Seul le hash bcrypt est stocké.
router.post('/password-reset/request', async (req, res) => {
    const { username, newPassword } = req.body || {};
    const cleanUsername = String(username || '').trim();

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleanUsername) || typeof newPassword !== 'string' || newPassword.length < 8) {
        return res.status(400).json({ error: 'Identifiant ou mot de passe invalide (8 caractères minimum).' });
    }

    const db = readData();
    const user = db.users.find(u => u.username.toLowerCase() === cleanUsername.toLowerCase());
    const genericMessage = 'Si ce compte existe, la demande a été transmise à l’administrateur.';

    // 🛡️ Réponse identique si le compte n'existe pas (évite l'énumération des comptes).
    if (!user) return res.json({ message: genericMessage });

    const now = Date.now();
    // 🧭 Contexte technique pour l'admin : utile pour recouper, mais ne prouve
    // jamais à lui seul l'identité du demandeur.
    const requestIp = String(req.ip || req.socket?.remoteAddress || '').slice(0, 64);
    const requestUserAgent = String(req.headers['user-agent'] || '').slice(0, 250);

    user.passwordResetRequest = {
        passwordHash: await bcrypt.hash(newPassword, 10),
        requestedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + PASSWORD_RESET_TTL_MS).toISOString(),
        ip: requestIp,
        userAgent: requestUserAgent
    };

    saveData(db);
    logActivity({ user: { id: user.id, username: user.username } }, 'PASSWORD_REQUEST',
        `${user.username} (IP ${requestIp || 'inconnue'})`);

    // 🔔 Notification admin (fire-and-forget), sans mot de passe ni hash.
    void notifyPasswordResetRequest(
        { username: user.username, role: user.role },
        { request: user.passwordResetRequest }
    );

    res.json({ message: genericMessage });
});

// Connexion
router.post('/login', async (req, res) => {
    const { username, password } = req.body;
    const db = readData();
    const cleanLogin = String(username || '').trim();
    const ip = requestIp(req);

    if (!cleanLogin || typeof password !== 'string') {
        return res.status(400).json({ error: 'Identifiant ou mot de passe incorrect.' });
    }

    const user = db.users.find(u => u.username.toLowerCase() === cleanLogin.toLowerCase());
    if (!user) {
        logger.warn(`Échec de connexion : compte inconnu user=${safeLog(cleanLogin)} ip=${ip}`);
        return res.status(400).json({ error: 'Identifiant ou mot de passe incorrect.' });
    }

    if (user.status !== 'APPROVED') {
        logger.warn(`Échec de connexion : compte non approuvé user=${safeLog(cleanLogin)} ip=${ip}`);
        return res.status(403).json({ error: 'Votre compte est en attente d\'approbation ou désactivé.' });
    }

    const validPass = await bcrypt.compare(password, user.password);
    if (!validPass) {
        logger.warn(`Échec de connexion : mot de passe incorrect user=${safeLog(cleanLogin)} ip=${ip}`);
        return res.status(400).json({ error: 'Identifiant ou mot de passe incorrect.' });
    }

    // Durée de vie = timeout d'inactivité configurable (4 h par défaut).
    const token = signSession(user);

    logActivity({ user: { id: user.id, username: user.username } }, 'LOGIN', user.username);
    logger.info(`Connexion réussie user=${safeLog(user.username)} ip=${ip}`);

    res.json({
        token,
        user: publicUser(user)
    });
});

module.exports = router;