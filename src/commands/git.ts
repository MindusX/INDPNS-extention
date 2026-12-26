/** Assistant Git : lecture, analyse et commit confirmé. Aucun push, merge ni suppression de branche. */
import * as vscode from 'vscode';
import { git } from '../core/process';
import { isSensitivePath, redact } from '../core/security';
import { Session } from '../services/session';
import { Surface } from '../services/surface';
import { confirm, requireTrust, workspaceRoot } from '../services/ui';

const SAFE = ['--no-ext-diff', '--no-textconv', '--relative'];
const names = async (root: string, args: string[]) =>
    (await git(root, ['diff', ...SAFE, '--name-only', '-z', ...args])).split('\0').filter(Boolean);

/** Diff sans fichiers sensibles ; secrets masqués. */
export async function safeDiff(root: string, args: string[]): Promise<{ diff: string; files: string[]; excluded: string[] }> {
    const all = await names(root, args);
    const files = all.filter(f => !isSensitivePath(f));
    const diff = files.length ? await git(root, ['--literal-pathspecs', 'diff', ...SAFE, ...args, '--', ...files]) : '';
    return { diff: redact(diff), files, excluded: all.filter(f => isSensitivePath(f)) };
}

async function ask(surface: Surface, session: Session, instruction: string, data: string): Promise<string> {
    return surface.run('Analyse Git…', async signal => {
        const model = await session.model();
        const room = model.budget.inputChars - instruction.length - 200;
        const body = data.length > room ? data.slice(0, room) + '\n[tronqué : analyse partielle]' : data;
        const r = await session.client.chat([{ role: 'user', content: `${instruction}\n\n${body}` }],
            { model: model.id, max_tokens: model.budget.outputTokens, temperature: 0.2, signal });
        return data.length > room ? `> Analyse partielle : modifications trop volumineuses.\n\n${r.content}` : r.content;
    });
}

export async function runGit(action: string, session: Session, surface: Surface): Promise<void> {
    requireTrust();
    const root = workspaceRoot();
    await git(root, ['rev-parse', '--is-inside-work-tree']);
    const status = await git(root, ['status', '--short', '--branch']);
    const hasHead = await git(root, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false);

    if (action === 'status') {
        await surface.focus();
        surface.say(`**Statut Git**\n\n\`\`\`\n${redact(status).trim()}\n\`\`\``);
    } else if (action === 'explain' || action === 'check') {
        const d = await safeDiff(root, hasHead ? ['HEAD'] : ['--cached']);
        if (!d.diff) { throw new Error('Aucune modification suivie à analyser.'); }
        const text = await ask(surface, session, action === 'explain' ? 'Explique ces changements Git, fichier par fichier, en français.'
            : 'Avant commit : repère bugs, secrets, code de débogage, marqueurs de conflit et oublis. Réponds en français.', `${status}\n${d.diff}`);
        surface.say(text + (d.excluded.length ? `\n\n_Fichiers sensibles non transmis : ${d.excluded.join(', ')}_` : ''));
    } else if (action === 'commit') {
        let staged = await safeDiff(root, ['--cached']);
        if (!staged.files.length && !staged.excluded.length) {
            const changed = [...await names(root, []), ...(await git(root, ['ls-files', '-o', '--exclude-standard', '-z'])).split('\0').filter(Boolean)]
                .filter(f => !isSensitivePath(f));
            const chosen = await vscode.window.showQuickPick(changed, { canPickMany: true, title: 'Rien n’est indexé : fichiers à ajouter au commit' });
            if (!chosen?.length) { return; }
            await git(root, ['--literal-pathspecs', 'add', '--', ...chosen]);
            staged = await safeDiff(root, ['--cached']);
        }
        // git commit prend tout l'index, y compris hors du sous-dossier ouvert.
        const everything = (await git(root, ['diff', '--cached', '--no-renames', '--name-only', '-z'])).split('\0').filter(Boolean);
        const sensitive = everything.filter(f => isSensitivePath(f));
        if (sensitive.length) {
            throw new Error(`Des fichiers sensibles sont indexés : ${sensitive.join(', ')}. Retirez-les (git restore --staged) avant de continuer.`);
        }
        const proposal = await ask(surface, session, 'Écris un message de commit conventionnel d’une seule ligne (72 caractères max) pour ce diff. Réponds uniquement par le message.', staged.diff);
        const message = await vscode.window.showInputBox({ title: 'Message de commit', value: proposal.split('\n')[0].replace(/^["'`]+|["'`]+$/g, '').slice(0, 100), ignoreFocusOut: true });
        if (!message?.trim()) { return; }
        if (!await confirm(`Créer le commit « ${message} » ?`, 'Commit', everything.join('\n') + '\n\nLes hooks Git du dépôt s’exécuteront. Aucun push.')) { return; }
        await git(root, ['commit', '-m', message]);
        surface.note('Commit créé (non poussé).');
    } else if (action === 'conflicts') {
        const files = (await names(root, ['--diff-filter=U'])).filter(f => !isSensitivePath(f));
        if (!files.length) { throw new Error('Aucun conflit détecté.'); }
        const d = await safeDiff(root, ['--diff-filter=U']);
        surface.say(await ask(surface, session, 'Explique ces conflits Git et propose une résolution pour chacun, en français. Ne prétends pas les avoir résolus.', d.diff));
    } else {
        const branches = await git(root, ['branch', '-vv', '--no-color']);
        const log = hasHead ? await git(root, ['log', '--oneline', '-30']) : '';
        const instruction = action === 'pr'
            ? 'Rédige en français le titre et la description d’une pull request à partir de la branche courante et de ses commits. Indique toute hypothèse sur la branche de base.'
            : 'Analyse ces branches et ces commits, en français.';
        surface.say(await ask(surface, session, instruction, redact(`${status}\n${branches}\n${log}`)));
    }
}
