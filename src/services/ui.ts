import * as path from 'path';
import * as vscode from 'vscode';
import { isSensitivePath, redact } from '../core/security';

export const PREVIEW_SCHEME = 'mindus-preview';

export class PreviewProvider implements vscode.TextDocumentContentProvider {
    private readonly docs = new Map<string, string>();
    private n = 0;
    provideTextDocumentContent(uri: vscode.Uri): string { return this.docs.get(uri.toString()) ?? ''; }

    async diff(name: string, before: string, after: string): Promise<void> {
        const id = ++this.n;
        const make = (side: string, text: string) => {
            const uri = vscode.Uri.from({ scheme: PREVIEW_SCHEME, path: `/${id}/${side}/${name}` });
            this.docs.set(uri.toString(), text);
            return uri;
        };
        if (this.docs.size > 40) { this.docs.clear(); }
        await vscode.commands.executeCommand('vscode.diff', make('avant', before), make('apres', after), `Mindus Forge : ${name}`, { preview: true });
    }
}

export async function showDocument(content: string, language = 'markdown'): Promise<void> {
    const doc = await vscode.workspace.openTextDocument({ content, language });
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.Beside });
}

export function showError(e: unknown): void {
    void vscode.window.showErrorMessage(`Mindus Forge : ${redact(e instanceof Error ? e.message : String(e))}`);
}

export async function confirm(message: string, action: string, detail?: string): Promise<boolean> {
    return await vscode.window.showWarningMessage(message, { modal: true, detail }, action) === action;
}

export function workspaceRoot(): string {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder || folder.uri.scheme !== 'file') { throw new Error('Ouvrez d’abord un dossier de projet.'); }
    return folder.uri.fsPath;
}

export function requireTrust(): void {
    if (!vscode.workspace.isTrusted) { throw new Error('Action désactivée : ce dossier n’est pas approuvé (Workspace Trust).'); }
}

/** Refuse d'envoyer le contenu d'un fichier sensible. */
export function assertSendable(doc: vscode.TextDocument): void {
    if (doc.uri.scheme === 'file' && isSensitivePath(path.basename(path.dirname(doc.uri.fsPath)) + '/' + path.basename(doc.uri.fsPath))) {
        throw new Error('Ce fichier est sensible : il n’est jamais transmis à l’IA.');
    }
}

export async function withProgress<T>(title: string, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Mindus Forge : ${title}`, cancellable: true },
        async (_p, token) => {
            const controller = new AbortController();
            const sub = token.onCancellationRequested(() => controller.abort());
            try { return await task(controller.signal); } finally { sub.dispose(); }
        });
}
