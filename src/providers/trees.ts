import * as path from 'path';
import * as vscode from 'vscode';
import { Session as ChatSessionInfo } from '../api/types';
import { ProjectIndex } from '../core/projectIndex';
import { AgentService } from '../services/agentService';
import { Session } from '../services/session';
import { workspaceRoot } from '../services/ui';

export class Node extends vscode.TreeItem {
    children?: Node[];
    ref?: string;
    constructor(label: string, o: Partial<{ icon: string; description: string; command: string; args: unknown[]; children: Node[]; context: string; ref: string; tooltip: string; open: boolean }> = {}) {
        super(label, o.children ? (o.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed) : vscode.TreeItemCollapsibleState.None);
        if (o.icon) { this.iconPath = new vscode.ThemeIcon(o.icon); }
        this.description = o.description;
        this.tooltip = o.tooltip;
        this.contextValue = o.context;
        this.children = o.children;
        this.ref = o.ref;
        if (o.command) { this.command = { command: o.command, title: label, arguments: o.args }; }
    }
}

export class Tree implements vscode.TreeDataProvider<Node> {
    private readonly changed = new vscode.EventEmitter<undefined>();
    readonly onDidChangeTreeData = this.changed.event;
    constructor(private readonly roots: () => Node[] | Promise<Node[]>) {}
    refresh(): void { this.changed.fire(undefined); }
    getTreeItem(n: Node): Node { return n; }
    async getChildren(n?: Node): Promise<Node[]> {
        if (n) { return n.children ?? []; }
        try { return await this.roots(); } catch (e) { return [new Node((e as Error).message, { icon: 'warning' })]; }
    }
}

const STATUS: Record<string, [string, string]> = {
    pending: ['En attente', 'clock'], running: ['En cours', 'sync~spin'], paused: ['En pause', 'debug-pause'],
    done: ['Terminée', 'pass'], failed: ['Échouée', 'error'], cancelled: ['Annulée', 'circle-slash'],
};

export function taskNodes(agent: AgentService): Node[] {
    const create = new Node('Nouvelle tâche…', { icon: 'add', command: 'mindus-forge.newTask' });
    return [create, ...agent.tasks.map(t => new Node(t.goal.slice(0, 60), {
        icon: STATUS[t.status][1], description: `${STATUS[t.status][0]} · ${t.steps} étapes`, context: 'task', ref: t.id, tooltip: t.goal,
        children: [
            ...t.log.map(l => new Node(l, { icon: 'chevron-right', tooltip: l })),
            ...[...new Set(t.changes.map(c => c.path))].map(p => new Node(p, { icon: 'diff', description: 'voir les changements',
                command: 'mindus-forge.showTaskDiff', args: [t.id, p] })),
        ],
    }))];
}

export function projectNodes(): () => Promise<Node[]> {
    let index: ProjectIndex | undefined;
    return async () => {
        const root = workspaceRoot();
        if (!index || index.root !== root) {
            index = new ProjectIndex(root, vscode.workspace.getConfiguration('mindus-forge').get<string[]>('exclude', []));
        }
        await index.refresh();
        const top: Node[] = [];
        const dirs = new Map<string, Node>();
        const into = (dir: string): Node[] => {
            if (dir === '.') { return top; }
            let node = dirs.get(dir);
            if (!node) {
                node = new Node(path.posix.basename(dir), { icon: 'folder', children: [] });
                dirs.set(dir, node);
                into(path.posix.dirname(dir)).push(node);
            }
            return node.children!;
        };
        for (const f of index.list()) {
            into(path.posix.dirname(f.path)).push(new Node(path.posix.basename(f.path), { icon: 'file',
                command: 'vscode.open', args: [vscode.Uri.joinPath(vscode.Uri.file(root), f.path)] }));
        }
        const frameworks = await index.frameworks();
        return [new Node('Rechercher…', { icon: 'search', command: 'mindus-forge.searchProject' }),
            new Node('Frameworks', { icon: 'library', description: frameworks.join(', ') || 'non détectés' }), ...top];
    };
}

