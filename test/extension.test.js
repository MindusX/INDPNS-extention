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
    const declared = pkg.contributes.views.mindusForge.map(v => v.id).sort();
    assert.deepStrictEqual([...mock.state.views, ...mock.state.trees.map(t => t[0])].sort(), declared);
    for (const [, provider] of mock.state.trees) await provider.getChildren();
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

test('webview : messages validés, CSP stricte, aucun innerHTML', () => {
    const { parseMessage } = require('../out/providers/chatViewProvider');
    for (const bad of [null, 'x', {}, { type: 'exec', text: 'a' }, { type: 'send', text: 5 }, { type: 'send', text: 'a'.repeat(20001) }]) assert.strictEqual(parseMessage(bad), undefined);
    assert.deepStrictEqual(parseMessage({ type: 'send', text: 'a', agent: 'oui' }), { type: 'send', text: 'a', agent: false, attach: false });
    const js = fs.readFileSync(path.join(__dirname, '../media/chat.js'), 'utf8');
    assert.ok(!/innerHTML\s*=|insertAdjacentHTML|eval\(/.test(js));
    const host = fs.readFileSync(path.join(__dirname, '../out/providers/chatViewProvider.js'), 'utf8');
    assert.match(host, /default-src 'none'/); assert.ok(!host.includes('unsafe-inline'));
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

test('chat : session serveur, contexte joint sans secret, fichier sensible refusé', async () => {
    const { Session } = require('../out/services/session');
    const { ChatViewProvider } = require('../out/providers/chatViewProvider');
    mock.state.config = { apiUrl: url }; mock.state.secrets.set('mindus-forge.apiKey', KEY);
    route = req => req.method === 'POST' && req.url.endsWith('/chat/sessions') ? ok({ session_uuid: 'u1', title: 't' })
        : req.url.endsWith('/u1/messages') ? ok({ content: 'salut', model: 'm', finish_reason: 'stop' }) : account(req);
    const file = f => ({ selection: { isEmpty: true }, document: { uri: mock.vscode.Uri.file(f), getText: () => 'const t = "ghp_' + 'a'.repeat(30) + '";' } });
    mock.vscode.window.activeTextEditor = file('/p/a.js');
    const chat = new ChatViewProvider(mock.context(), new Session(mock.context()), { onDidLog: () => ({}), onDidChange: () => ({}), tasks: [], stop() {} });
    const posted = []; chat.post = m => posted.push(m);
    hits = []; await chat.handle({ type: 'send', text: 'bonjour', attach: true });
    const sent = hits.find(h => h.url.endsWith('/u1/messages')).body;
    assert.ok(sent.includes('REDACTED') && !sent.includes('ghp_'));
    assert.ok(posted.some(m => m.role === 'assistant' && m.content === 'salut'));
    mock.vscode.window.activeTextEditor = file('/p/.env');
    const other = new ChatViewProvider(mock.context(), new Session(mock.context()), { onDidLog: () => ({}), onDidChange: () => ({}), tasks: [], stop() {} });
    const errors = []; other.post = m => errors.push(m);
    hits = []; await other.handle({ type: 'send', text: 'x', attach: true });
    assert.ok(errors.some(m => m.type === 'error')); assert.ok(!hits.some(h => h.url.includes('/chat/')));
});

test('agent (service) : plan et fichier confirmés, génération réelle, restauration, dossier non approuvé', async () => {
    const { Session } = require('../out/services/session');
    const { AgentService } = require('../out/services/agentService');
    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mfa-'));
    mock.state.config = { apiUrl: url }; mock.state.secrets.set('mindus-forge.apiKey', KEY);
    mock.vscode.workspace.workspaceFolders = [{ uri: mock.vscode.Uri.file(dir) }];
    mock.vscode.workspace.openTextDocument = async () => ({}); mock.vscode.window.showTextDocument = async () => ({});
    const replies = ['<action name="plan">p</action>', '<action name="write_file" path="app.py">\nprint(1)\n</action>', '<action name="finish">ok</action>'];
    route = req => req.url.endsWith('/chat/completions') ? ok({ content: replies.shift(), model: 'm', finish_reason: 'stop' }) : account(req);
    const agent = new AgentService(mock.context(), new Session(mock.context()), { diff: async () => {} }, { appendLine() {}, append() {}, show() {} });
    mock.state.answers = ['Approuver', 'Créer'];
    await agent.start('crée app.py');
    assert.strictEqual(agent.tasks[0].status, 'done'); assert.strictEqual(fs.readFileSync(path.join(dir, 'app.py'), 'utf8'), 'print(1)\n');
    mock.state.answers = ['Restaurer']; await agent.undo(agent.tasks[0].id); assert.ok(!fs.existsSync(path.join(dir, 'app.py')));
    mock.vscode.workspace.isTrusted = false; await assert.rejects(agent.start('x'), /approuvé/); mock.vscode.workspace.isTrusted = true;
});
