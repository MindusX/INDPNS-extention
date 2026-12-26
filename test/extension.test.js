'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const mock = require('./vscode-mock');
const { MindusClient } = require('../out/api/mindusClient');

const KEY = 'mf_' + 'k'.repeat(40);
let server, url, hits = [], route = () => [200, {}];
test.before(async () => {
    server = http.createServer((req, res) => {
        let body = ''; req.on('data', d => body += d);
        req.on('end', () => {
            hits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body });
            const r = route(req);
            if (!r) return;
            res.writeHead(r[0], { 'Content-Type': 'application/json', ...r[2] }); res.end(typeof r[1] === 'string' ? r[1] : JSON.stringify(r[1]));
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); });
const client = () => new MindusClient(() => url, async () => KEY);
const ok = data => [200, { success: true, data }];

test('client : erreurs, redirection non suivie, délai, annulation', async () => {
    route = () => [402, { success: false, error: 'x', code: 'INSUFFICIENT_CREDITS' }];
    await assert.rejects(client().me(), e => e.code === 'INSUFFICIENT_CREDITS' && /Crédits/.test(e.message));
    route = () => [429, { success: false, code: 'MODEL_RATE_LIMITED', error: 'slow' }, { 'Retry-After': '7' }];
    await assert.rejects(client().me(), e => e.retryAfter === 7);
    hits = []; route = () => [301, '', { Location: 'https://ailleurs.example/api' }];
    await assert.rejects(client().me(), e => e.code === 'REDIRECT'); assert.strictEqual(hits.length, 1);
    route = () => [200, '<html>'];
    await assert.rejects(client().me(), e => e.code === 'BAD_RESPONSE');
    route = () => null;
    await assert.rejects(client().request('GET', '/me', undefined, { timeout: 100 }), e => e.code === 'TIMEOUT');
    const c = new AbortController(); const p = client().chat([{ role: 'user', content: 'a' }], { signal: c.signal }); setTimeout(() => c.abort(), 30);
    await assert.rejects(p, e => e.code === 'ABORTED');
});

const account = req => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return [401, { success: false, code: 'INVALID_API_KEY' }];
    if (req.url.endsWith('/me')) return ok({ id: 1, name: 'Ana', plan_type: 'free_tier' });
    if (req.url.endsWith('/credits')) return ok({ forge_credits: 4, plan_type: 'free_tier', plan_status: 'active' });
    if (req.url.endsWith('/models')) return ok({ default_id: 'm', models: [{ id: 'm', is_free: true, is_available: true, api_limits: { chat_enabled: true, max_input_tokens: 12000, max_output_tokens: 1024 } }] });
    if (req.url.includes('/usage')) return ok({ requests: 2, tokens: 9 });
    if (req.url.endsWith('/chat/completions')) return ok({ content: '```js\nreturn a + b;\n```', model: 'm', finish_reason: 'stop' });
    return [404, { success: false }];
};

test('activation : toutes les commandes et vues déclarées sont enregistrées', async () => {
    const pkg = require('../package.json');
    require('../out/extension').activate(mock.context());
    for (const c of pkg.contributes.commands) assert.ok(mock.state.commands[c.command], c.command);
    const declared = Object.values(pkg.contributes.views).flat().map(v => v.id).sort();
    assert.deepStrictEqual([...mock.state.views, ...mock.state.trees.map(t => t[0])].sort(), declared);
    assert.strictEqual(mock.state.trees.length, 0);
    for (const c of ['generateProject', 'analyzeCode', 'openChat']) assert.ok(mock.state.commands['mindus-forge.' + c]);
});

test('authentification : connexion, clé refusée, déconnexion, migration V1', async () => {
    const { Session } = require('../out/services/session');
    route = account; mock.state.config = { apiUrl: url }; mock.state.secrets.clear();
    const s = new Session(mock.context());
    mock.state.answers = [KEY]; await s.connect();
    assert.strictEqual(s.profile.name, 'Ana'); assert.strictEqual(s.credits.forge_credits, 4);
    mock.state.answers = ['mf_' + 'z'.repeat(40)]; await assert.rejects(s.connect());
    assert.strictEqual(mock.state.secrets.get('mindus-forge.apiKey'), KEY);
    await s.disconnect(); assert.strictEqual(mock.state.secrets.size, 0); assert.strictEqual(s.profile, undefined);
    mock.state.config = { apiKey: KEY, apiUrl: 'https://mindusforge.onrender.com' }; await s.migrate();
    assert.strictEqual(mock.state.secrets.get('mindus-forge.apiKey'), KEY); assert.deepStrictEqual(mock.state.config, {});
});

