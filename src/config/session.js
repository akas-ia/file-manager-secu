const jwt = require('jsonwebtoken');

// ⏱️ Timeout d'inactivité (minutes). Lu au démarrage : SESSION_IDLE_MINUTES=240 => 4 h.
function positiveInt(value, fallback) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}

const IDLE_MINUTES = positiveInt(process.env.SESSION_IDLE_MINUTES, 240);
const TTL_SECONDS = IDLE_MINUTES * 60;

// On renouvelle quand il reste moins de la moitié de la fenêtre d'inactivité.
const REFRESH_BEFORE_SECONDS = Math.max(30, Math.floor(TTL_SECONDS / 2));

function signSession(user) {
    return jwt.sign(
        {
            id: user.id,
            username: user.username,
            role: user.role,
            canManageDirs: !!user.canManageDirs,
            sv: user.sessionVersion || 0
        },
        process.env.JWT_SECRET,
        { expiresIn: TTL_SECONDS }
    );
}

function shouldRefresh(decoded) {
    if (!decoded || !decoded.exp) return false;
    const remaining = decoded.exp - Math.floor(Date.now() / 1000);
    return remaining > 0 && remaining <= REFRESH_BEFORE_SECONDS;
}

module.exports = { IDLE_MINUTES, TTL_SECONDS, REFRESH_BEFORE_SECONDS, signSession, shouldRefresh };
