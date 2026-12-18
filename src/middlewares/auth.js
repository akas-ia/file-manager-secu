const jwt = require('jsonwebtoken');
const { readData } = require('../config/database');
const { signSession, shouldRefresh } = require('../config/session');

module.exports = function authMiddleware(req, res, next) {
    // 🔒 Le token est fourni UNIQUEMENT via l'en-tête Authorization (jamais dans l'URL)
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
        return res.status(401).json({ error: 'Accès non autorisé : Token manquant.', code: 'NO_TOKEN' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;

        // 🛡️ Un compte supprimé ou désactivé doit perdre l'accès immédiatement,
        // même si son token n'est pas encore expiré.
        const user = readData().users.find(u => u.id === decoded.id);
        if (!user || user.status !== 'APPROVED') {
            return res.status(401).json({ error: 'Session terminée : compte indisponible.', code: 'SESSION_REVOKED' });
        }

        // 🔑 Un changement de mot de passe incrémente la version de session :
        // tous les jetons émis avant l'opération deviennent invalides.
        if ((decoded.sv ?? 0) !== (user.sessionVersion ?? 0)) {
            return res.status(401).json({ error: 'Session révoquée : reconnectez-vous.', code: 'SESSION_REVOKED' });
        }

        // ⏱️ Timeout d'inactivité : chaque requête valide compte comme une activité.
        // On renouvelle le token quand la fenêtre est à moitié écoulée ; le frontend
        // récupère ce nouveau token via l'en-tête X-Session-Token.
        if (shouldRefresh(decoded)) {
            res.setHeader('X-Session-Token', signSession(user));
        }

        next();
    } catch (err) {
        // On distingue une expiration d'un token invalide pour que l'IHM puisse réagir.
        const expired = err.name === 'TokenExpiredError';
        return res.status(401).json({
            error: expired ? 'Votre session a expiré.' : 'Token invalide.',
            code: expired ? 'SESSION_EXPIRED' : 'INVALID_TOKEN'
        });
    }
};