test('complétion : manuelle par défaut, annulable, cache, fichier sensible', async () => {
    const { Session } = require('../out/services/session');
    const { CompletionProvider, cleanCompletion } = require('../out/providers/completionProvider');
    route = account; mock.state.config = { apiUrl: url }; mock.state.secrets.set('mindus-forge.apiKey', KEY);
    const provider = new CompletionProvider(new Session(mock.context()));
    const doc = file => ({ uri: mock.vscode.Uri.file(file), languageId: 'javascript', getText: () => 'function add(a, b) {\n  ' });
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
    const call = (file, kind, t = token) => provider.provideInlineCompletionItems(doc(file), new mock.vscode.Position(1, 2), { triggerKind: kind }, t);
    hits = [];
    assert.strictEqual(await call('/p/a.js', 1), undefined);
    assert.strictEqual(await call('/p/.env', 0), undefined);
    assert.strictEqual(await call('/p/a.js', 0, { ...token, isCancellationRequested: true }), undefined);
    assert.strictEqual(hits.length, 0);
    assert.strictEqual((await call('/p/a.js', 0))[0].insertText, 'return a + b;');
    const n = hits.length; await call('/p/a.js', 0); assert.strictEqual(hits.length, n);
    assert.strictEqual(cleanCompletion('x [REDACTED_SECRET]'), '');
});

test('webview : messages validés, CSP stricte, HTML assaini', () => {
    const { parseMessage } = require('../out/providers/chatViewProvider');
    for (const bad of [null, 'x', {}, { type: 'exec', text: 'a' }, { type: 'send', text: 5 }, { type: 'send', text: 'a'.repeat(20001) },
        { type: 'link', id: 'javascript:alert(1)' }, { type: 'link', id: 'command:x' }, { type: 'approve', id: 'a', ok: 'yes' }, { type: 'task', id: 'a', op: 'rm' }]) {
        assert.strictEqual(parseMessage(bad), undefined);
    }
    assert.deepStrictEqual(parseMessage({ type: 'send', text: 'a', agent: 'oui' }), { type: 'send', text: 'a', agent: false, activeFile: false });
    const js = fs.readFileSync(path.join(__dirname, '../media/chat.js'), 'utf8');
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|\beval\(|new Function/.test(js));
    assert.match(js, /html: false/); assert.match(js, /DOMPurify\.sanitize/);
    const host = fs.readFileSync(path.join(__dirname, '../out/providers/chatViewProvider.js'), 'utf8');
    assert.match(host, /default-src 'none'/); assert.ok(!/unsafe-inline|unsafe-eval/.test(host));
});

test('assistants : extraction de code, commandes, diff Git sans fichiers sensibles', async () => {
    const { extractCode } = require('../out/commands/code');
    const { parseCommands, testCommand } = require('../out/commands/terminal');
    const { safeDiff } = require('../out/commands/git');
    const { git } = require('../out/core/process');
    assert.strictEqual(extractCode('a\n```js\nx\n```'), 'x'); assert.strictEqual(extractCode('```\n1\n```\n```\n2\n```'), undefined);
    assert.deepStrictEqual(parseCommands('```sh\n$ npm i\n# c\nnpm test\n```'), ['npm i', 'npm test']);
    const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mfg-'));
    fs.writeFileSync(path.join(root, 'package.json'), '{"scripts":{"test":"x"}}'); assert.strictEqual(testCommand(root), 'npm test');
    await git(root, ['init', '-q']); fs.writeFileSync(path.join(root, '.env'), 'PASSWORD=abc'); fs.writeFileSync(path.join(root, 'a.txt'), 'bonjour');
    await git(root, ['add', '-f', '.env', 'a.txt', 'package.json']);
    const d = await safeDiff(root, ['--cached']);
    assert.ok(d.excluded.includes('.env')); assert.ok(!d.diff.includes('PASSWORD')); assert.ok(d.diff.includes('bonjour'));
});

// ---- Conversation, agent et non-régression « Untitled » ----
const os = require('os');
const { Session } = require('../out/services/session');
const { AgentService } = require('../out/services/agentService');
const { ChatViewProvider } = require('../out/providers/chatViewProvider');

