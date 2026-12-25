/** Opérations sur fichiers confinées au dossier de travail, avec sauvegarde pour restauration. */
import * as fs from 'fs';
import * as path from 'path';
import { isProtectedPath, isSensitivePath, normalizeRel, REDACTED, resolveInside } from './security';
import { MAX_FILE_BYTES } from './projectIndex';

/** before === null : le fichier n'existait pas. after === null : supprimé. */
export interface Change { path: string; before: string | null; after: string | null; }

export class FileTools {
    constructor(readonly root: string) {}

    private abs(rel: string): string {
        const full = resolveInside(this.root, rel);
        const n = normalizeRel(rel);
        // Vérifie aussi la cible réelle : un lien ne doit pas donner accès à un fichier sensible.
        let real = n;
        try { real = path.relative(fs.realpathSync(this.root), fs.realpathSync(full)); } catch { /* n'existe pas encore */ }
        if (isSensitivePath(n) || isSensitivePath(real)) { throw new Error(`Fichier sensible protégé : ${n}`); }
        return full;
    }

    async readIfExists(rel: string): Promise<string | null> {
        const full = this.abs(rel);
        let st: fs.Stats;
        try { st = await fs.promises.stat(full); } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'ENOENT') { return null; }
            throw e;
        }
        if (!st.isFile()) { throw new Error(`Pas un fichier : ${rel}`); }
        if (st.size > MAX_FILE_BYTES) { throw new Error(`Fichier trop volumineux (> ${MAX_FILE_BYTES / 1024} Ko) : ${rel}`); }
        const buf = await fs.promises.readFile(full);
        if (buf.includes(0)) { throw new Error(`Fichier binaire : ${rel}`); }
        return buf.toString('utf8');
    }

    async read(rel: string): Promise<string> {
        const t = await this.readIfExists(rel);
        if (t === null) { throw new Error(`Fichier introuvable : ${rel}`); }
        return t;
    }

    /** Prépare la modification sans rien écrire (pour prévisualisation). */
    async plan(rel: string, after: string | null): Promise<Change> {
        const before = await this.readIfExists(rel);
        if (after === null && before === null) { throw new Error(`Fichier introuvable : ${rel}`); }
        if (after !== null && after.includes(REDACTED) && !(before ?? '').includes(REDACTED)) {
            throw new Error(`Écriture refusée : le contenu contient ${REDACTED} et détruirait un secret de ${rel}.`);
        }
        return { path: normalizeRel(rel), before, after };
    }

    async planEdit(rel: string, search: string, replace: string): Promise<Change> {
        const before = await this.read(rel);
        const eol = before.includes('\r\n') ? '\r\n' : '\n';
        const s = search.replace(/\r?\n/g, eol);
        if (!s) { throw new Error('Bloc SEARCH vide'); }
        const i = before.indexOf(s);
        if (i < 0) { throw new Error(`Bloc SEARCH introuvable dans ${rel} : relisez le fichier.`); }
        if (before.indexOf(s, i + 1) >= 0) { throw new Error(`Bloc SEARCH présent plusieurs fois dans ${rel} : ajoutez du contexte.`); }
        return this.plan(rel, before.slice(0, i) + replace.replace(/\r?\n/g, eol) + before.slice(i + s.length));
    }

    needsConfirmation(c: Change): boolean { return c.after === null || isProtectedPath(c.path); }

    /** Applique seulement si le fichier n'a pas changé depuis la prévisualisation, puis vérifie sur disque. */
    async apply(c: Change): Promise<void> {
        const current = await this.readIfExists(c.path);
        if (current !== c.before) { throw new Error(`${c.path} a changé entre-temps : modification abandonnée.`); }
        const full = this.abs(c.path);
        if (c.after === null) { await fs.promises.unlink(full); }
        else {
            await fs.promises.mkdir(path.dirname(full), { recursive: true });
            await fs.promises.writeFile(full, c.after, { encoding: 'utf8', flag: c.before === null ? 'wx' : 'w' });
        }
        if (await this.readIfExists(c.path) !== c.after) { throw new Error(`Vérification échouée après écriture de ${c.path}`); }
    }

    /** Restaure en ordre inverse. Un fichier modifié depuis par l'utilisateur n'est jamais écrasé. */
    async undo(changes: Change[]): Promise<{ restored: string[]; skipped: string[] }> {
        const restored: string[] = [], skipped: string[] = [];
        for (const c of [...changes].reverse()) {
            try {
                await this.apply({ path: c.path, before: c.after, after: c.before });
                restored.push(c.path);
            } catch { skipped.push(c.path); }
        }
        return { restored: [...new Set(restored)], skipped: [...new Set(skipped)] };
    }
}
