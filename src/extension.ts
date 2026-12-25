import * as vscode from 'vscode';
import { CODE_ACTIONS, runCodeAction } from './commands/code';
import { runGit } from './commands/git';
import { runTests, terminalAssistant } from './commands/terminal';
import { ProjectIndex } from './core/projectIndex';
import { redact } from './core/security';
import { ChatViewProvider } from './providers/chatViewProvider';
import { CompletionProvider } from './providers/completionProvider';
import { accountNodes, assistantNodes, HistorySource, Node, projectNodes, taskNodes, Tree } from './providers/trees';
import { AgentService } from './services/agentService';
import { Session } from './services/session';
import { confirm, PREVIEW_SCHEME, PreviewProvider, showDocument, showError, withProgress, workspaceRoot } from './services/ui';

export const PRIVACY = `# Mindus Forge : données transmises

- Vos messages, et le code que vous demandez explicitement d’analyser ou de joindre.
- Mode Agent : la liste des fichiers du projet, puis le contenu des fichiers que l’agent lit, et la sortie des commandes approuvées.
- Complétion : quelques dizaines de lignes autour du curseur (manuelle par défaut).
- Les fichiers .env, clés, certificats et identifiants sont exclus ; les secrets reconnus sont masqués. La détection n’est pas infaillible.
- Les conversations du chat sont enregistrées sur votre compte Mindus Forge (visibles aussi sur le site).
- Le serveur transmet les requêtes au fournisseur du modèle choisi.
- La clé API reste dans le stockage sécurisé de VS Code. Les tâches de l’agent (avec sauvegardes) restent sur votre machine.
`;

