/** Assistant terminal : l'IA propose dans le chat, l'utilisateur confirme chaque commande. */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ProjectIndex } from '../core/projectIndex';
import { runShell } from '../core/process';
import { checkCommand, redact } from '../core/security';
import { Session } from '../services/session';
import { Surface } from '../services/surface';
import { requireTrust, workspaceRoot } from '../services/ui';

export function parseCommands(reply: string): string[] {
    const blocks = [...reply.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map(m => m[1]).join('\n');
    return blocks.split(/\r?\n/).map(l => l.trim().replace(/^\$\s+/, '')).filter(l => l && !l.startsWith('#')).slice(0, 8);
}

export function testCommand(root: string): string | undefined {
    const has = (f: string) => fs.existsSync(path.join(root, f));
    if (has('package.json')) {
        try { if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.test) { return 'npm test'; } } catch { /* illisible */ }
    }
    if (has('pytest.ini') || has('tests') && (has('requirements.txt') || has('pyproject.toml'))) { return 'python -m pytest'; }
    if (has('go.mod')) { return 'go test ./...'; }
    if (has('Cargo.toml')) { return 'cargo test'; }
    if (has('pom.xml')) { return 'mvn test'; }
    return undefined;
}

async function execute(command: string, session: Session, output: vscode.OutputChannel, surface: Surface): Promise<void> {
    requireTrust();
    const root = workspaceRoot();
    const v = checkCommand(command);
    if (!v.allowed) { throw new Error(`Commande bloquée (${v.reason}). Lancez-la vous-même si elle est voulue.`); }
    await surface.focus();
    if (!await surface.approve({ title: 'Exécuter cette commande sur votre machine ?', ok: 'Exécuter', detail: `${command}\n\nDossier : ${root}` })) {
        surface.note('Commande non exécutée.');
        return;
    }
    output.appendLine(`\n$ ${command}`);
    const seconds = vscode.workspace.getConfiguration('mindus-forge').get('terminal.timeoutSeconds', 180);
    const started = Date.now();
    const r = await surface.run(`Exécution : ${command}`, signal => runShell(command, root, seconds * 1000, signal, s => output.append(s)));
    const duration = ((Date.now() - started) / 1000).toFixed(1);
    const state = r.timedOut ? 'délai dépassé' : r.cancelled ? 'annulée' : `code ${r.code}`;
    const tail = redact(r.output).slice(-4000).replace(/```/g, "'''");
    const explain = async () => {
        const reply = await surface.run('Analyse de l’erreur…', async signal => {
            const model = await session.model();
            return session.client.chat([{ role: 'user', content:
                `Explique cette erreur et propose une correction, en français.\nSystème : ${process.platform}\nCommande : ${command}\nSortie :\n${redact(r.output).slice(-Math.floor(model.budget.inputChars * 0.7))}` }],
                { model: model.id, max_tokens: model.budget.outputTokens, signal });
        });
        surface.say(reply.content);
    };
    surface.say(`${r.code === 0 ? '✅' : '❌'} \`${command}\` : ${state}, ${duration} s\n\n\`\`\`\n${tail || '(aucune sortie)'}\n\`\`\``,
        r.code === 0 || r.cancelled ? [] : [{ label: 'Analyser l’erreur', run: explain }]);
}

export async function runTests(session: Session, output: vscode.OutputChannel, surface: Surface): Promise<void> {
    requireTrust();
    const command = testCommand(workspaceRoot());
    if (!command) { throw new Error('Aucune commande de test détectée.'); }
    await execute(command, session, output, surface);
}

export async function terminalAssistant(session: Session, output: vscode.OutputChannel, surface: Surface): Promise<void> {
    requireTrust();
    const root = workspaceRoot();
    const request = await vscode.window.showInputBox({ prompt: 'Que voulez-vous faire ?', placeHolder: 'Ex : installer les dépendances et lancer les tests' });
    if (!request) { return; }
    const reply = await surface.run('Préparation des commandes…', async signal => {
        const model = await session.model();
        const index = new ProjectIndex(root);
        await index.refresh(signal);
        const summary = await index.summary(Math.floor(model.budget.inputChars * 0.5));
        return session.client.chat([{ role: 'user', content:
            `Demande : ${redact(request)}\nSystème : ${process.platform}\n${summary}\nExplique brièvement en français l'objectif de chaque commande, puis donne les commandes dans un bloc de code, une par ligne.` }],
            { model: model.id, max_tokens: model.budget.outputTokens, signal });
    });
    surface.say(reply.content, parseCommands(reply.content).filter(c => checkCommand(c).allowed)
        .map(c => ({ label: `Exécuter : ${c}`, run: () => execute(c, session, output, surface) })));
}
