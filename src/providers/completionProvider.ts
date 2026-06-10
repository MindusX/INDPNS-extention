import * as vscode from 'vscode';
import { MindusClient } from '../api/mindusClient';

export class CompletionProvider implements vscode.CompletionItemProvider {
    private debounceTimer: NodeJS.Timeout | null = null;
    
    constructor(private client: MindusClient) {}
    
    async provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position
    ): Promise<vscode.CompletionItem[] | null> {
        const linePrefix = document.lineAt(position).text.substr(0, position.character);
        if (linePrefix.trim().length < 3) return null;
        
        return new Promise((resolve) => {
            if (this.debounceTimer) clearTimeout(this.debounceTimer);
            this.debounceTimer = setTimeout(async () => {
                const textBeforeCursor = document.getText(new vscode.Range(0, 0, position.line, position.character));
                const suggestion = await this.client.getCompletion(textBeforeCursor, document.languageId);
                if (suggestion) {
                    const item = new vscode.CompletionItem(suggestion, vscode.CompletionItemKind.Text);
                    item.insertText = suggestion;
                    item.detail = 'Mindus Forge AI';
                    resolve([item]);
                } else {
                    resolve(null);
                }
            }, 400);
        });
    }
}
