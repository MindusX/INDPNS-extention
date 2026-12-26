'use strict';
// Faux module « vscode » : suffisant pour charger et activer l’extension hors de VS Code.
const Module = require('module');
function create() {
    const state = { commands: {}, views: [], trees: [], config: {}, secrets: new Map(), clipboard: '', answers: [], opened: [], diffs: 0, executed: [] };
    class Emitter { constructor() { this.l = []; this.event = f => { this.l.push(f); return { dispose() {} }; }; } fire(v) { this.l.forEach(f => f(v)); } }
    const disposable = () => ({ dispose() {} });
    const noopEvent = () => disposable();
    class Position { constructor(l, c) { this.line = l; this.character = c; } }
    class Range { constructor(s, e) { this.start = s; this.end = e; } }
    const vscode = {
        EventEmitter: Emitter, Position, Range,
        TreeItem: class { constructor(label, s) { this.label = label; this.collapsibleState = s; } },
        TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 }, ThemeIcon: class { constructor(id) { this.id = id; } },
        InlineCompletionItem: class { constructor(t, r) { this.insertText = t; this.range = r; } },
        InlineCompletionTriggerKind: { Invoke: 0, Automatic: 1 }, ProgressLocation: { Notification: 15 }, ViewColumn: { Beside: -2 }, ConfigurationTarget: { Global: 1 },
        Uri: { file: p => ({ fsPath: p, scheme: 'file', toString: () => p }), joinPath: (u, ...p) => vscode.Uri.file([u.fsPath, ...p].join('/')), from: c => vscode.Uri.file(c.path), parse: v => vscode.Uri.file(v) },
        window: {
            activeTextEditor: undefined, onDidChangeActiveTextEditor: noopEvent,
            createOutputChannel: () => ({ appendLine() {}, append() {}, show() {}, dispose() {} }),
            registerTreeDataProvider: (id, p) => { state.trees.push([id, p]); return disposable(); },
            registerWebviewViewProvider: id => { state.views.push(id); return disposable(); },
            showTextDocument: async d => { state.opened.push(d); }, showQuickPick: async () => state.answers.shift(), showSaveDialog: async () => state.answers.shift(),
            showErrorMessage: async m => { state.lastError = m; }, showInformationMessage: async () => undefined,
            showWarningMessage: async () => state.answers.shift(), showInputBox: async () => state.answers.shift(), setStatusBarMessage: disposable,
        },
        workspace: {
            isTrusted: true, workspaceFolders: undefined, textDocuments: [],
            openTextDocument: async d => { state.opened.push(d); return d; }, applyEdit: async () => true,
            fs: { writeFile: async (u, c) => require('fs').writeFileSync(u.fsPath, c) },
            registerTextDocumentContentProvider: disposable, onDidCreateFiles: noopEvent, onDidDeleteFiles: noopEvent, onDidRenameFiles: noopEvent,
            asRelativePath: u => u.fsPath,
            getConfiguration: () => ({ get: (k, d) => state.config[k] ?? d, inspect: k => ({ globalValue: state.config[k] }), update: async (k, v) => { if (v === undefined) delete state.config[k]; else state.config[k] = v; } }),
        },
        commands: { registerCommand: (n, f) => { state.commands[n] = f; return disposable(); }, executeCommand: async (c) => { state.executed.push(c); if (c === 'vscode.diff') state.diffs++; } },
        WorkspaceEdit: class { replace(u, r, t) { state.edit = t; } },
        languages: { registerInlineCompletionItemProvider: disposable },
        env: { clipboard: { writeText: async t => { state.clipboard = t; } }, openExternal: async u => { state.external = u.fsPath; } },
    };
    const mem = () => { const m = new Map(); return { get: (k, d) => m.has(k) ? m.get(k) : d, update: async (k, v) => { m.set(k, v); } }; };
    const context = () => ({ subscriptions: [], extensionUri: vscode.Uri.file(__dirname + '/..'), storageUri: undefined, globalState: mem(), workspaceState: mem(),
        secrets: { get: async k => state.secrets.get(k), store: async (k, v) => { state.secrets.set(k, v); }, delete: async k => { state.secrets.delete(k); } } });
    return { vscode, state, context };
}
const mock = create();
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? mock.vscode : load.call(this, request, ...rest); };
module.exports = mock;