export function activate(context: vscode.ExtensionContext) {
    const output = vscode.window.createOutputChannel('Mindus Forge');
    const preview = new PreviewProvider();
    const session = new Session(context);
    const agent = new AgentService(context, session, preview, output);
    const chat = new ChatViewProvider(context, session, agent);
    const history = new HistorySource(session);

    const trees = {
        tasks: new Tree(() => taskNodes(agent)), project: new Tree(projectNodes()), assistants: new Tree(assistantNodes),
        history: new Tree(() => history.nodes()), account: new Tree(() => accountNodes(session)),
    };
    for (const [name, tree] of Object.entries(trees)) {
        context.subscriptions.push(vscode.window.registerTreeDataProvider(`mindusForge.${name}`, tree));
    }
    context.subscriptions.push(output,
        vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, preview),
        vscode.window.registerWebviewViewProvider(ChatViewProvider.id, chat, { webviewOptions: { retainContextWhenHidden: true } }),
        vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, new CompletionProvider(session)),
        session.onDidChange(() => { trees.account.refresh(); trees.history.refresh(); }),
        agent.onDidChange(() => trees.tasks.refresh()),
        chat.onDidChange(() => trees.history.refresh()),
        vscode.workspace.onDidCreateFiles(() => trees.project.refresh()),
        vscode.workspace.onDidDeleteFiles(() => trees.project.refresh()),
        vscode.workspace.onDidRenameFiles(() => trees.project.refresh()));

    const register = (name: string, fn: (...args: any[]) => unknown) => context.subscriptions.push(
        vscode.commands.registerCommand(`mindus-forge.${name}`, async (...args: any[]) => {
            try { await fn(...args); } catch (e) { output.appendLine(redact(`[${name}] ${(e as Error).message}`)); showError(e); }
        }));
    const focusChat = () => vscode.commands.executeCommand(`${ChatViewProvider.id}.focus`);
    const startTask = async (goal: string) => { await focusChat(); await agent.start(goal); };

    register('openChat', focusChat);
    register('newChat', async () => { await focusChat(); await chat.open(undefined); });
    register('openConversation', async (id: string) => { await focusChat(); await chat.open(id); });
    register('renameConversation', async (node: Node) => {
        const title = await vscode.window.showInputBox({ prompt: 'Nouveau titre', value: String(node.label) });
        if (title?.trim()) { await session.client.renameSession(node.ref!, title.trim().slice(0, 255)); trees.history.refresh(); }
    });
    register('deleteConversation', async (node: Node) => {
        if (!await confirm(`Supprimer « ${node.label} » ?`, 'Supprimer', 'Elle sera aussi supprimée de votre compte en ligne. Action irréversible.')) { return; }
        await session.client.deleteSession(node.ref!);
        await chat.open(undefined);
        trees.history.refresh();
    });
    register('moreHistory', () => { history.loadMore(); trees.history.refresh(); });
    register('connect', () => session.connect());
    register('disconnect', () => session.disconnect());
    register('refresh', () => { trees.project.refresh(); trees.history.refresh(); return session.refresh(true); });
    register('selectModel', () => session.pickModel());

    register('generateProject', async () => {
        const goal = await vscode.window.showInputBox({ prompt: 'Décrivez le projet à générer', placeHolder: 'Ex : une API REST Flask avec authentification JWT' });
        if (goal) { await startTask(`Génère un projet complet dans ce dossier : ${goal}. Crée les fichiers un par un, sans écraser l’existant.`); }
    });
    register('newTask', async () => {
        const goal = await vscode.window.showInputBox({ prompt: 'Que doit faire l’agent ?', ignoreFocusOut: true });
        if (goal) { await startTask(goal); }
    });
    register('stopTask', () => agent.stop());
    register('resumeTask', (n: Node) => agent.resume(n.ref!));
    register('undoTask', (n: Node) => agent.undo(n.ref!));
    register('deleteTask', (n: Node) => agent.remove(n.ref!));
    register('showTaskDiff', async (id: string, file: string) => {
        const changes = agent.tasks.find(t => t.id === id)?.changes.filter(c => c.path === file) ?? [];
        if (changes.length) { await preview.diff(file, changes[0].before ?? '', changes[changes.length - 1].after ?? ''); }
    });

    for (const name of CODE_ACTIONS) { register(name, () => runCodeAction(name, session, preview)); }
    register('complete', () => vscode.commands.executeCommand('editor.action.inlineSuggest.trigger'));
    register('runTests', () => runTests(session, output));
    register('terminal', () => terminalAssistant(session, output));
    for (const [cmd, action] of Object.entries({ gitExplain: 'explain', gitCheck: 'check', gitCommit: 'commit', gitConflicts: 'conflicts', gitBranches: 'branches', gitPr: 'pr' })) {
        register(cmd, () => runGit(action, session));
    }

    register('searchProject', async () => {
        const root = workspaceRoot();
        const query = await vscode.window.showInputBox({ prompt: 'Fonction, classe, fichier…' });
        if (!query) { return; }
        const index = new ProjectIndex(root);
        await index.refresh();
        const pick = await vscode.window.showQuickPick(index.search(query, 30).map(f => ({ label: f.path, description: f.symbols.slice(0, 6).join(', ') })),
            { placeHolder: 'Résultats' });
        if (pick) { await vscode.commands.executeCommand('vscode.open', vscode.Uri.joinPath(vscode.Uri.file(root), pick.label)); }
    });
    register('research', async () => {
        if (!(await session.client.serverPaths()).includes('/research/search')) {
            throw new Error('La recherche web n’est pas encore publiée par l’API de ce serveur (voir backend-patch/ dans la documentation).');
        }
        const query = await vscode.window.showInputBox({ prompt: 'Rechercher sur le web' });
        if (!query) { return; }
        const r = await withProgress('recherche…', signal => session.client.research(redact(query), signal));
        await showDocument(`# ${query}\n\n` + (r.results.length
            ? r.results.map((x, i) => `${i + 1}. [${x.title}](${x.url})\n   ${x.snippet ?? ''}`).join('\n\n') : 'Aucun résultat.'));
    });
    register('settings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:mindusforge.mindus-forge'));
    register('privacy', () => showDocument(PRIVACY));

    void (async () => {
        await session.migrate();
        await agent.load();
        await session.refresh();
    })().catch(e => output.appendLine(redact(String((e as Error).message))));
}

export function deactivate() {}
