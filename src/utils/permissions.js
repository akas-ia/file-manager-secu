const { readData } = require('../config/database');

// 👤 Version publique d'un utilisateur (jamais le mot de passe)
function publicUser(u) {
    return {
        id: u.id,
        username: u.username,
        role: u.role,
        status: u.status,
        quotaMB: u.quotaMB || 2048,
        canManageDirs: !!u.canManageDirs,
        canEdit: u.canEdit !== false,
        canModify: u.canModify !== false,
        canMove: u.canMove !== false
    };
}

// 🔒 Vérifie un droit en base (et non dans le token) pour qu'il prenne effet immédiatement.
// L'administrateur est toujours autorisé ; l'ancien droit « Dossiers » reste compatible.
function hasPermission(req, key, isDir = false) {
    if (req.user?.role === 'ADMIN') return true;

    const db = readData();
    const u = db.users.find(x => x.id === req.user?.id);
    if (!u || u.status !== 'APPROVED') return false;

    if (u[key] === true) return true;
    if (isDir && u.canManageDirs === true && (key === 'canModify' || key === 'canMove')) return true;
    return false;
}

module.exports = { publicUser, hasPermission };
