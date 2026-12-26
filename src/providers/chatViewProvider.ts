/** Panneau de conversation : messages, cartes d'agent, approbations, historique, contexte et modèle. */
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { ApiError } from '../api/mindusClient';
import { Task } from '../core/agentRunner';
import { lineDiff } from '../core/diff';
import { FileTools } from '../core/fileTools';
import { ProjectIndex } from '../core/projectIndex';
import { redact } from '../core/security';
import { AgentService } from '../services/agentService';
import { Session } from '../services/session';
import { Action, ApprovalRequest, Surface } from '../services/surface';
import { PageName, PAGES, Pages } from './pages';
import { assertSendable, confirm, workspaceRoot } from '../services/ui';

export const CONTEXT_MARK = '\n\n--- Fichier joint ---\n';

type Kind = 'user' | 'assistant' | 'note' | 'error' | 'approval' | 'task';
export interface Item {
    id: string; kind: Kind; text?: string; taskId?: string;
    actions?: { id: string; label: string }[];
    approval?: Omit<ApprovalRequest, 'view'> & { status: 'pending' | 'approved' | 'rejected'; viewId?: string };
}

const SIMPLE = ['ready', 'stop', 'new', 'connect', 'attach', 'newTask'] as const;
export type Incoming =
    | { type: typeof SIMPLE[number] }
    | { type: 'send'; text: string; agent: boolean; activeFile: boolean }
    | { type: 'copy' | 'insert' | 'search'; text: string }
    | { type: 'nav'; page: PageName | 'chat' }
    | { type: 'open' | 'rename' | 'delete' | 'action' | 'detach' | 'model' | 'link' | 'showTask' | 'node'; id: string }
    | { type: 'approve'; id: string; ok: boolean }
    | { type: 'task'; id: string; op: 'diff' | 'undo' | 'resume' | 'rerun' | 'delete'; path?: string };

/** Validation stricte : tout message inattendu est ignoré. */
export function parseMessage(m: unknown): Incoming | undefined {
    if (!m || typeof m !== 'object') { return undefined; }
    const o = m as Record<string, unknown>;
    const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
    const simple = SIMPLE.find(t => t === o.type);
    if (simple) { return { type: simple }; }
    switch (o.type) {
        case 'send':
            return str(o.text, 20_000) && o.text.trim() ? { type: 'send', text: o.text, agent: o.agent === true, activeFile: o.activeFile === true } : undefined;
        case 'copy': case 'insert':
            return str(o.text, 200_000) && o.text ? { type: o.type, text: o.text } : undefined;
        case 'search':
            return str(o.text, 200) ? { type: 'search', text: o.text } : undefined;
        case 'nav': {
            const page = (['chat', ...PAGES] as const).find(x => x === o.page);
            return page ? { type: 'nav', page } : undefined;
        }
        case 'open': case 'rename': case 'delete': case 'action': case 'detach': case 'showTask': case 'node':
            return str(o.id, 1024) && o.id ? { type: o.type, id: o.id } : undefined;
        case 'model':
            return str(o.id, 200) ? { type: 'model', id: o.id } : undefined;
        case 'link':
            return str(o.id, 2000) && /^https?:\/\//i.test(o.id) ? { type: 'link', id: o.id } : undefined;
        case 'approve':
            return str(o.id, 64) && typeof o.ok === 'boolean' ? { type: 'approve', id: o.id, ok: o.ok } : undefined;
        case 'task': {
            const op = (['diff', 'undo', 'resume', 'rerun', 'delete'] as const).find(x => x === o.op);
            return str(o.id, 64) && op ? { type: 'task', id: o.id, op, path: str(o.path, 1024) ? o.path : undefined } : undefined;
        }
        default: return undefined;
    }
}

const STATUS: Record<string, string> = {
    pending: 'En attente', done: 'Réussi', failed: 'Échec', cancelled: 'Annulé', paused: 'En pause',
};