export function assistantNodes(): Node[] {
    const item = (label: string, command: string, icon: string) => new Node(label, { command: `mindus-forge.${command}`, icon });
    const group = (label: string, icon: string, children: Node[]) => new Node(label, { icon, children });
    return [
        group('Code Assistant', 'code', [item('Expliquer', 'explain', 'question'), item('Corriger', 'fix', 'wrench'),
            item('Refactoriser', 'refactor', 'references'), item('Optimiser', 'optimize', 'rocket'), item('Documenter', 'document', 'book'),
            item('Revoir la sélection', 'review', 'eye'), item('Générer des tests', 'generateTests', 'beaker'),
            item('Générer du code…', 'generateCode', 'sparkle'), item('Convertir / migrer…', 'convert', 'arrow-swap'),
            item('Suggestions d’architecture', 'architecture', 'type-hierarchy'), item('Analyser le fichier', 'analyzeCode', 'search'),
            item('Générer un projet…', 'generateProject', 'new-folder')]),
        group('Code Execution', 'beaker', [item('Lancer les tests (local, confirmé)', 'runTests', 'play'),
            new Node('Sandbox distante : indisponible', { icon: 'circle-slash', tooltip: 'L’API Mindus Forge ne publie aucune route d’exécution de code.' })]),
        group('Web Research', 'globe', [item('Rechercher…', 'research', 'search')]),
        group('Terminal Assistant', 'terminal', [item('Demander des commandes…', 'terminal', 'terminal')]),
        group('Git Assistant', 'git-commit', [item('Statut', 'gitStatus', 'info'), item('Expliquer les changements', 'gitExplain', 'diff'), item('Vérifier avant commit', 'gitCheck', 'checklist'),
            item('Préparer un commit', 'gitCommit', 'git-commit'), item('Expliquer les conflits', 'gitConflicts', 'warning'),
            item('Analyser les branches', 'gitBranches', 'git-branch'), item('Préparer une pull request', 'gitPr', 'git-pull-request')]),
        group('Settings', 'gear', [item('Réglages', 'settings', 'settings-gear'), item('Choisir le modèle', 'selectModel', 'hubot'),
            item('Confidentialité', 'privacy', 'shield')]),
    ];
}

export class HistorySource {
    private items: ChatSessionInfo[] = [];
    private more = false;
    private pages = 1;
    constructor(private readonly session: Session) {}
    loadMore(): void { this.pages++; }
    async nodes(): Promise<Node[]> {
        if (!this.session.profile) { return [new Node('Se connecter…', { icon: 'sign-in', command: 'mindus-forge.connect' })]; }
        const { sessions } = await this.session.client.listSessions(0, Math.min(100, this.pages * 20));
        this.items = sessions;
        this.more = sessions.length === this.pages * 20 && sessions.length < 100;
        return [...this.items.map(s => new Node(s.title || 'Sans titre', { icon: 'comment-discussion', context: 'conversation', ref: s.session_uuid,
            description: s.updated_at?.slice(0, 10), command: 'mindus-forge.openConversation', args: [s.session_uuid] })),
            ...(this.more ? [new Node('Afficher plus…', { icon: 'ellipsis', command: 'mindus-forge.moreHistory' })] : [])];
    }
}

export function accountNodes(session: Session): Node[] {
    const p = session.profile, c = session.credits, u = session.usage;
    if (!p) {
        return [new Node('Se connecter…', { icon: 'sign-in', command: 'mindus-forge.connect' }),
            ...(session.lastError ? [new Node(session.lastError, { icon: 'warning', tooltip: session.lastError })] : [])];
    }
    return [
        new Node(p.name, { icon: 'account', description: p.email ?? p.username }),
        new Node('Abonnement', { icon: 'star', description: `${c?.plan_type ?? p.plan_type} (${c?.plan_status ?? '?'})` }),
        new Node('Crédits', { icon: 'credit-card', description: c ? String(c.forge_credits) : 'inconnu' }),
        ...(u ? [new Node('Consommation 30 jours', { icon: 'graph', description: `${u.requests} requêtes · ${u.tokens} jetons` })] : []),
        new Node('Modèle', { icon: 'hubot', description: session.selected || 'automatique', command: 'mindus-forge.selectModel' }),
        new Node('Actualiser', { icon: 'refresh', command: 'mindus-forge.refresh' }),
        new Node('Se déconnecter', { icon: 'sign-out', command: 'mindus-forge.disconnect' }),
    ];
}
