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
import { PREVIEW_SCHEME, PreviewProvider, showError, workspaceRoot } from './services/ui';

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
    agent.attach(chat);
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
    const startTask = (goal: string) => chat.startAgent(goal);

    register('openChat', () => chat.focus());
    register('openAgent', async () => { await chat.focus(); chat.setMode('agent'); });
    register('newChat', async () => { await chat.focus(); await chat.newConversation(); });
    register('openConversation', async (id: string) => { await chat.focus(); await chat.open(id); });
    register('showHistory', async () => { await chat.focus(); await chat.showHistory(); });
    register('renameConversation', (node: Node) => chat.rename(node.ref!));
    register('deleteConversation', (node: Node) => chat.remove(node.ref!));
    register('cancelGeneration', () => chat.cancel());
    register('reviewChanges', async () => {
        const task = agent.tasks.find(t => t.changes.length);
        if (!task) { await runGit('explain', session, chat); return; }
        await chat.focus();
        chat.taskChanged(task);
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
    register('stopTask', () => chat.cancel());
    register('resumeTask', async (n: Node) => { await chat.focus(); await agent.resume(n.ref!); });
    register('undoTask', (n: Node) => agent.undo(n.ref!));
    register('deleteTask', (n: Node) => agent.remove(n.ref!));
    register('showTaskDiff', (id: string, file: string) => agent.showDiff(id, file));

    for (const name of CODE_ACTIONS) { register(name, () => runCodeAction(name, session, preview, chat)); }
    register('complete', () => vscode.commands.executeCommand('editor.action.inlineSuggest.trigger'));
    register('runTests', () => runTests(session, output, chat));
    register('terminal', () => terminalAssistant(session, output, chat));
    for (const [cmd, action] of Object.entries({ gitStatus: 'status', gitExplain: 'explain', gitCheck: 'check', gitCommit: 'commit', gitConflicts: 'conflicts', gitBranches: 'branches', gitPr: 'pr' })) {
        register(cmd, () => runGit(action, session, chat));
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
        const r = await chat.run('Recherche web…', signal => session.client.research(redact(query), signal));
        chat.say(`**Recherche : ${query}**\n\n` + (r.results.length
            ? r.results.map((x, i) => `${i + 1}. [${x.title}](${x.url})\n   ${x.snippet ?? ''}`).join('\n\n') : 'Aucun résultat.'));
    });
    register('settings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:mindusforge.mindus-forge'));
    register('privacy', async () => { await chat.focus(); chat.say(PRIVACY); });

    void (async () => {
        await session.migrate();
        await agent.load();
        await session.refresh();
    })().catch(e => output.appendLine(redact(String((e as Error).message))));
}

export function deactivate() {}