export class ChatViewProvider implements vscode.WebviewViewProvider, Surface {
    static readonly id = 'mindusForge.chat';
    private view?: vscode.WebviewView;
    private items: Item[];
    private attachments: string[] = [];
    private title: string;
    private readonly pending = new Map<string, (ok: boolean) => void>();
    private readonly actions = new Map<string, () => unknown>();
    private readonly controllers = new Set<AbortController>();
    private readonly labels: string[] = [];
    private lastEditor = vscode.window.activeTextEditor;
    private seq = 0;
    private page: PageName | 'chat' = 'chat';
    private readonly pages: Pages;
    private readonly changed = new vscode.EventEmitter<void>();
    /** Une conversation a été créée, renommée ou supprimée. */
    readonly onDidChange = this.changed.event;

    constructor(private readonly context: vscode.ExtensionContext, private readonly session: Session,
        private readonly agent: AgentService) {
        this.pages = new Pages(session);
        // Restaure le fil ; les boutons liés à du code en mémoire ne survivent pas à un rechargement.
        this.items = context.workspaceState.get<Item[]>('timeline', []).filter(i => i.kind !== 'approval');
        this.title = context.workspaceState.get<string>('title', 'Nouvelle conversation');
        context.subscriptions.push(
            vscode.window.onDidChangeActiveTextEditor(e => { if (e) { this.lastEditor = e; this.postState(); } }),
            session.onDidChange(() => { this.postState(); void this.refreshPage('account', 'settings', 'history'); }),
            agent.onDidChange(() => { this.postTasks(); this.postState(); void this.refreshPage('agent'); }));
    }