/** Extension assemblée comme à l'activation ; decide() répond aux cartes d'approbation. */
function setup(decide = () => true) {
    mock.state.config = { apiUrl: url }; mock.state.secrets.set('mindus-forge.apiKey', KEY);
    Object.assign(mock.state, { opened: [], diffs: 0, executed: [], answers: [] });
    const context = mock.context();
    const session = new Session(context);
    const agent = new AgentService(context, session, { diff: async () => { mock.state.diffs++; } }, { appendLine() {}, append() {}, show() {} });
    const chat = new ChatViewProvider(context, session, agent);
    agent.attach(chat);
    const posted = [], cards = [];
    chat.post = m => {
        posted.push(JSON.parse(JSON.stringify(m)));
        const a = m.type === 'item' && m.item.approval;
        if (a && a.status === 'pending') { cards.push(a); const ok = decide(a, chat); if (ok !== undefined) setImmediate(() => chat.handle({ type: 'approve', id: m.item.id, ok })); }
    };
    const items = () => [...new Map(posted.filter(m => m.type === 'item').map(m => [m.item.id, m.item])).values()];
    return { context, session, agent, chat, posted, cards, items };
}
const workspace = (files = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfa-'));
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
    mock.vscode.workspace.workspaceFolders = [{ uri: mock.vscode.Uri.file(dir) }];
    return dir;
};
const agentReplies = replies => { route = req => req.url.endsWith('/chat/completions') ? ok({ content: replies.shift(), model: 'm', finish_reason: 'stop' }) : account(req); };
const doc = (file, text) => ({ selection: { isEmpty: true }, document: { uri: mock.vscode.Uri.file(file), languageId: 'javascript', version: 1,
    getText: () => text, positionAt: n => n } });

test('chat : réponse dans le panneau, secrets masqués, fichier sensible refusé, aucun éditeur ouvert', async () => {
    workspace({ 'b.txt': 'contenu joint' });
    const s = setup();
    route = req => req.method === 'POST' && req.url.endsWith('/chat/sessions') ? ok({ session_uuid: 'u1', title: 't' })
        : req.url.endsWith('/u1/messages') ? ok({ content: 'salut **toi**', model: 'm', finish_reason: 'stop' }) : account(req);
    mock.vscode.window.activeTextEditor = doc('/p/a.js', 'const t = "ghp_' + 'a'.repeat(30) + '";');
    const chat = setup(); mock.state.answers = [['b.txt']];
    await chat.chat.handle({ type: 'attach' });
    hits = []; await chat.chat.handle({ type: 'send', text: 'bonjour', activeFile: true });
    const sent = hits.find(h => h.url.endsWith('/u1/messages')).body;
    assert.ok(sent.includes('REDACTED') && !sent.includes('ghp_') && sent.includes('contenu joint'));
    assert.deepStrictEqual(chat.items().map(i => i.kind), ['user', 'assistant']);
    assert.strictEqual(mock.state.opened.length, 0);
    mock.vscode.window.activeTextEditor = doc('/p/.env', 'K=1');
    const other = setup(); hits = []; await other.chat.handle({ type: 'send', text: 'x', activeFile: true });
    assert.ok(other.items().some(i => i.kind === 'error' && i.actions.length === 1));
    assert.ok(!hits.some(h => h.url.includes('/chat/')));
});

test('chat : annulation sans réponse tardive ni doublon', async () => {
    const s = setup();
    route = req => req.method === 'POST' && req.url.endsWith('/chat/sessions') ? ok({ session_uuid: 'u2' })
        : req.url.endsWith('/u2/messages') ? null : account(req);
    const first = s.chat.handle({ type: 'send', text: 'long' });
    await new Promise(r => setTimeout(r, 80));
    hits = []; await s.chat.handle({ type: 'send', text: 'doublon' });
    assert.strictEqual(hits.length, 0);
    await s.chat.handle({ type: 'stop' }); await first;
    assert.ok(s.items().some(i => i.kind === 'note' && /annulée/.test(i.text)));
    assert.ok(!s.items().some(i => i.kind === 'assistant'));
    assert.strictEqual(s.chat.busy, false);
});

