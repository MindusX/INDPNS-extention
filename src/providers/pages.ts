/** Contenu des espaces ouverts depuis le menu : données des fonctions existantes, affichées dans la webview. */
import * as path from 'path';
import * as vscode from 'vscode';
import { ProjectIndex } from '../core/projectIndex';
import { Session } from '../services/session';
import { workspaceRoot } from '../services/ui';

export type PageName = 'agent' | 'project' | 'assistants' | 'history' | 'account' | 'settings';
export const PAGES: readonly PageName[] = ['agent', 'project', 'assistants', 'history', 'account', 'settings'];

export interface Node {
    label: string; icon?: string; description?: string; tooltip?: string; open?: boolean;
    command?: string; args?: unknown[]; children?: Node[];
}
/** Ligne envoyée à la webview : elle ne reçoit qu'un identifiant, jamais la commande à exécuter. */
export interface Row { id?: string; label: string; icon?: string; description?: string; tooltip?: string; open?: boolean; children?: Row[]; }

const item = (label: string, command: string, icon: string, args?: unknown[], description?: string): Node =>
    ({ label, command: command.includes('.') ? command : `mindus-forge.${command}`, icon, args, description });
const group = (label: string, icon: string, children: Node[], open = false): Node => ({ label, icon, children, open });

function assistantNodes(): Node[] {
    return [
        group('Code Assistant', 'code', [item('Expliquer', 'explain', 'question'), item('Corriger', 'fix', 'wrench'),
            item('Refactoriser', 'refactor', 'references'), item('Optimiser', 'optimize', 'rocket'), item('Documenter', 'document', 'book'),
            item('Revoir la sélection', 'review', 'eye'), item('Générer des tests', 'generateTests', 'beaker'),
            item('Générer du code…', 'generateCode', 'sparkle'), item('Convertir / migrer…', 'convert', 'arrow-swap'),
            item('Suggestions d’architecture', 'architecture', 'type-hierarchy'), item('Analyser le fichier', 'analyzeCode', 'search'),
            item('Générer un projet…', 'generateProject', 'new-folder')], true),
        group('Code Execution', 'beaker', [item('Lancer les tests (local, confirmé)', 'runTests', 'play'),
            { label: 'Sandbox distante : indisponible', icon: 'circle-slash', tooltip: 'L’API Mindus Forge ne publie aucune route d’exécution de code.' }]),
        group('Web Research', 'globe', [item('Rechercher…', 'research', 'search')]),
        group('Terminal Assistant', 'terminal', [item('Demander des commandes…', 'terminal', 'terminal')]),
        group('Git Assistant', 'git-commit', [item('Statut', 'gitStatus', 'info'), item('Expliquer les changements', 'gitExplain', 'diff'), item('Vérifier avant commit', 'gitCheck', 'checklist'),
            item('Préparer un commit', 'gitCommit', 'git-commit'), item('Expliquer les conflits', 'gitConflicts', 'warning'),
            item('Analyser les branches', 'gitBranches', 'git-branch'), item('Préparer une pull request', 'gitPr', 'git-pull-request')]),
    ];
}

function accountNodes(session: Session): Node[] {
    const p = session.profile, c = session.credits, u = session.usage;
    if (!p) {
        return [item('Se connecter…', 'connect', 'sign-in'),
            ...(session.lastError ? [{ label: session.lastError, icon: 'warning' }] : [])];
    }
    const model = session.models.find(m => m.id === session.selected);
    return [
        { label: p.name, icon: 'account', description: p.email ?? p.username },
        { label: 'Abonnement', icon: 'star', description: `${c?.plan_type ?? p.plan_type} (${c?.plan_status ?? '?'})` },
        { label: 'Crédits', icon: 'credit-card', description: c ? String(c.forge_credits) : 'inconnu' },
        ...(u ? [group(`Consommation (${u.window_days ?? 30} jours)`, 'graph', [
            { label: 'Requêtes', description: String(u.requests) },
            ...(u.successful !== undefined ? [{ label: 'Réussies', description: String(u.successful) }, { label: 'Échouées', description: String(u.failed) }] : []),
            { label: 'Jetons', description: String(u.tokens) }], true)] : []),
        item('Modèle', 'selectModel', 'hubot', undefined, model?.display_name || session.selected || 'automatique'),
        item('Actualiser', 'refresh', 'refresh'),
        item('Se déconnecter', 'disconnect', 'sign-out'),
    ];
}