    private get conversation(): string | undefined { return this.context.workspaceState.get<string>('conversation'); }
    private setConversation(id: string | undefined) { return this.context.workspaceState.update('conversation', id); }
    get busy(): boolean { return this.controllers.size > 0 || this.agent.busy; }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        view.webview.html = this.html(view.webview, media);
        view.webview.onDidReceiveMessage(m => this.handle(m));
        view.onDidDispose(() => { this.view = undefined; });
    }

    /** Affiche la vue sur la conversation. */
    async focus(): Promise<void> {
        this.reveal('chat');
        await vscode.commands.executeCommand(`${ChatViewProvider.id}.focus`);
    }

    private reveal(page: PageName | 'chat'): void {
        this.page = page;
        this.post({ type: 'nav', page });
    }

    /** Ouvre un espace du menu dans la même vue, sans toucher à la conversation. */
    async show(page: PageName | 'chat'): Promise<void> {
        this.reveal(page);
        if (page !== 'chat') { await this.loadPage(page); }
    }

    /** Recharge la page affichée si elle fait partie de la liste. */
    async refreshPage(...pages: PageName[]): Promise<void> {
        if (this.page !== 'chat' && pages.includes(this.page)) { await this.loadPage(this.page); }
    }

    private async loadPage(page: PageName): Promise<void> {
        try {
            if (page === 'history') { await this.showHistory(); return; }
            if (page === 'agent') {
                this.post({ type: 'page', page, tasks: this.agent.tasks.map(t => this.taskModel(t)),
                    approval: this.pending.size > 0 });
                return;
            }
            this.post({ type: 'page', page, rows: await this.pages.rows(page) });
        } catch (e) {
            this.post({ type: 'page', page, error: redact((e as Error).message) });
        }
    }

    setMode(mode: 'chat' | 'agent'): void { this.post({ type: 'mode', mode }); }

    private post(message: unknown): void { void this.view?.webview.postMessage(message); }

    private save(): void {
        const kept = this.items.filter(i => i.kind !== 'approval').slice(-100)
            .map(i => ({ ...i, actions: undefined }));
        void this.context.workspaceState.update('timeline', kept);
        void this.context.workspaceState.update('title', this.title);
    }

    private add(item: Omit<Item, 'id'>): Item {
        const full = { id: `${Date.now().toString(36)}-${++this.seq}`, ...item };
        this.items.push(full);
        this.post({ type: 'item', item: this.viewModel(full) });
        this.save();
        return full;
    }

    private register(actions?: Action[]): Item['actions'] {
        return actions?.map(a => {
            const id = crypto.randomBytes(8).toString('hex');
            this.actions.set(id, a.run);
            return { id, label: a.label };
        });
    }

    private viewModel(item: Item): unknown {
        if (item.kind !== 'task') { return item; }
        const task = this.agent.tasks.find(t => t.id === item.taskId);
        return { ...item, task: task ? this.taskModel(task) : undefined };
    }

    private taskModel(t: Task) {
        const waiting = this.pending.size > 0;
        const status = t.status !== 'running' ? STATUS[t.status] : waiting ? 'Approbation nécessaire'
            : t.plan ? 'En cours' : 'Analyse';
        const files = [...new Set(t.changes.map(c => c.path))].map(path => {
            const all = t.changes.filter(c => c.path === path);
            const d = lineDiff(all[0].before, all[all.length - 1].after);
            return { path, added: d.added, removed: d.removed };
        });
        return { id: t.id, goal: t.goal, state: t.status, status: t.status === 'running' && t.plan && !t.log.length ? 'Plan préparé' : status,
            steps: t.steps, plan: t.plan, log: t.log, files, commands: t.commands };
    }

    private postTasks(): void {
        for (const item of this.items) {
            if (item.kind === 'task') { this.post({ type: 'item', item: this.viewModel(item) }); }
        }
    }

    private postState(): void {
        const editor = this.lastEditor;
        this.post({
            type: 'state', connected: !!this.session.profile, busy: this.busy, label: this.labels[this.labels.length - 1] ?? '',
            title: this.title, model: this.session.selected,
            models: this.session.models.map(m => ({
                id: m.id, name: m.display_name || m.id,
                info: `${m.tier} · ${m.is_free ? 'gratuit' : `${m.api_limits?.min_credits_per_request ?? 1}+ crédit(s)`} · ${m.api_limits?.max_input_tokens ?? '?'} jetons · ${m.api_limits?.requests_per_day ?? '?'}/jour`,
                available: m.is_available && m.api_limits?.chat_enabled !== false,
            })),
            attachments: this.attachments,
            activeFile: editor ? vscode.workspace.asRelativePath(editor.document.uri) : '',
        });
    }

    private render(): void {
        this.post({ type: 'reset', items: this.items.map(i => this.viewModel(i)) });
        this.postState();
    }

    // ---- Surface ----
    say(markdown: string, actions?: Action[]): void {
        this.add({ kind: 'assistant', text: markdown, actions: this.register(actions) });
    }
    note(text: string): void { this.add({ kind: 'note', text }); }
    private error(text: string, actions?: Action[]): void {
        this.add({ kind: 'error', text: redact(text), actions: this.register(actions) });
        this.reveal('chat');
    }

    taskChanged(task: Task): void {
        if (!this.items.some(i => i.kind === 'task' && i.taskId === task.id)) { this.add({ kind: 'task', taskId: task.id }); }
        this.postTasks();
        this.postState();
    }

    approve(request: ApprovalRequest, signal?: AbortSignal): Promise<boolean> {
        if (signal?.aborted) { return Promise.resolve(false); }
        const { view, ...shown } = request;
        const viewId = view ? this.register([{ label: '', run: view }])![0].id : undefined;
        const item = this.add({ kind: 'approval', approval: { ...shown, viewId, status: 'pending' } });
        void this.focus();
        return new Promise<boolean>(resolve => {
            const done = (ok: boolean) => {
                if (!this.pending.delete(item.id)) { return; }
                signal?.removeEventListener('abort', onAbort);
                item.approval!.status = ok ? 'approved' : 'rejected';
                this.post({ type: 'item', item });
                resolve(ok);
                this.postTasks();
                void this.refreshPage('agent');
            };
            const onAbort = () => done(false);
            signal?.addEventListener('abort', onAbort);
            this.pending.set(item.id, done);
            this.postTasks();
            void this.refreshPage('agent');
        });
    }

    async run<T>(label: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
        const controller = new AbortController();
        this.controllers.add(controller);
        this.labels.push(label);
        await this.focus();
        this.postState();
        try {
            return await work(controller.signal);
        } finally {
            this.controllers.delete(controller);
            this.labels.pop();
            this.postState();
        }
    }

    cancel(): void {
        for (const c of this.controllers) { c.abort(); }
        for (const done of [...this.pending.values()]) { done(false); }
        this.agent.stop();
    }

    // ---- Conversations ----
    async newConversation(): Promise<void> {
        if (this.busy) { throw new Error('Annulez d’abord la génération en cours.'); }
        await this.setConversation(undefined);
        this.items = []; this.attachments = []; this.actions.clear();
        this.title = 'Nouvelle conversation';
        this.save();
        this.render();
    }

    async open(id: string): Promise<void> {
        if (this.busy) { throw new Error('Annulez d’abord la génération en cours.'); }
        const s = await this.session.client.getSession(id);
        await this.setConversation(id);
        this.title = s.title;
        this.items = s.messages.map((m, i): Item => ({ id: `s${i}`, kind: m.role === 'user' ? 'user' : 'assistant', text: m.content.split(CONTEXT_MARK)[0] }));
        this.attachments = [];
        this.save();
        this.render();
    }

    async rename(id: string): Promise<void> {
        const title = (await vscode.window.showInputBox({ prompt: 'Nouveau titre de la conversation' }))?.trim().slice(0, 255);
        if (!title) { return; }
        await this.session.client.renameSession(id, title);
        if (id === this.conversation) { this.title = title; this.save(); this.postState(); }
        this.changed.fire();
    }

    async remove(id: string): Promise<void> {
        if (!await confirm('Supprimer cette conversation ?', 'Supprimer', 'Elle sera aussi supprimée de votre compte en ligne. Action irréversible.')) { return; }
        await this.session.client.deleteSession(id);
        if (id === this.conversation) { await this.newConversation(); }
        this.changed.fire();
    }

    async showHistory(): Promise<void> {
        if (this.page !== 'history') { this.reveal('history'); }
        let conversations: { id: string; title: string; date: string }[] = [], error = '';
        try {
            if (this.session.profile) {
                const r = await this.session.client.listSessions(0, 100);
                conversations = r.sessions.map(s => ({ id: s.session_uuid, title: s.title || 'Sans titre', date: s.updated_at?.slice(0, 10) ?? '' }));
            } else { error = 'Connectez votre compte pour retrouver vos conversations.'; }
        } catch (e) { error = `Synchronisation impossible : ${(e as Error).message}`; }
        this.post({ type: 'page', page: 'history', conversations, error });
    }

    // ---- Messages de la vue ----
    async handle(raw: unknown): Promise<void> {
        const m = parseMessage(raw);
        if (!m) { return; }
        try {
            switch (m.type) {
                case 'ready': this.render(); await this.show(this.page); break;
                case 'nav': await this.show(m.page); break;
                case 'search': this.post({ type: 'search', query: m.text, rows: await this.pages.search(m.text) }); break;
                case 'node': {
                    const before = this.items.length;
                    await this.pages.open(m.id);
                    // Une réponse arrivée dans la conversation doit être visible.
                    if (this.items.length > before) { this.reveal('chat'); } else { await this.refreshPage('account', 'settings'); }
                    break;
                }
                case 'newTask': await vscode.commands.executeCommand('mindus-forge.newTask'); break;
                case 'stop': this.cancel(); break;
                case 'new': await this.newConversation(); await this.show('chat'); break;
                case 'connect': await this.session.connect(); break;
                case 'open': await this.open(m.id); await this.show('chat'); break;
                case 'rename': await this.rename(m.id); await this.showHistory(); break;
                case 'delete': await this.remove(m.id); await this.showHistory(); break;
                case 'model': await this.session.select(m.id); break;
                case 'attach': await this.pickFiles(); break;
                case 'detach': this.attachments = this.attachments.filter(a => a !== m.id); this.postState(); break;
                case 'action': await this.actions.get(m.id)?.(); break;
                case 'approve': this.pending.get(m.id)?.(m.ok); break;
                case 'copy': await vscode.env.clipboard.writeText(m.text); break;
                case 'link': await vscode.env.openExternal(vscode.Uri.parse(m.id)); break;
                case 'insert': {
                    const editor = this.lastEditor;
                    if (!editor) { throw new Error('Aucun éditeur ouvert.'); }
                    await editor.edit(b => b.replace(editor.selection, m.text));
                    break;
                }
                case 'showTask': {
                    const task = this.agent.tasks.find(t => t.id === m.id);
                    if (task) { this.reveal('chat'); this.taskChanged(task); }
                    break;
                }
                case 'task': await this.taskAction(m.id, m.op, m.path); break;
                case 'send':
                    if (this.busy) { throw new Error('Une génération est déjà en cours.'); }
                    if (m.agent) { await this.startAgent(m.text); } else { await this.send(m.text, m.activeFile); }
                    break;
            }
        } catch (e) {
            this.error((e as Error).message);
        }
        this.postState();
    }

    private async taskAction(id: string, op: 'diff' | 'undo' | 'resume' | 'rerun' | 'delete', path?: string): Promise<void> {
        if (op === 'diff' && path) { await this.agent.showDiff(id, path); }
        else if (op === 'undo') { await this.agent.undo(id); }
        else if (op === 'delete') { await this.agent.remove(id); this.postTasks(); }
        else if (op === 'resume') { await this.agent.resume(id); }
        else if (op === 'rerun') {
            const task = this.agent.tasks.find(t => t.id === id);
            if (task) { await this.agent.start(task.goal); }
        }
    }

    async startAgent(goal: string): Promise<void> {
        await this.focus();
        const previous = this.items.filter(i => i.kind === 'assistant' || i.kind === 'user').slice(-4)
            .map(i => `${i.kind}: ${i.text?.slice(0, 500)}`).join('\n');
        if (this.title === 'Nouvelle conversation') { this.title = goal.slice(0, 60); }
        this.add({ kind: 'user', text: goal });
        await this.agent.start(goal, previous);
    }

    private async pickFiles(): Promise<void> {
        const index = new ProjectIndex(workspaceRoot(), vscode.workspace.getConfiguration('mindus-forge').get<string[]>('exclude', []));
        await index.refresh();
        const picked = await vscode.window.showQuickPick(index.list().map(f => f.path), { canPickMany: true, title: 'Fichiers à joindre (5 maximum)' });
        if (picked) { this.attachments = [...new Set([...this.attachments, ...picked])].slice(0, 5); }
        this.postState();
    }

    /** Fichiers choisis par l'utilisateur, secrets masqués, limités au budget du modèle. */
    private async buildContext(activeFile: boolean, room: number): Promise<string> {
        const parts: { name: string; text: string }[] = [];
        if (activeFile) {
            const editor = this.lastEditor;
            if (!editor) { throw new Error('Aucun fichier actif à joindre.'); }
            assertSendable(editor.document);
            parts.push({ name: vscode.workspace.asRelativePath(editor.document.uri),
                text: editor.document.getText(editor.selection.isEmpty ? undefined : editor.selection) });
        }
        if (this.attachments.length) {
            const files = new FileTools(workspaceRoot());
            for (const name of this.attachments) { parts.push({ name, text: await files.read(name) }); }
        }
        if (!parts.length) { return ''; }
        const each = Math.max(300, Math.floor(room / parts.length));
        if (parts.some(p => p.text.length > each)) { this.note('Contexte tronqué pour respecter la limite du modèle.'); }
        return CONTEXT_MARK + parts.map(p => `### ${p.name}\n${redact(p.text).slice(0, each)}`).join('\n\n');
    }

    private async send(text: string, activeFile: boolean): Promise<void> {
        await this.run('Génération de la réponse…', async signal => {
            const model = await this.session.model();
            const last = this.items[this.items.length - 1];
            const local = last?.kind === 'assistant' && !last.id.startsWith('s') && this.items[this.items.length - 2]?.kind !== 'user' ? last.text : undefined;
            if (this.title === 'Nouvelle conversation') { this.title = text.slice(0, 60); }
            this.add({ kind: 'user', text });
            try {
                let content = redact(text);
                content += await this.buildContext(activeFile, Math.floor(model.budget.inputChars * 0.6) - content.length);
                // Un rapport local (explication, Git…) n'est pas connu du serveur : on le rappelle.
                if (local) { content += `${CONTEXT_MARK}### Réponse précédente\n${redact(local).slice(0, Math.floor(model.budget.inputChars * 0.2))}`; }
                let id = this.conversation;
                if (!id) {
                    id = (await this.session.client.createSession()).session_uuid;
                    await this.setConversation(id);
                }
                const reply = await this.session.client.sendInSession(id, content, { model: model.id, max_tokens: model.budget.outputTokens, signal });
                this.add({ kind: 'assistant', text: reply.content });
                this.attachments = [];
                const b = reply.billing;
                if (b?.credits_charged) { this.note(`${b.credits_charged} crédit(s) débité(s), ${b.credits_remaining} restant(s).`); }
                if (reply.finish_reason === 'length') { this.note('Réponse interrompue par la limite de sortie du modèle.'); }
                this.changed.fire();
            } catch (e) {
                if (e instanceof ApiError && e.code === 'ABORTED') { this.note('Génération annulée. Le serveur peut avoir déjà traité la demande.'); return; }
                if (e instanceof ApiError && e.status === 401) { await this.session.refresh(); }
                this.error((e as Error).message, [{ label: 'Réessayer', run: () => this.send(text, activeFile) }]);
            }
        });
    }

    private html(webview: vscode.Webview, media: vscode.Uri): string {
        const nonce = crypto.randomBytes(16).toString('base64');
        const uri = (...f: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(media, ...f)).toString();
        const script = (...f: string[]) => `<script nonce="${nonce}" src="${uri(...f)}"></script>`;
        const icon = (d: string) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
        return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('chat.css')}"></head>