test('agent : plan, diff, approbation et rapport dans le chat, AUCUN document ouvert', async () => {
    const dir = workspace({ 'app.py': 'print(0)\n' });
    const s = setup();
    agentReplies(['<action name="plan">\n1. modifier app.py\n</action>', '<action name="edit_file" path="app.py">\n<<<<<<< SEARCH\nprint(0)\n=======\nprint(1)\n>>>>>>> REPLACE\n</action>', '<action name="finish">\nC’est fait.\n</action>']);
    await s.chat.handle({ type: 'send', text: 'passe à 1', agent: true });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'app.py'), 'utf8'), 'print(1)\n');
    assert.deepStrictEqual(s.cards.map(c => c.title), ['Plan préparé', 'Modifier app.py ?']);
    assert.strictEqual(s.cards[0].markdown, '1. modifier app.py');
    assert.deepStrictEqual([s.cards[1].diff.added, s.cards[1].diff.removed], [1, 1]);
    assert.strictEqual(mock.state.opened.length, 0); assert.strictEqual(mock.state.diffs, 0);
    const card = s.items().find(i => i.kind === 'task').task;
    assert.strictEqual(card.status, 'Réussi'); assert.deepStrictEqual(card.files, [{ path: 'app.py', added: 1, removed: 1 }]);
    assert.ok(s.items().some(i => i.kind === 'assistant' && i.text === 'C’est fait.'));
    assert.ok(s.posted.some(m => m.type === 'item' && m.item.task && m.item.task.status === 'Approbation nécessaire'));
    await s.chat.handle({ type: 'task', id: card.id, op: 'diff', path: 'app.py' });
    assert.strictEqual(mock.state.diffs, 1);
    mock.state.answers = ['Restaurer']; await s.chat.handle({ type: 'task', id: card.id, op: 'undo' });
    assert.strictEqual(fs.readFileSync(path.join(dir, 'app.py'), 'utf8'), 'print(0)\n');
});

test('agent : refus, annulation pendant une approbation, question simple sans plan, dossier non approuvé', async () => {
    const dir = workspace();
    const refused = setup(a => a.ok !== 'Créer');
    agentReplies(['<action name="plan">p</action>', '<action name="write_file" path="y">\nz\n</action>', '<action name="finish">rien</action>']);
    await refused.chat.startAgent('crée y');
    assert.ok(!fs.existsSync(path.join(dir, 'y')));
    const cancelled = setup((a, chat) => { setImmediate(() => chat.cancel()); });
    agentReplies(['<action name="plan">p</action>']);
    await cancelled.chat.startAgent('x');
    assert.strictEqual(cancelled.agent.tasks[0].status, 'cancelled');
    const question = setup();
    agentReplies(['<action name="finish">\nJe suis Mindus Forge.\n</action>']);
    await question.chat.startAgent('salut, qui es-tu ?');
    assert.strictEqual(question.cards.length, 0);
    assert.ok(question.items().some(i => i.kind === 'assistant' && /Mindus Forge/.test(i.text)));
    mock.vscode.workspace.isTrusted = false;
    await question.chat.handle({ type: 'send', text: 'x', agent: true });
    mock.vscode.workspace.isTrusted = true;
    assert.ok(question.items().some(i => i.kind === 'error' && /approuvé/.test(i.text)));
    assert.strictEqual(mock.state.opened.length, 0);
});

test('assistants : explication, confidentialité, Git et correction restent dans le chat', async () => {
    const { runCodeAction } = require('../out/commands/code');
    const { runGit } = require('../out/commands/git');
    const dir = workspace({ 'a.js': 'let a' });
    await require('../out/core/process').git(dir, ['init', '-q']);
    const s = setup();
    let content = 'Voici.';
    route = req => req.url.endsWith('/chat/completions') ? ok({ content, model: 'm', finish_reason: 'stop' }) : account(req);
    mock.vscode.window.activeTextEditor = doc(path.join(dir, 'a.js'), 'let a');
    await runCodeAction('explain', s.session, {}, s.chat);
    await runGit('status', s.session, s.chat);
    content = '```js\nlet a = 1\n```';
    await runCodeAction('fix', s.session, { diff: async () => {} }, s.chat);
    assert.strictEqual(mock.state.edit, 'let a = 1');
    assert.strictEqual(mock.state.opened.length, 0); assert.strictEqual(mock.state.diffs, 0);
    assert.ok(s.items().some(i => i.kind === 'assistant' && i.text.includes('Voici.')));
    // La création de fichier n’a lieu que sur clic explicite.
    await runCodeAction('generateTests', s.session, {}, s.chat);
    assert.strictEqual(mock.state.opened.length, 0);
    const reply = s.items().filter(i => i.actions && i.actions.length).pop();
    mock.state.answers = [mock.vscode.Uri.file(path.join(dir, 'a.test.js'))];
    await s.chat.handle({ type: 'action', id: reply.actions[0].id });
    assert.strictEqual(mock.state.opened.length, 1); assert.ok(fs.existsSync(path.join(dir, 'a.test.js')));
});

test('non-régression : aucun code source ne peut créer de document Untitled', () => {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(path.join(__dirname, '../src'))) assert.ok(!/openTextDocument|untitled:/.test(fs.readFileSync(f, 'utf8')), f);
});

