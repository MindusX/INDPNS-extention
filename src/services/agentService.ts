import * as vscode from 'vscode';
import { ApiError } from '../api/mindusClient';
import { AgentHost, AgentRunner, newTask, Task } from '../core/agentRunner';
import { Change, FileTools } from '../core/fileTools';
import { ProjectIndex } from '../core/projectIndex';
import { runShell } from '../core/process';
import { lineDiff } from '../core/diff';
import { confirm, PreviewProvider, requireTrust, workspaceRoot } from './ui';
import { Surface } from './surface';
import { Session } from './session';

const setting = <T>(k: string, d: T) => vscode.workspace.getConfiguration('mindus-forge').get<T>(k, d);

export class AgentService {
    tasks: Task[] = [];
    private controller?: AbortController;
    busy = false;
    private surface!: Surface;
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChange = this.changed.event;

    constructor(private readonly context: vscode.ExtensionContext, private readonly session: Session,
        private readonly preview: PreviewProvider, private readonly output: vscode.OutputChannel) {}

    /** Le chat est le seul endroit où l'agent affiche quelque chose. */
    attach(surface: Surface): void { this.surface = surface; }

    async showDiff(id: string, file: string): Promise<void> {
        const changes = this.tasks.find(t => t.id === id)?.changes.filter(c => c.path === file) ?? [];
        if (changes.length) { await this.preview.diff(file, changes[0].before ?? '', changes[changes.length - 1].after ?? ''); }
    }

    private get store(): vscode.Uri | undefined {
        return this.context.storageUri && vscode.Uri.joinPath(this.context.storageUri, 'tasks.json');
    }

    async load(): Promise<void> {
        if (!this.store) { return; }
        try {
            const data = JSON.parse(Buffer.from(await vscode.workspace.fs.readFile(this.store)).toString('utf8'));
            if (Array.isArray(data)) { this.tasks = data; }
        } catch { /* premier lancement */ }
        for (const t of this.tasks) { if (t.status === 'running') { t.status = 'paused'; } }
        this.changed.fire();
    }

    private async save(): Promise<void> {
        this.changed.fire();
        if (!this.store || !this.context.storageUri) { return; }
        this.tasks = this.tasks.slice(0, 20);
        await vscode.workspace.fs.createDirectory(this.context.storageUri);
        await vscode.workspace.fs.writeFile(this.store, Buffer.from(JSON.stringify(this.tasks), 'utf8'));
    }

    stop(): void { this.controller?.abort(); }

    async start(goal: string, context = ''): Promise<void> {
        const task = newTask(goal.trim());
        task.context = context || undefined;
        this.tasks.unshift(task);
        await this.run(task);
    }

    async resume(id: string): Promise<void> {
        const task = this.tasks.find(t => t.id === id);
        if (task && task.status !== 'done') { await this.run(task); }
    }

    private async run(task: Task): Promise<void> {
        requireTrust();
        const root = workspaceRoot();
        if (this.busy) { throw new Error('Une tâche est déjà en cours.'); }
        this.busy = true;
        this.controller = new AbortController();
        try {
            const model = await this.session.model(true);
            const files = new FileTools(root);
            const index = new ProjectIndex(root, setting<string[]>('exclude', []));
            const runner = new AgentRunner(files, index, this.host(root, model.id), model.budget, setting('agent.maxSteps', 25));
            this.output.appendLine(`Agent démarré avec ${model.id}.`);
            task.status = 'running';
            await this.save();
            this.surface.taskChanged(task);
            await runner.run(task, this.controller.signal);
            if ((task.status as Task['status']) === 'done' && task.report) { this.surface.say(task.report); }
        } catch (e) {
            if (task.status !== 'done') { task.status = 'failed'; }
            throw e;
        } finally {
            this.busy = false;
            await this.save();
            this.surface.taskChanged(task);
            void this.session.refresh();
        }
    }

