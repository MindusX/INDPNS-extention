/** Suggestions en ligne. Mode « manual » par défaut : chaque requête compte dans le quota du compte. */
import * as vscode from 'vscode';
import { ApiError } from '../api/mindusClient';
import { redact, REDACTED } from '../core/security';
import { Session } from '../services/session';
import { assertSendable } from '../services/ui';

export function cleanCompletion(text: string): string {
    const fence = /```[\w+-]*\r?\n([\s\S]*?)(\r?\n```|$)/.exec(text);
    const out = (fence ? fence[1] : text).replace(/<\|?cursor\|?>/gi, '').replace(/\s+$/, '');
    return out.includes(REDACTED) ? '' : out;
}

/** Attend le délai, ou abandonne immédiatement si l'éditeur annule. */
function sleep(ms: number, token: vscode.CancellationToken): Promise<boolean> {
    return new Promise(resolve => {
        if (token.isCancellationRequested) { resolve(false); return; }
        const sub = token.onCancellationRequested(() => { clearTimeout(timer); sub.dispose(); resolve(false); });
        const timer = setTimeout(() => { sub.dispose(); resolve(true); }, ms);
    });
}

export class CompletionProvider implements vscode.InlineCompletionItemProvider {
    private readonly cache = new Map<string, string>();
    private pausedUntil = 0;

    constructor(private readonly session: Session) {}

    async provideInlineCompletionItems(document: vscode.TextDocument, position: vscode.Position,
        context: vscode.InlineCompletionContext, token: vscode.CancellationToken): Promise<vscode.InlineCompletionItem[] | undefined> {
        const mode = vscode.workspace.getConfiguration('mindus-forge').get<string>('completion.mode', 'manual');
        const manual = context.triggerKind === vscode.InlineCompletionTriggerKind.Invoke;
        if (mode === 'off' || (!manual && mode !== 'auto') || Date.now() < this.pausedUntil) { return undefined; }
        try { assertSendable(document); } catch { return undefined; }

        const prefix = redact(document.getText(new vscode.Range(new vscode.Position(Math.max(0, position.line - 80), 0), position))).slice(-2400);
        const suffix = redact(document.getText(new vscode.Range(position, new vscode.Position(position.line + 25, 0)))).slice(0, 600);
        if (!manual && prefix.trim().length < 10) { return undefined; }
        const item = (s: string) => [new vscode.InlineCompletionItem(s, new vscode.Range(position, position))];
        const key = `${document.languageId}\u0000${prefix}\u0000${suffix}`;
        const cached = this.cache.get(key);
        if (cached) { return item(cached); }
        if (!await sleep(manual ? 0 : 700, token)) { return undefined; }

        const controller = new AbortController();
        const sub = token.onCancellationRequested(() => controller.abort());
        try {
            const model = await this.session.model();
            const reply = await this.session.client.chat([{ role: 'user', content:
                `Language: ${document.languageId}\nFile: ${vscode.workspace.asRelativePath(document.uri)}\n<before>\n${prefix}<cursor>\n</before>\n<after>\n${suffix}\n</after>` }], {
                model: model.id, max_tokens: 160, temperature: 0.1, signal: controller.signal,
                system: 'You are a code completion engine. Output ONLY the code to insert at <cursor>. No explanation, no markdown, do not repeat existing code.',
            });
            const text = cleanCompletion(reply.content);
            if (!text || token.isCancellationRequested) { return undefined; }
            if (this.cache.size >= 50) { this.cache.delete(this.cache.keys().next().value as string); }
            this.cache.set(key, text);
            return item(text);
        } catch (e) {
            if (e instanceof ApiError && (e.status === 429 || e.status === 402 || e.status === 401)) {
                this.pausedUntil = Date.now() + (e.retryAfter ?? 300) * 1000;
            }
            if (manual) { void vscode.window.setStatusBarMessage(`Mindus Forge : ${(e as Error).message}`, 8000); }
            return undefined;
        } finally {
            sub.dispose();
        }
    }
}
