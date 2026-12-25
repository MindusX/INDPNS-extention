/** Règles de sécurité pures (aucune dépendance VS Code) : chemins, fichiers sensibles, secrets, commandes, URL. */
import * as fs from 'fs';
import * as path from 'path';

export const REDACTED = '[REDACTED_SECRET]';

const SENSITIVE_NAME: RegExp[] = [
    /^\.env(\..*)?$/i, /\.env$/i, /^\.envrc$/i,
    /\.(pem|key|p12|pfx|crt|cer|der|jks|keystore|kdbx|asc|gpg|ppk)$/i,
    /^id_(rsa|dsa|ecdsa|ed25519)(\..*)?$/i,
    /^\.(npmrc|pypirc|netrc|htpasswd|git-credentials)$/i,
    /^(credentials|secrets?)(\..*)?\.(json|ya?ml|toml|ini|txt)$/i,
    /^service[-_]?account.*\.json$/i,
    /\.tfstate(\.backup)?$/i,
];
const SENSITIVE_DIR = /(^|\/)\.(git|ssh|aws|gnupg|azure|kube)(\/|$)/i;

export function normalizeRel(p: string): string {
    return path.posix.normalize(p.replace(/\\/g, '/')).replace(/^\.\//, '');
}

export function isSensitivePath(rel: string): boolean {
    const n = normalizeRel(rel);
    const base = path.posix.basename(n);
    // Les gabarits sans secrets restent lisibles.
    if (/^\.env\.(example|sample|template)$/i.test(base)) { return false; }
    return SENSITIVE_DIR.test(n) || SENSITIVE_NAME.some(r => r.test(base));
}

/** Fichiers capables de déclencher une exécution : toujours confirmés. */
export function isProtectedPath(rel: string): boolean {
    const n = normalizeRel(rel).toLowerCase();
    return /(^|\/)(\.vscode|\.github|\.husky|\.devcontainer)\//.test(n)
        || /(^|\/)(package\.json|makefile|dockerfile|setup\.py|\.gitattributes|\.gitmodules)$/.test(n);
}

/** Résout un chemin relatif en garantissant qu'il reste dans la racine (liens symboliques compris). */
export function resolveInside(root: string, rel: string): string {
    if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0')) { throw new Error('Chemin vide ou invalide'); }
    const unix = rel.replace(/\\/g, '/');
    if (path.posix.isAbsolute(unix) || /^[a-zA-Z]:/.test(unix)) { throw new Error(`Chemin absolu refusé : ${rel}`); }
    const base = path.resolve(root);
    const full = path.resolve(base, unix);
    const inside = (parent: string, child: string) => {
        const r = path.relative(parent, child);
        return r !== '' && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r);
    };
    if (!inside(base, full)) { throw new Error(`Accès hors du dossier de travail refusé : ${rel}`); }
    // Vérifie le premier ancêtre existant (y compris un lien symbolique cassé).
    const realBase = fs.realpathSync(base);
    let probe = full;
    for (;;) {
        let exists = true;
        try { fs.lstatSync(probe); } catch { exists = false; }
        if (exists) { break; }
        probe = path.dirname(probe);
    }
    let real: string;
    try { real = fs.realpathSync(probe); } catch { throw new Error(`Lien symbolique invalide refusé : ${rel}`); }
    if (real !== realBase && !inside(realBase, real)) { throw new Error(`Lien symbolique sortant du dossier refusé : ${rel}`); }
    return full;
}

const SECRET_PATTERNS: RegExp[] = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    /\bmf_[A-Za-z0-9_-]{20,}/g,
    /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}/g,
    /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
    /\bAKIA[0-9A-Z]{16}\b/g,
    /\bAIza[0-9A-Za-z_-]{30,}/g,
    /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
];

export function redact(text: string): string {
    let out = text;
    for (const r of SECRET_PATTERNS) { out = out.replace(r, REDACTED); }
    // user:motdepasse@hôte
    out = out.replace(/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]+:)[^\s@/'"]+@/gi, `$1${REDACTED}@`);
    // password = "…", API_KEY: '…'
    out = out.replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*)(["'])[^"'\n]{8,}\2/gi,
        `$1$2${REDACTED}$2`);
    return out;
}

const BLOCKED: [RegExp, string][] = [
    [/\brm\s+(-[a-z]*\s+)*(-[a-z]*[rf]|--recursive|--force)/i, 'suppression récursive ou forcée'],
    [/\b(del|erase|rmdir|rd)\b[^\n]*\s\/[sq]\b/i, 'suppression récursive Windows'],
    [/\bremove-item\b[^\n]*-(recurse|force)/i, 'suppression récursive PowerShell'],
    [/\bfind\b[^\n]*\s-delete\b/i, 'suppression en masse'],
    [/\b(mkfs|fdisk|diskpart)\b|\bformat\s+[a-z]:|\bdd\s+if=/i, 'écriture disque'],
    [/\b(shutdown|reboot|halt|poweroff)\b/i, 'arrêt de la machine'],
    [/(curl|wget|iwr|invoke-webrequest)\b[^\n]*\|\s*(sudo\s+)?(sh|bash|zsh|iex|python|node)\b/i, 'exécution d’un script téléchargé'],
    [/\b(sudo|runas|doas)\b/i, 'élévation de privilèges'],
    [/\bgit\b[^\n]*\b(push|merge|rebase)\b|\bgit\b[^\n]*\breset\s+--hard|\bgit\b[^\n]*\bclean\s+-[a-z]*f|\bgit\b[^\n]*\bbranch\s+-[dD]|\bgit\b[^\n]*\bcheckout\s+(--\s|\.)/i,
        'opération Git sensible (à faire vous-même)'],
    [/\bchmod\s+(-R\s+)?777\b|\bchown\s+-R\b/i, 'changement massif de permissions'],
    [/:\(\)\s*\{.*\};\s*:/, 'fork bomb'],
    [/\b(npm|yarn|pnpm)\s+publish\b|\btwine\s+upload\b|\bvsce\s+publish\b/i, 'publication d’un paquet'],
];

export interface CommandVerdict { allowed: boolean; reason?: string; }

/** Filet de sécurité (non exhaustif) : la confirmation humaine reste obligatoire dans tous les cas. */
export function checkCommand(command: string): CommandVerdict {
    const c = command.trim();
    if (!c) { return { allowed: false, reason: 'commande vide' }; }
    if (/[\r\n\0]/.test(c)) { return { allowed: false, reason: 'une seule ligne de commande à la fois' }; }
    for (const [re, reason] of BLOCKED) {
        if (re.test(c)) { return { allowed: false, reason }; }
    }
    if (/(^|[\s"'=/\\<])(\.env(\.(?!example|sample|template)\w+)?|id_rsa|id_ed25519|\.npmrc|\.netrc)($|[\s"'|>])/i.test(c)) {
        return { allowed: false, reason: 'accès à un fichier sensible' };
    }
    return { allowed: true };
}

export function validateApiUrl(raw: string): string {
    let u: URL;
    try { u = new URL(raw.trim()); } catch { throw new Error(`URL API invalide : ${raw}`); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) {
        throw new Error('L’URL API doit utiliser HTTPS (HTTP est réservé à localhost).');
    }
    if (u.username || u.password) { throw new Error('L’URL API ne doit pas contenir d’identifiants.'); }
    return (u.origin + u.pathname).replace(/\/+$/, '');
}