test('diff et historique', async () => {
    const { lineDiff } = require('../out/core/diff');
    const d = lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n');
    assert.deepStrictEqual([d.added, d.removed], [2, 1]);
    assert.deepStrictEqual(lineDiff(null, 'x\n').lines, [{ t: '+', s: 'x' }]);
    const s = setup();
    route = req => req.url.includes('/chat/sessions?') ? ok({ sessions: [{ session_uuid: 'u9', title: 'Ancienne', updated_at: '2026-12-01' }] })
        : req.url.includes('/sessions/u9') ? ok({ session_uuid: 'u9', title: 'Ancienne', messages: [{ role: 'user', content: 'q\n\n--- Fichier joint ---\ncode' }] }) : account(req);
    await s.session.refresh();
    await s.chat.handle({ type: 'nav', page: 'history' });
    assert.strictEqual(s.posted.find(m => m.type === 'page' && m.conversations).conversations[0].title, 'Ancienne');
    await s.chat.handle({ type: 'open', id: 'u9' });
    assert.strictEqual(s.posted.filter(m => m.type === 'reset').pop().items[0].text, 'q');
});

test('manifeste : icônes des conteneurs présentes, commandes déclarées une seule fois', () => {
    const pkg = require('../package.json');
    for (const c of pkg.contributes.viewsContainers.activitybar) assert.ok(fs.existsSync(path.join(__dirname, '..', c.icon)), c.icon);
    const ids = pkg.contributes.commands.map(c => c.command);
    assert.strictEqual(new Set(ids).size, ids.length);
});

const pkg2 = require('../package.json');
test('menu : une seule vue, chaque espace a son contenu réel, la conversation reste intacte', async () => {
    assert.deepStrictEqual(Object.values(pkg2.contributes.views).flat().map(v => v.id), ['mindusForge.chat']);
    workspace({ 'package.json': '{"dependencies":{"express":"1"}}', 'server.js': 'function demarrer() {}' });
    const s = setup();
    await s.session.refresh();
    s.chat.say('message conservé');
    const before = JSON.stringify(s.context.workspaceState.get('timeline'));
    const open = async page => { await s.chat.handle({ type: 'nav', page }); return s.posted.filter(m => m.type === 'page' && m.page === page).pop(); };
    const flat = rows => rows.flatMap(r => [r, ...flat(r.children || [])]);
    const project = flat((await open('project')).rows);
    assert.ok(project.some(r => /Express/.test(r.description || '')) && project.some(r => r.label === 'server.js'));
    await s.chat.handle({ type: 'search', text: 'demarrer' });
    assert.strictEqual(s.posted.filter(m => m.type === 'search').pop().rows[0].label, 'server.js');
    const assistants = flat((await open('assistants')).rows);
    for (const label of ['Expliquer', 'Générer un projet…', 'Lancer les tests (local, confirmé)', 'Préparer une pull request']) assert.ok(assistants.some(r => r.label === label), label);
    assert.ok(flat((await open('account')).rows).some(r => r.label === 'Crédits'));
    const settings = flat((await open('settings')).rows);
    assert.ok(settings.some(r => r.label === 'Serveur' && r.description === url));
    mock.state.executed = [];
    await s.chat.handle({ type: 'node', id: settings.find(r => r.label === 'Confidentialité').id });
    await s.chat.handle({ type: 'node', id: 'inconnu' });
    assert.deepStrictEqual(mock.state.executed, ['mindus-forge.privacy']);
    assert.ok(Array.isArray((await open('agent')).tasks));
    assert.ok(!JSON.stringify(s.posted).includes(KEY));
    assert.strictEqual(JSON.stringify(s.context.workspaceState.get('timeline')), before);
    for (const bad of [{ type: 'nav', page: 'x' }, { type: 'node' }, { type: 'search', text: 4 }]) {
        assert.strictEqual(require('../out/providers/chatViewProvider').parseMessage(bad), undefined);
    }
});

test('menu : tâche visible dans AI Agent, approbation et erreur ramènent au chat', async () => {
    workspace();
    const s = setup(() => undefined);
    agentReplies(['<action name="plan">p</action>', '<action name="finish">ok</action>']);
    await s.chat.handle({ type: 'nav', page: 'agent' });
    const run = s.chat.startAgent('tâche');
    while (!s.cards.length) await new Promise(r => setTimeout(r, 10));
    assert.ok(s.posted.some(m => m.type === 'nav' && m.page === 'chat'));
    await s.chat.handle({ type: 'nav', page: 'agent' });
    const page = s.posted.filter(m => m.page === 'agent' && m.tasks).pop();
    assert.ok(page.approval && page.tasks[0].goal === 'tâche');
    s.chat.cancel(); await run;
    mock.state.answers = ['Supprimer'];
    await s.chat.handle({ type: 'task', id: page.tasks[0].id, op: 'delete' });
    assert.strictEqual(s.agent.tasks.length, 0);
});
