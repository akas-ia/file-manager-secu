// 🔔 Notifications Teams (webhook entrant) — non bloquantes pour l'application.
// Aucune dépendance supplémentaire : utilisation de fetch (Node 18+).

const DEFAULT_TIMEOUT_MS = 5000;
const warned = new Set();

function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    console.warn(`⚠️ ${message}`);
}

// 🛡️ Les erreurs réseau peuvent contenir l'URL du webhook : on la masque toujours.
function safeError(err) {
    return String(err?.message || err?.name || 'erreur inconnue')
        .replace(/https?:\/\/\S+/gi, '[URL masquée]');
}

function getWebhookUrl() {
    const raw = process.env.TEAMS_WEBHOOK_URL;
    if (!raw || !raw.trim()) {
        warnOnce('missing-url', 'TEAMS_WEBHOOK_URL absent : notifications Teams désactivées.');
        return null;
    }

    try {
        const url = new URL(raw.trim());
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new Error('Protocole invalide');
        }
        return url.toString();
    } catch {
        warnOnce('invalid-url', 'TEAMS_WEBHOOK_URL invalide : notifications désactivées.');
        return null;
    }
}

async function sendTeamsMessage(payload) {
    const webhook = getWebhookUrl();
    if (!webhook) return false;

    const timeoutMs = Number(process.env.TEAMS_NOTIFY_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

    try {
        const response = await fetch(webhook, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs)
        });

        if (!response.ok) {
            warnOnce(`http-${response.status}`, `Notification Teams refusée (HTTP ${response.status}).`);
            return false;
        }
        return true;
    } catch (err) {
        warnOnce('fetch-error', `Notification Teams indisponible : ${safeError(err)}`);
        return false;
    }
}

// 📢 Prévient l'administrateur à chaque inscription, avec le statut du compte.
// Le mot de passe n'est jamais transmis. Le retour peut être ignoré : une panne
// Teams ne doit jamais empêcher la création du compte.
function notifyRegistration(user, options = {}) {
    if (!user || !user.username) return Promise.resolve(false);

    const status = options.status || user.status;
    const statusLabel = status === 'APPROVED'
        ? 'APPROVED — approuvé automatiquement'
        : status === 'PENDING'
            ? 'PENDING — en attente d\'approbation'
            : String(status);

    const payload = {
        type: 'message',
        summary: 'Nouvelle inscription fileManager',
        attachments: [{
            contentType: 'application/vnd.microsoft.card.adaptive',
            contentUrl: null,
            content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.4',
                body: [
                    {
                        type: 'TextBlock',
                        text: '🆕 Nouvelle inscription — fileManager',
                        weight: 'Bolder',
                        size: 'Medium',
                        color: 'Accent',
                        wrap: true
                    },
                    {
                        type: 'FactSet',
                        facts: [
                            { title: 'Utilisateur', value: String(user.username) },
                            { title: 'Rôle', value: user.role === 'ADMIN' ? 'Administrateur' : 'Utilisateur' },
                            { title: 'Statut', value: statusLabel }
                        ]
                    },
                    {
                        type: 'TextBlock',
                        text: `Date : ${new Date().toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}`,
                        isSubtle: true,
                        wrap: true
                    }
                ]
            }
        }]
    };

    return sendTeamsMessage(payload);
}

// 🔑 Prévient l'administrateur qu'une demande de réinitialisation attend une
// vérification d'identité. Aucun mot de passe ni hash n'est transmis.
// Le contexte technique (IP, navigateur) aide l'admin mais ne prouve pas l'identité.
function notifyPasswordResetRequest(user, options = {}) {
    if (!user || !user.username) return Promise.resolve(false);

    const reset = options.request || user.passwordResetRequest || {};
    const formatDate = value => {
        const date = value ? new Date(value) : new Date();
        return isNaN(date.getTime())
            ? 'inconnue'
            : date.toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });
    };
    const userAgent = String(reset.userAgent || 'inconnu').slice(0, 180);
    const ip = String(reset.ip || 'inconnue').slice(0, 64);

    const payload = {
        type: 'message',
        summary: 'Demande de réinitialisation de mot de passe — fileManager',
        attachments: [{
            contentType: 'application/vnd.microsoft.card.adaptive',
            contentUrl: null,
            content: {
                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                type: 'AdaptiveCard',
                version: '1.4',
                body: [
                    {
                        type: 'TextBlock',
                        text: '🔑 Demande de réinitialisation — fileManager',
                        weight: 'Bolder',
                        size: 'Medium',
                        color: 'Warning',
                        wrap: true
                    },
                    {
                        type: 'TextBlock',
                        text: '⚠️ Vérifiez l’identité par un canal déjà connu (téléphone, Teams interne, en personne) avant d’approuver. Ne validez jamais sur simple demande entrante.',
                        weight: 'Bolder',
                        color: 'Attention',
                        wrap: true
                    },
                    {
                        type: 'FactSet',
                        facts: [
                            { title: 'Utilisateur', value: String(user.username) },
                            { title: 'Rôle', value: user.role === 'ADMIN' ? 'Administrateur' : 'Utilisateur' },
                            { title: 'Demandée le', value: formatDate(reset.requestedAt) },
                            { title: 'Expire le', value: formatDate(reset.expiresAt) },
                            { title: 'IP signalée', value: ip },
                            { title: 'Navigateur', value: userAgent }
                        ]
                    },
                    {
                        type: 'TextBlock',
                        text: 'Le contexte technique ne prouve pas l’identité. La demande est visible dans Administration → Demandes de réinitialisation.',
                        isSubtle: true,
                        wrap: true
                    }
                ]
            }
        }]
    };

    return sendTeamsMessage(payload);
}

module.exports = { notifyRegistration, notifyPasswordResetRequest, sendTeamsMessage };
