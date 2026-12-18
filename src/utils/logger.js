// 📝 Journal technique persistant de l'application.
// Les logs restent aussi affichés en console ; ils sont en plus écrits dans
// data/app.log avec rotation simple (3 fichiers, 2 Mo max par fichier).
// Aucun secret, token ou mot de passe n'est écrit ici.

const fs = require('fs');
const path = require('path');
const util = require('util');

const LOGS_DIR = process.env.LOGS_DIR || path.join(__dirname, '../../logs');
const LOG_PATH = path.join(LOGS_DIR, 'app.log');
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 3;

function ensureDir() {
    if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
}

function rotateIfNeeded() {
    try {
        if (!fs.existsSync(LOG_PATH)) return;
        if (fs.statSync(LOG_PATH).size < MAX_BYTES) return;

        // app.log.2 -> app.log.3, app.log.1 -> app.log.2, app.log -> app.log.1
        for (let i = MAX_FILES - 1; i >= 2; i--) {
            const src = `${LOG_PATH}.${i - 1}`;
            const dest = `${LOG_PATH}.${i}`;
            if (!fs.existsSync(src)) continue;
            if (fs.existsSync(dest)) fs.unlinkSync(dest);
            fs.renameSync(src, dest);
        }
        if (fs.existsSync(LOG_PATH)) {
            const dest = `${LOG_PATH}.1`;
            if (fs.existsSync(dest)) fs.unlinkSync(dest);
            fs.renameSync(LOG_PATH, dest);
        }
    } catch (err) {
        // Un échec de rotation ne doit jamais faire échouer l'application.
    }
}

function stringifyArg(arg) {
    if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
    if (typeof arg === 'object' && arg !== null) {
        try { return util.inspect(arg, { depth: 3, colors: false, breakLength: Infinity }); }
        catch { return String(arg); }
    }
    return arg;
}

function format(level, args) {
    const message = util.format(...args.map(stringifyArg));
    return `[${new Date().toISOString()}] [${level}] ${message}\n`;
}

function write(level, args) {
    try {
        ensureDir();
        rotateIfNeeded();
        fs.appendFileSync(LOG_PATH, format(level, args), 'utf8');
    } catch (err) {
        // 🛡️ La journalisation ne doit jamais casser l'application.
    }
}

const logger = {
    path: LOG_PATH,
    info: (...args) => write('INFO', args),
    warn: (...args) => write('WARN', args),
    error: (...args) => write('ERROR', args),
    debug: (...args) => write('DEBUG', args),
    http: message => write('HTTP', [String(message)]),

    // Redirige aussi console.* vers le fichier, sans supprimer l'affichage console.
    captureConsole() {
        const originals = {
            log: console.log, info: console.info, warn: console.warn,
            error: console.error, debug: console.debug
        };
        const levels = {
            log: 'INFO', info: 'INFO', warn: 'WARN', error: 'ERROR', debug: 'DEBUG'
        };

        for (const [method, level] of Object.entries(levels)) {
            console[method] = (...args) => {
                originals[method](...args);
                write(level, args);
            };
        }

        return () => {
            for (const [method, original] of Object.entries(originals)) {
                console[method] = original;
            }
        };
    }
};

module.exports = logger;
