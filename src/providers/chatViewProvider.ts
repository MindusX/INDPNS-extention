import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { ApiError } from '../api/mindusClient';
import { redact } from '../core/security';
import { AgentService } from '../services/agentService';
import { Session } from '../services/session';
import { assertSendable } from '../services/ui';

export const CONTEXT_MARK = '\n\n--- Fichier joint ---\n';

export type Incoming =
    | { type: 'ready' | 'stop' | 'new' | 'model' | 'connect' }
    | { type: 'send'; text: string; agent: boolean; attach: boolean }
    | { type: 'copy' | 'insert'; text: string };

/** Validation stricte : tout message inattendu est ignoré. */
export function parseMessage(m: unknown): Incoming | undefined {
    if (!m || typeof m !== 'object') { return undefined; }
    const o = m as Record<string, unknown>;
    if (o.type === 'ready' || o.type === 'stop' || o.type === 'new' || o.type === 'model' || o.type === 'connect') { return { type: o.type }; }
    if (typeof o.text !== 'string' || !o.text.trim()) { return undefined; }
    if (o.type === 'send' && o.text.length <= 20_000) { return { type: 'send', text: o.text, agent: o.agent === true, attach: o.attach === true }; }
    if ((o.type === 'copy' || o.type === 'insert') && o.text.length <= 200_000) { return { type: o.type, text: o.text }; }
    return undefined;
}

export class ChatViewProvider implements vscode.WebviewViewProvider {
    static readonly id = 'mindusForge.chat';
    private view?: vscode.WebviewView;
    private controller?: AbortController;
    private busy = false;
    private title = 'Nouvelle conversation';
    private lastEditor = vscode.window.activeTextEditor;
    private readonly changed = new vscode.EventEmitter<void>();
    /** Une conversation a été créée ou mise à jour. */
    readonly onDidChange = this.changed.event;

    constructor(private readonly context: vscode.ExtensionContext, private readonly session: Session, private readonly agent: AgentService) {
        context.subscriptions.push(
            vscode.window.onDidChangeActiveTextEditor(e => { if (e) { this.lastEditor = e; } }),
            session.onDidChange(() => this.postState()),
            agent.onDidLog(text => this.post({ type: 'event', text })),
            agent.onDidChange(() => this.postState()));
    }

    private get conversation(): string | undefined { return this.context.workspaceState.get<string>('conversation'); }
    private setConversation(id: string | undefined) { return this.context.workspaceState.update('conversation', id); }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        view.webview.html = this.html(view.webview, media);
        view.webview.onDidReceiveMessage(m => this.handle(m));
        view.onDidDispose(() => { this.view = undefined; });
    }

    private post(message: unknown): void { void this.view?.webview.postMessage(message); }

    private postState(): void {
        const running = this.agent.tasks.some(t => t.status === 'running');
        this.post({ type: 'state', connected: !!this.session.profile, busy: this.busy || running,
            model: this.session.selected || 'automatique', title: this.title });
    }

    async open(id?: string): Promise<void> {
        await this.setConversation(id);
        await this.load();
    }

    private async load(): Promise<void> {
        const id = this.conversation;
        this.title = 'Nouvelle conversation';
        let messages: { role: string; content: string }[] = [];
        if (id) {
            try {
                const s = await this.session.client.getSession(id);
                this.title = s.title;
                messages = s.messages.map(m => ({ role: m.role, content: m.content.split(CONTEXT_MARK)[0] }));
            } catch (e) {
                if (e instanceof ApiError && e.status === 404) { await this.setConversation(undefined); }
                else { this.post({ type: 'event', text: (e as Error).message }); }
            }
        }
        this.post({ type: 'history', messages });
        this.postState();
    }

    private async handle(raw: unknown): Promise<void> {
        const m = parseMessage(raw);
        if (!m) { return; }
        try {
            switch (m.type) {
                case 'ready': await this.load(); break;
                case 'stop': this.controller?.abort(); this.agent.stop(); break;
                case 'new': await this.open(undefined); break;
                case 'model': await this.session.pickModel(); break;
                case 'connect': await this.session.connect(); break;
                case 'copy': await vscode.env.clipboard.writeText(m.text); break;
                case 'insert': {
                    const editor = this.lastEditor;
                    if (!editor) { throw new Error('Aucun éditeur ouvert.'); }
                    await editor.edit(b => b.replace(editor.selection, m.text));
                    break;
                }
                case 'send':
                    this.post({ type: 'message', role: 'user', content: m.text });
                    if (m.agent) { await this.agent.start(m.text); } else { await this.send(m.text, m.attach); }
                    break;
            }
        } catch (e) {
            this.post({ type: 'error', text: redact((e as Error).message) });
        }
        this.postState();
    }

    private async send(text: string, attach: boolean): Promise<void> {
        if (this.busy) { throw new Error('Une réponse est déjà en cours.'); }
        this.busy = true;
        this.controller = new AbortController();
        this.postState();
        try {
            const model = await this.session.model();
            let content = redact(text);
            if (attach) {
                const editor = this.lastEditor;
                if (!editor) { throw new Error('Aucun fichier actif à joindre.'); }
                assertSendable(editor.document);
                const code = redact(editor.document.getText(editor.selection.isEmpty ? undefined : editor.selection));
                const limit = Math.max(500, Math.floor(model.budget.inputChars * 0.6) - content.length);
                content += `${CONTEXT_MARK}${vscode.workspace.asRelativePath(editor.document.uri)}\n${code.slice(0, limit)}` +
                    (code.length > limit ? '\n[tronqué]' : '');
                if (code.length > limit) { this.post({ type: 'event', text: 'Fichier tronqué pour respecter la limite du modèle.' }); }
            }
            let id = this.conversation;
            if (!id) {
                const created = await this.session.client.createSession();
                id = created.session_uuid;
                await this.setConversation(id);
                this.title = text.slice(0, 60);
            }
            const reply = await this.session.client.sendInSession(id, content, { model: model.id, max_tokens: model.budget.outputTokens, signal: this.controller.signal });
            this.post({ type: 'message', role: 'assistant', content: reply.content });
            const b = reply.billing;
            if (b?.credits_charged) { this.post({ type: 'event', text: `${b.credits_charged} crédit(s) débité(s), ${b.credits_remaining} restant(s).` }); }
            if (reply.finish_reason === 'length') { this.post({ type: 'event', text: 'Réponse coupée par la limite du modèle.' }); }
            this.changed.fire();
        } finally {
            this.busy = false;
        }
    }

    private html(webview: vscode.Webview, media: vscode.Uri): string {
        const nonce = crypto.randomBytes(16).toString('base64');
        const uri = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, f)).toString();
        return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('chat.css')}"></head>
<body>
<header><span id="title">Nouvelle conversation</span><button id="model" title="Choisir le modèle">modèle</button><button id="new" title="Nouvelle conversation">＋</button></header>
<main id="log" aria-live="polite"></main>
<div id="busy" hidden><span class="dot"></span> Mindus travaille…</div>
<footer>
<button id="connect" hidden>Connecter mon compte Mindus Forge</button>
<textarea id="input" rows="3" maxlength="20000" placeholder="Votre demande… (Entrée pour envoyer)"></textarea>
<div class="row"><label><input type="checkbox" id="agent"> Agent</label><label><input type="checkbox" id="attach"> Fichier actif</label>
<span class="grow"></span><button id="stop" hidden>Arrêter</button><button id="send">Envoyer</button></div>
</footer>
<script nonce="${nonce}" src="${uri('chat.js')}"></script>
</body></html>`;
    }
}
