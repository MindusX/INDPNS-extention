import * as vscode from 'vscode';
import { redact, REDACTED } from '../core/security';
import { Session } from '../services/session';
import { assertSendable, confirm, PreviewProvider, requireTrust, showDocument, withProgress } from '../services/ui';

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

export async function runCodeAction(name: string, session: Session, preview: PreviewProvider): Promise<void> {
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

    const reply = await withProgress('traitement en cours…', async signal => {
        const model = await session.model();
        const format = spec.mode === 'report' ? 'Réponds en français, en Markdown.'
            : 'Réponds avec UN SEUL bloc de code ``` contenant le résultat complet qui remplace le code fourni, sans explication.';
        const content = `${ask}\n${format}\n\nFichier : ${file} (${doc.languageId})\n\`\`\`\n${code}\n\`\`\``;
        if (content.length > model.budget.inputChars) {
            throw new Error(`Code trop long pour ${model.id} : sélectionnez une partie plus petite ou changez de modèle.`);
        }
        return session.client.chat([{ role: 'user', content }], { model: model.id, max_tokens: model.budget.outputTokens, temperature: 0.2, signal });
    });

    if (spec.mode === 'report') { await showDocument(`# ${file}\n\n${reply.content}`); return; }
    const result = reply.finish_reason === 'length' ? undefined : extractCode(reply.content);
    if (result === undefined) {
        await showDocument(`> Réponse coupée ou sans bloc de code unique : rien n’a été appliqué.\n\n${reply.content}`);
        return;
    }
    if (spec.mode === 'file') { await showDocument(result, name === 'convert' ? 'plaintext' : doc.languageId); return; }
    if (result.includes(REDACTED)) { throw new Error('Application refusée : elle écraserait un secret masqué. Sélectionnez du code sans secret.'); }
    const replacement = original.endsWith('\n') && !result.endsWith('\n') ? result + '\n' : result;
    requireTrust();
    await preview.diff(file.split('/').pop() ?? 'code', original, replacement);
    if (!await confirm(`Appliquer la modification à ${file} ?`, 'Appliquer', 'La comparaison est ouverte dans l’éditeur.')) { return; }
    if (doc.version !== version) { throw new Error('Le fichier a changé entre-temps : relancez la commande.'); }
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, range, replacement);
    if (!await vscode.workspace.applyEdit(edit)) { throw new Error('VS Code a refusé la modification.'); }
}
