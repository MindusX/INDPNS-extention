import * as vscode from 'vscode';
import { ApiError } from '../api/mindusClient';
import { AgentHost, AgentRunner, newTask, Task } from '../core/agentRunner';
import { Change, FileTools } from '../core/fileTools';
import { ProjectIndex } from '../core/projectIndex';
import { runShell } from '../core/process';
import { confirm, PreviewProvider, requireTrust, showDocument, workspaceRoot } from './ui';
import { Session } from './session';

const setting = <T>(k: string, d: T) => vscode.workspace.getConfiguration('mindus-forge').get<T>(k, d);

export class AgentService {
    tasks: Task[] = [];
    private controller?: AbortController;
    private busy = false;
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChange = this.changed.event;
    private readonly logged = new vscode.EventEmitter<string>();
    readonly onDidLog = this.logged.event;

    constructor(private readonly context: vscode.ExtensionContext, private readonly session: Session,
        private readonly preview: PreviewProvider, private readonly output: vscode.OutputChannel) {}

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

    async start(goal: string): Promise<void> {
        const task = newTask(goal.trim());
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
            this.emit(`Agent démarré avec ${model.id}.`);
            await this.save();
            await runner.run(task, this.controller.signal);
        } finally {
            this.busy = false;
            await this.save();
            void this.session.refresh();
        }
    }

    private emit(message: string): void {
        this.output.appendLine(message);
        this.logged.fire(message);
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
                        this.emit(`Limite par minute atteinte : pause de ${wait} s.`);
                        await new Promise<void>((resolve, reject) => {
                            const t = setTimeout(resolve, wait * 1000);
                            signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('annulé')); }, { once: true });
                        });
                    }
                }
            },
            approvePlan: async plan => {
                await showDocument(`# Plan proposé par l’agent\n\n${plan}`);
                return confirm('Approuver le plan de l’agent ?', 'Approuver', 'Le plan est affiché dans l’éditeur.');
            },
            approveChange: async (change, mustConfirm) => this.approveChange(root, change, mustConfirm),
            approveCommand: async command => confirm('Exécuter cette commande sur votre machine ?', 'Exécuter',
                `${command}\n\nDossier : ${root}`),
            runCommand: async (command, signal) => {
                this.output.show(true);
                this.output.appendLine(`\n$ ${command}`);
                return runShell(command, root, setting('terminal.timeoutSeconds', 180) * 1000, signal, s => this.output.append(s));
            },
            onUpdate: async (_task, message) => { this.emit(message); await this.save(); },
        };
    }

    private async approveChange(root: string, change: Change, mustConfirm: boolean): Promise<boolean> {
        const target = vscode.Uri.joinPath(vscode.Uri.file(root), change.path).fsPath;
        if (vscode.workspace.textDocuments.some(d => d.isDirty && d.uri.fsPath === target)) {
            void vscode.window.showWarningMessage(`Mindus Forge : ${change.path} a des modifications non enregistrées. Enregistrez-les puis reprenez la tâche.`);
            return false;
        }
        if (!mustConfirm && setting<string>('agent.approval', 'each') === 'plan') { return true; }
        await this.preview.diff(change.path, change.before ?? '', change.after ?? '');
        const what = change.after === null ? 'Supprimer' : change.before === null ? 'Créer' : 'Modifier';
        return confirm(`${what} ${change.path} ?`, what, 'La comparaison est ouverte dans l’éditeur.');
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
        void vscode.window.showInformationMessage(`Restaurés : ${r.restored.join(', ') || 'aucun'}.` +
            (r.skipped.length ? ` Non touchés (modifiés depuis) : ${r.skipped.join(', ')}.` : ''));
    }

    async remove(id: string): Promise<void> {
        const task = this.tasks.find(t => t.id === id);
        if (!task || task.status === 'running') { return; }
        if (!await confirm('Supprimer cette tâche et ses sauvegardes ?', 'Supprimer')) { return; }
        this.tasks = this.tasks.filter(t => t !== task);
        await this.save();
    }
}