    private host(root: string, model: string): AgentHost {
        return {
            chat: async (messages, system, maxTokens, signal) => {
                for (let attempt = 0; ; attempt++) {
                    try {
                        return await this.session.client.chat(messages, { model, system, max_tokens: maxTokens, temperature: 0.2, signal });
                    } catch (e) {
                        const wait = e instanceof ApiError && ['MODEL_RATE_LIMITED', 'RATE_LIMITED'].includes(e.code) ? e.retryAfter ?? 20 : 0;
                        if (!wait || wait > 90 || attempt >= 3) { throw e; }
                        this.surface.note(`Limite par minute atteinte : pause de ${wait} s.`);
                        await new Promise<void>((resolve, reject) => {
                            const t = setTimeout(resolve, wait * 1000);
                            signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('annulé')); }, { once: true });
                        });
                    }
                }
            },
            approvePlan: async plan => this.surface.approve(
                { title: 'Plan préparé', ok: 'Approuver', markdown: plan }, this.controller?.signal),
            approveChange: async (change, mustConfirm) => this.approveChange(root, change, mustConfirm),
            approveCommand: async command => this.surface.approve(
                { title: 'Exécuter cette commande sur votre machine ?', ok: 'Exécuter', detail: `${command}\n\nDossier : ${root}` }, this.controller?.signal),
            runCommand: async (command, signal) => {
                this.output.show(true);
                this.output.appendLine(`\n$ ${command}`);
                return runShell(command, root, setting('terminal.timeoutSeconds', 180) * 1000, signal, s => this.output.append(s));
            },
            onUpdate: async (task, message) => {
                this.output.appendLine(message);
                if (task.status === 'failed' || task.status === 'paused') { this.surface.note(message); }
                await this.save();
                this.surface.taskChanged(task);
            },
        };
    }

    private async approveChange(root: string, change: Change, mustConfirm: boolean): Promise<boolean> {
        const target = vscode.Uri.joinPath(vscode.Uri.file(root), change.path).fsPath;
        if (vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.fsPath === target)) {
            this.surface.note(`${change.path} a des modifications non enregistrées. Enregistrez-les puis reprenez la tâche.`);
            return false;
        }
        if (!mustConfirm && setting<string>('agent.approval', 'each') === 'plan') { return true; }
        const what = change.after === null ? 'Supprimer' : change.before === null ? 'Créer' : 'Modifier';
        return this.surface.approve({
            title: `${what} ${change.path} ?`, ok: what, diff: lineDiff(change.before, change.after),
            view: () => this.preview.diff(change.path, change.before ?? '', change.after ?? ''),
        }, this.controller?.signal);
    }

    async undo(id: string): Promise<void> {
        requireTrust();
        const task = this.tasks.find(t => t.id === id);
        if (!task?.changes.length) { throw new Error('Rien à restaurer pour cette tâche.'); }
        if (this.busy) { throw new Error('Arrêtez d’abord la tâche en cours.'); }
        const names = [...new Set(task.changes.map(c => c.path))];
        if (!await confirm(`Restaurer ${names.length} fichier(s) ?`, 'Restaurer', names.join('\n'))) { return; }
        const r = await new FileTools(workspaceRoot()).undo(task.changes);
        task.changes = [];
        await this.save();
        this.surface.note(`Restaurés : ${r.restored.join(', ') || 'aucun'}.` +
            (r.skipped.length ? ` Non touchés (modifiés depuis) : ${r.skipped.join(', ')}.` : ''));
        this.surface.taskChanged(task);
    }

    async remove(id: string): Promise<void> {
        const task = this.tasks.find(t => t.id === id);
        if (!task || task.status === 'running') { return; }
        if (!await confirm('Supprimer cette tâche et ses sauvegardes ?', 'Supprimer')) { return; }
        this.tasks = this.tasks.filter(t => t !== task);
        await this.save();
    }
}
