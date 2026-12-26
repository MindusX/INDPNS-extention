import * as vscode from 'vscode';
import { redact, REDACTED } from '../core/security';
import { Session } from '../services/session';
import { lineDiff } from '../core/diff';
import { Surface } from '../services/surface';
import { assertSendable, PreviewProvider, requireTrust } from '../services/ui';

type Mode = 'edit' | 'report' | 'file';
const ACTIONS: Record<string, { mode: Mode; ask: string }> = {
    analyzeCode: { mode: 'report', ask: 'Analyse ce code : rôle, points forts, faiblesses, problèmes potentiels, suggestions.' },
    explain: { mode: 'report', ask: 'Explique clairement ce code.' },
    review: { mode: 'report', ask: 'Fais une revue de code : bugs, sécurité, lisibilité. Cite les lignes.' },
    architecture: { mode: 'report', ask: 'Propose des améliorations d’architecture concrètes.' },
    fix: { mode: 'edit', ask: 'Corrige les bugs.' },
    refactor: { mode: 'edit', ask: 'Refactorise sans changer le comportement.' },
    optimize: { mode: 'edit', ask: 'Optimise les performances sans changer le comportement.' },
    document: { mode: 'edit', ask: 'Ajoute la documentation et les commentaires utiles sans changer le code.' },
    generateCode: { mode: 'edit', ask: '' },
    generateTests: { mode: 'file', ask: 'Écris des tests unitaires complets avec le framework adapté.' },
    convert: { mode: 'file', ask: '' },
};
export const CODE_ACTIONS = Object.keys(ACTIONS);

export function extractCode(reply: string): string | undefined {
    const blocks = [...reply.matchAll(/```[^\n]*\n([\s\S]*?)\r?\n```/g)];
    return blocks.length === 1 ? blocks[0][1] : undefined;
}

/** Création demandée explicitement par l'utilisateur : boîte d'enregistrement puis ouverture du vrai fichier. */
async function createFile(content: string, near: vscode.Uri): Promise<void> {
    requireTrust();
    const target = await vscode.window.showSaveDialog({ defaultUri: near, saveLabel: 'Créer le fichier' });
    if (!target) { return; }
    if (target.toString() === near.toString()) { throw new Error('Choisissez un autre nom que le fichier source.'); }
    await vscode.workspace.fs.writeFile(target, Buffer.from(content + '\n', 'utf8'));
    await vscode.window.showTextDocument(target);
}

export async function runCodeAction(name: string, session: Session, preview: PreviewProvider, surface: Surface): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) { throw new Error('Ouvrez d’abord un fichier.'); }
    const doc = editor.document;
    assertSendable(doc);
    const spec = ACTIONS[name];
    let ask = spec.ask;
    if (name === 'generateCode' || name === 'convert') {
        const input = await vscode.window.showInputBox({
            prompt: name === 'convert' ? 'Convertir vers quel langage ou framework ?' : 'Que faut-il générer (fonction, classe, migration…) ?' });
        if (!input) { return; }
        ask = name === 'convert' ? `Convertis ce code vers : ${input}.` : `Modifie ou complète ce code : ${input}`;
    }
    const range = editor.selection.isEmpty
        ? new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length))
        : new vscode.Range(editor.selection.start, editor.selection.end);
    const original = doc.getText(range);
    const code = redact(original);
    const version = doc.version;
    const file = vscode.workspace.asRelativePath(doc.uri);

    const reply = await surface.run(`${name === 'analyzeCode' ? 'Analyse' : 'Traitement'} de ${file}…`, async signal => {
        const model = await session.model();
        const format = spec.mode === 'report' ? 'Réponds en français, en Markdown.'
            : 'Réponds avec UN SEUL bloc de code ``` contenant le résultat complet qui remplace le code fourni, sans explication.';
        const content = `${ask}\n${format}\n\nFichier : ${file} (${doc.languageId})\n\`\`\`\n${code}\n\`\`\``;
        if (content.length > model.budget.inputChars) {
            throw new Error(`Code trop long pour ${model.id} : sélectionnez une partie plus petite ou changez de modèle.`);
        }
        return session.client.chat([{ role: 'user', content }], { model: model.id, max_tokens: model.budget.outputTokens, temperature: 0.2, signal });
    });

    if (spec.mode === 'report') { surface.say(`**${file}**\n\n${reply.content}`); return; }
    const result = reply.finish_reason === 'length' ? undefined : extractCode(reply.content);
    if (result === undefined) {
        surface.say(`${reply.content}\n\n> Réponse coupée ou sans bloc de code unique : rien n’a été appliqué.`);
        return;
    }
    if (spec.mode === 'file') {
        surface.say(`**${file}**\n\n${reply.content}`, [{ label: 'Créer le fichier…', run: () => createFile(result, doc.uri) }]);
        return;
    }
    if (result.includes(REDACTED)) { throw new Error('Application refusée : elle écraserait un secret masqué. Sélectionnez du code sans secret.'); }
    const replacement = original.endsWith('\n') && !result.endsWith('\n') ? result + '\n' : result;
    requireTrust();
    if (replacement === original) { surface.say(`Aucun changement proposé pour ${file}.`); return; }
    const ok = await surface.approve({
        title: `Modifier ${file} ?`, ok: 'Appliquer', diff: lineDiff(original, replacement),
        view: () => preview.diff(file.split('/').pop() ?? 'code', original, replacement),
    });
    if (!ok) { surface.note('Modification refusée : le fichier est inchangé.'); return; }
    if (doc.version !== version) { throw new Error('Le fichier a changé entre-temps : relancez la commande.'); }
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, range, replacement);
    if (!await vscode.workspace.applyEdit(edit)) { throw new Error('VS Code a refusé la modification.'); }
    surface.note(`Modification appliquée à ${file} (non enregistrée : Ctrl+Z pour annuler).`);
}