const SETTINGS: [string, string, unknown][] = [
    ['apiUrl', 'Serveur', 'https://forge.indpns.com'], ['completion.mode', 'Complétion', 'manual'], ['agent.approval', 'Approbation de l’agent', 'each'],
    ['agent.maxSteps', 'Étapes maximales de l’agent', 25], ['terminal.timeoutSeconds', 'Délai du terminal (s)', 180], ['exclude', 'Exclusions', []],
];

/** Les valeurs sont modifiées dans l'éditeur de réglages natif de VS Code. */
function settingsNodes(session: Session): Node[] {
    const config = vscode.workspace.getConfiguration('mindus-forge');
    const show = (v: unknown) => Array.isArray(v) ? v.join(', ') || 'aucune' : String(v);
    return [
        group('Préférences', 'settings-gear', SETTINGS.map(([key, label, fallback]) =>
            item(label, 'workbench.action.openSettings', 'edit', [`mindus-forge.${key}`], show(config.get(key, fallback)))), true),
        item('Ouvrir tous les réglages', 'settings', 'settings-gear'),
        item('Choisir le modèle', 'selectModel', 'hubot'),
        item('Confidentialité', 'privacy', 'shield'),
        session.profile ? item('Se déconnecter', 'disconnect', 'sign-out') : item('Se connecter…', 'connect', 'sign-in'),
    ];
}

export class Pages {
    private index?: ProjectIndex;
    private readonly targets = new Map<string, { command: string; args: unknown[] }>();
    private seq = 0;

    constructor(private readonly session: Session) {}

    private async project(): Promise<ProjectIndex> {
        const root = workspaceRoot();
        if (!this.index || this.index.root !== root) {
            this.index = new ProjectIndex(root, vscode.workspace.getConfiguration('mindus-forge').get<string[]>('exclude', []));
        }
        await this.index.refresh();
        return this.index;
    }

    private file(root: string, rel: string, label: string, description?: string): Node {
        return item(label, 'vscode.open', 'file', [vscode.Uri.joinPath(vscode.Uri.file(root), rel)], description);
    }

    private async projectNodes(): Promise<Node[]> {
        const index = await this.project();
        const top: Node[] = [];
        const dirs = new Map<string, Node>();
        const into = (dir: string): Node[] => {
            if (dir === '.') { return top; }
            let node = dirs.get(dir);
            if (!node) {
                node = { label: path.posix.basename(dir), icon: 'folder', children: [] };
                dirs.set(dir, node);
                into(path.posix.dirname(dir)).push(node);
            }
            return node.children!;
        };
        for (const f of index.list()) { into(path.posix.dirname(f.path)).push(this.file(index.root, f.path, path.posix.basename(f.path))); }
        const frameworks = await index.frameworks();
        return [{ label: 'Frameworks', icon: 'library', description: frameworks.join(', ') || 'non détectés' }, ...top];
    }

    private toRows(nodes: Node[]): Row[] {
        return nodes.map(({ command, args, children, ...shown }) => {
            const row: Row = shown;
            if (command) { row.id = `r${++this.seq}`; this.targets.set(row.id, { command, args: args ?? [] }); }
            if (children) { row.children = this.toRows(children); }
            return row;
        });
    }

    async rows(page: PageName): Promise<Row[]> {
        const nodes = page === 'project' ? await this.projectNodes() : page === 'assistants' ? assistantNodes()
            : page === 'account' ? accountNodes(this.session) : page === 'settings' ? settingsNodes(this.session) : [];
        this.targets.clear();
        return this.toRows(nodes);
    }

    /** Recherche de fichiers, fonctions et classes dans le projet. */
    async search(query: string): Promise<Row[]> {
        const index = await this.project();
        this.targets.clear();
        return this.toRows(index.search(query, 30).map(f => this.file(index.root, f.path, f.path, f.symbols.slice(0, 6).join(', '))));
    }

    /** Exécute uniquement une commande préparée par l'extension pour la page affichée. */
    async open(id: string): Promise<void> {
        const target = this.targets.get(id);
        if (target) { await vscode.commands.executeCommand(target.command, ...target.args); }
    }
}
