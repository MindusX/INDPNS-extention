import * as vscode from 'vscode';
import { MindusClient } from '../api/mindusClient';

export class ChatPanel {
    public static currentPanel: ChatPanel | undefined;
    private readonly _panel: vscode.WebviewPanel;
    private _disposables: vscode.Disposable[] = [];
    private _conversationId: string;
    
    private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, private client: MindusClient) {
        this._panel = panel;
        this._conversationId = `vscode-${Date.now()}`;
        this._panel.webview.html = this._getHtml();
        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);
        this._panel.webview.onDidReceiveMessage(async (message) => {
            if (message.command === 'sendMessage') {
                const response = await this.client.sendChatMessage(message.text, this._conversationId);
                if (response.success) {
                    this._panel.webview.postMessage({ command: 'receiveMessage', text: response.response });
                } else {
                    this._panel.webview.postMessage({ command: 'receiveMessage', text: `❌ Erreur: ${response.error}` });
                }
            }
        });
    }
    
    public static createOrShow(extensionUri: vscode.Uri, client: MindusClient) {
        const column = vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.One;
        if (ChatPanel.currentPanel) {
            ChatPanel.currentPanel._panel.reveal(column);
            return;
        }
        const panel = vscode.window.createWebviewPanel('mindusChat', 'Mindus Forge Chat', column, { enableScripts: true });
        ChatPanel.currentPanel = new ChatPanel(panel, extensionUri, client);
    }
    
    private _getHtml(): string {
        return `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <style>
                    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 20px; margin: 0; height: 100vh; display: flex; flex-direction: column; }
                    #chat-container { flex: 1; overflow-y: auto; border: 1px solid #ccc; border-radius: 8px; padding: 16px; margin-bottom: 16px; background: #f9f9f9; }
                    .message { margin-bottom: 12px; padding: 8px 12px; border-radius: 8px; max-width: 80%; }
                    .user { background: #0066cc; color: white; margin-left: auto; text-align: right; }
                    .assistant { background: #e0e0e0; color: #333; margin-right: auto; }
                    #input-container { display: flex; gap: 8px; }
                    #message-input { flex: 1; padding: 10px; border: 1px solid #ccc; border-radius: 6px; }
                    button { padding: 10px 20px; background: #0066cc; color: white; border: none; border-radius: 6px; cursor: pointer; }
                    h2 { margin-top: 0; color: #0066cc; }
                </style>
            </head>
            <body>
                <h2>🤖 Mindus Forge Chat</h2>
                <div id="chat-container"></div>
                <div id="input-container">
                    <input type="text" id="message-input" placeholder="Pose ta question..." />
                    <button id="send-btn">Envoyer</button>
                </div>
                <script>
                    const vscode = acquireVsCodeApi();
                    const chatContainer = document.getElementById('chat-container');
                    const messageInput = document.getElementById('message-input');
                    const sendBtn = document.getElementById('send-btn');
                    function addMessage(text, isUser) {
                        const messageDiv = document.createElement('div');
                        messageDiv.className = 'message ' + (isUser ? 'user' : 'assistant');
                        messageDiv.textContent = text;
                        chatContainer.appendChild(messageDiv);
                        chatContainer.scrollTop = chatContainer.scrollHeight;
                    }
                    sendBtn.addEventListener('click', () => {
                        const text = messageInput.value.trim();
                        if (!text) return;
                        addMessage(text, true);
                        vscode.postMessage({ command: 'sendMessage', text: text });
                        messageInput.value = '';
                    });
                    messageInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') sendBtn.click(); });
                    window.addEventListener('message', (event) => {
                        if (event.data.command === 'receiveMessage') addMessage(event.data.text, false);
                    });
                    addMessage('👋 Bonjour ! Je suis Mindus Forge. Comment puis-je t\'aider ?', false);
                </script>
            </body>
            </html>
        `;
    }
    
    public dispose() {
        ChatPanel.currentPanel = undefined;
        this._panel.dispose();
        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) x.dispose();
        }
    }
}