<body>
<header>
<button class="icon" id="back" title="Retour au chat" aria-label="Retour au chat" hidden>${icon('M10 3 5 8l5 5')}</button>
<img id="logo" src="${uri('icon.png')}" alt="Mindus Forge">
<div id="heading"><strong id="pageTitle">Mindus Chat</strong><span id="title">Nouvelle conversation</span></div>
<button class="icon" id="history" title="Historique" aria-label="Historique">${icon('M8 2a6 6 0 1 1-5.6 3.9M2 2v4h4M8 5v3.5l2.5 1.5')}</button>
<button class="icon" id="new" title="Nouvelle conversation" aria-label="Nouvelle conversation">${icon('M8 3v10M3 8h10')}</button>
<button class="icon" id="menuButton" title="Menu" aria-label="Menu" aria-haspopup="menu" aria-expanded="false">${icon('M2.5 4h11M2.5 8h11M2.5 12h11')}</button>
</header>
<nav id="menu" role="menu" aria-label="Fonctionnalités Mindus Forge" hidden></nav>
<section id="page" hidden></section>
<main id="log" aria-live="polite"></main>
<div id="busy" hidden><span class="dots"><i></i><i></i><i></i></span><span id="busyLabel"></span></div>
<footer>
<button id="connect" class="primary" hidden>Connecter mon compte Mindus Forge</button>
<div id="composer">
<div id="chips"></div>
<textarea id="input" rows="2" maxlength="20000" placeholder="Demandez à Mindus Forge…" aria-label="Votre message"></textarea>
<div class="toolbar">
<button class="icon" id="attach" title="Joindre des fichiers du projet" aria-label="Joindre des fichiers">${icon('M11 4.5 6 9.5a1.5 1.5 0 0 0 2 2l5-5a3 3 0 0 0-4-4l-5.5 5.5a4.2 4.2 0 0 0 6 6L13 10.500')}</button>
<select id="mode" aria-label="Mode"><option value="chat">Chat</option><option value="agent">Agent</option></select>
<select id="model" aria-label="Modèle"></select>
<button class="icon primary" id="send" title="Envoyer (Entrée)" aria-label="Envoyer">${icon('M2.5 8 14 2.5 11 13.5 7.5 9.5zM7.5 9.5 14 2.5')}</button>
<button class="icon primary" id="stop" title="Annuler (Échap)" aria-label="Annuler la génération" hidden>${icon('M4 4h8v8H4z')}</button>
</div></div>
</footer>
${script('vendor', 'markdown-it.min.js')}${script('vendor', 'purify.min.js')}${script('vendor', 'highlight.min.js')}${script('chat.js')}${script('nav.js')}
</body></html>`;
    }
}
