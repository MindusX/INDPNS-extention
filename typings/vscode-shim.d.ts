/* Déclaration MINIMALE pour vérifier le code hors ligne. Ne remplace pas @types/vscode. */
declare module 'vscode' {
    export interface Disposable { dispose(): any }
    export type Event<T> = (listener: (e: T) => any) => Disposable;
    export class EventEmitter<T> { event: Event<T>; fire(data: T): void; }
    export class Uri { scheme: string; fsPath: string; path: string; toString(): string; static file(p: string): Uri; static parse(p: string): Uri; static from(c: { scheme: string; path: string }): Uri; static joinPath(u: Uri, ...p: string[]): Uri; }
    export class Position { constructor(line: number, character: number); line: number; character: number; }
    export class Range { constructor(start: Position, end: Position); start: Position; end: Position; }
    export interface TextDocument { uri: Uri; languageId: string; version: number; isDirty: boolean; getText(range?: Range): string; positionAt(o: number): Position; }
    export interface TextEditor { document: TextDocument; selection: Range & { isEmpty: boolean }; edit(cb: (b: { replace(r: Range, t: string): void }) => void): Thenable<boolean>; }
    export interface CancellationToken { isCancellationRequested: boolean; onCancellationRequested: Event<any>; }
    export interface TextDocumentContentProvider { provideTextDocumentContent(uri: Uri): string; }
    export class TreeItem { constructor(label: string, state?: TreeItemCollapsibleState); label?: string; iconPath?: ThemeIcon; description?: string; tooltip?: string; contextValue?: string; command?: { command: string; title: string; arguments?: unknown[] }; }
    export enum TreeItemCollapsibleState { None, Collapsed, Expanded }
    export class ThemeIcon { constructor(id: string); }
    export interface TreeDataProvider<T> { onDidChangeTreeData?: Event<undefined>; getTreeItem(e: T): T; getChildren(e?: T): Promise<T[]>; }
    export interface Webview { options: { enableScripts?: boolean; localResourceRoots?: Uri[] }; html: string; cspSource: string; asWebviewUri(u: Uri): Uri; postMessage(m: unknown): Thenable<boolean>; onDidReceiveMessage: Event<unknown>; }
    export interface WebviewView { webview: Webview; onDidDispose: Event<void>; }
    export interface WebviewViewProvider { resolveWebviewView(v: WebviewView): void; }
    export class InlineCompletionItem { constructor(text: string, range?: Range); insertText: string; }
    export enum InlineCompletionTriggerKind { Invoke, Automatic }
    export interface InlineCompletionContext { triggerKind: InlineCompletionTriggerKind; }
    export interface InlineCompletionItemProvider { provideInlineCompletionItems(d: TextDocument, p: Position, c: InlineCompletionContext, t: CancellationToken): Promise<InlineCompletionItem[] | undefined>; }
    export class WorkspaceEdit { replace(u: Uri, r: Range, t: string): void; }
    export enum ProgressLocation { Notification = 15 }
    export enum ViewColumn { Beside = -2 }
    export enum ConfigurationTarget { Global = 1 }
    export interface Memento { get<T>(k: string): T | undefined; get<T>(k: string, d: T): T; update(k: string, v: unknown): Thenable<void>; }
    export interface ExtensionContext { subscriptions: Disposable[]; extensionUri: Uri; storageUri?: Uri; globalState: Memento; workspaceState: Memento; secrets: { get(k: string): Thenable<string | undefined>; store(k: string, v: string): Thenable<void>; delete(k: string): Thenable<void> }; }
    export interface OutputChannel extends Disposable { appendLine(s: string): void; append(s: string): void; show(preserve?: boolean): void; }
    export interface QuickPickItem { label: string; description?: string; }
    export namespace window {
        const activeTextEditor: TextEditor | undefined;
        const onDidChangeActiveTextEditor: Event<TextEditor | undefined>;
        function showInformationMessage(m: string, ...items: string[]): Thenable<string | undefined>;
        function showWarningMessage(m: string, ...items: string[]): Thenable<string | undefined>;
        function showWarningMessage(m: string, o: { modal?: boolean; detail?: string }, ...items: string[]): Thenable<string | undefined>;
        function showErrorMessage(m: string): Thenable<string | undefined>;
        function setStatusBarMessage(m: string, ms: number): Disposable;
        function showInputBox(o: { title?: string; prompt?: string; placeHolder?: string; value?: string; password?: boolean; ignoreFocusOut?: boolean; validateInput?: (v: string) => string | undefined }): Thenable<string | undefined>;
        function showQuickPick(items: string[], o: { canPickMany: true; title?: string }): Thenable<string[] | undefined>;
        function showQuickPick<T extends QuickPickItem>(items: T[], o?: { title?: string; placeHolder?: string }): Thenable<T | undefined>;
        function showTextDocument(u: Uri): Thenable<TextEditor>;
        function showSaveDialog(o: { defaultUri?: Uri; saveLabel?: string }): Thenable<Uri | undefined>;
        function showTextDocument(d: TextDocument, o?: { preview?: boolean; viewColumn?: ViewColumn }): Thenable<TextEditor>;
        function withProgress<T>(o: { location: ProgressLocation; title?: string; cancellable?: boolean }, task: (p: unknown, t: CancellationToken) => Promise<T>): Thenable<T>;
        function createOutputChannel(name: string): OutputChannel;
        function registerTreeDataProvider<T>(id: string, p: TreeDataProvider<T>): Disposable;
        function registerWebviewViewProvider(id: string, p: WebviewViewProvider, o?: { webviewOptions?: { retainContextWhenHidden?: boolean } }): Disposable;
    }
    export namespace workspace {
        const isTrusted: boolean;
        const workspaceFolders: { uri: Uri }[] | undefined;
        const textDocuments: TextDocument[];
        const fs: { readFile(u: Uri): Thenable<Uint8Array>; writeFile(u: Uri, c: Uint8Array): Thenable<void>; createDirectory(u: Uri): Thenable<void> };
        function getConfiguration(s: string): { get<T>(k: string): T | undefined; get<T>(k: string, d: T): T; inspect<T>(k: string): { globalValue?: T; workspaceValue?: T } | undefined; update(k: string, v: unknown, t: ConfigurationTarget): Thenable<void> };
        function openTextDocument(o: { content: string; language?: string }): Thenable<TextDocument>;
        function registerTextDocumentContentProvider(scheme: string, p: TextDocumentContentProvider): Disposable;
        function asRelativePath(u: Uri): string;
        function applyEdit(e: WorkspaceEdit): Thenable<boolean>;
        const onDidCreateFiles: Event<unknown>; const onDidDeleteFiles: Event<unknown>; const onDidRenameFiles: Event<unknown>;
    }
    export namespace commands { function executeCommand<T = unknown>(c: string, ...a: unknown[]): Thenable<T>; function registerCommand(c: string, cb: (...a: any[]) => any): Disposable; }
    export namespace languages { function registerInlineCompletionItemProvider(s: { pattern: string }, p: InlineCompletionItemProvider): Disposable; }
    export namespace env { const clipboard: { writeText(t: string): Thenable<void> }; function openExternal(u: Uri): Thenable<boolean>; }
}
