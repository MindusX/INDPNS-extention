import * as vscode from 'vscode';
import { MindusClient } from '../api/mindusClient';

export class CompletionProvider implements vscode.CompletionItemProvider {
    private debounceTimer: NodeJS.Timeout | null = null;
    private abortController: AbortController | null = null;
    
    constructor(private client: MindusClient) {}
    
    async provideCompletionItems(
        document: vscode.TextDocument,
        position: vscode.Position,
        token: vscode.CancellationToken
    ): Promise<vscode.CompletionItem[] | null> {
        // Récupérer le texte de la ligne avant le curseur
        const linePrefix = document.lineAt(position).text.substr(0, position.character);
        
        // Ne pas suggérer si trop peu de caractères
        if (linePrefix.trim().length < 3) {
            return null;
        }
        
        return new Promise((resolve) => {
            // Annuler la requête précédente si elle existe
            if (this.abortController) {
                this.abortController.abort();
            }
            
            // Nettoyer le timer précédent
            if (this.debounceTimer) {
                clearTimeout(this.debounceTimer);
            }
            
            // Debounce de 400ms pour éviter trop d'appels API
            this.debounceTimer = setTimeout(async () => {
                try {
                    // Créer un nouvel AbortController pour cette requête
                    this.abortController = new AbortController();
                    
                    // Vérifier si l'utilisateur a annulé
                    if (token.isCancellationRequested) {
                        resolve(null);
                        return;
                    }
                    
                    // Récupérer le texte complet avant le curseur (contexte)
                    const textBeforeCursor = document.getText(
                        new vscode.Range(0, 0, position.line, position.character)
                    );
                    
                    // Obtenir la suggestion via l'API
                    const suggestion = await this.client.getCompletion(
                        textBeforeCursor,
                        document.languageId,
                        this.abortController.signal
                    );
                    
                    // Vérifier si la requête a été annulée
                    if (this.abortController.signal.aborted) {
                        resolve(null);
                        return;
                    }
                    
                    if (suggestion && suggestion.trim().length > 0) {
                        // Créer l'item de complétion
                        const item = new vscode.CompletionItem(suggestion, vscode.CompletionItemKind.Text);
                        item.insertText = suggestion;
                        item.detail = 'Mindus Forge AI';
                        item.documentation = new vscode.MarkdownString(
                            '✨ Suggestion générée par **Mindus Forge**\n\nAppuie sur `Tab` pour accepter'
                        );
                        item.sortText = '0'; // Priorité haute
                        item.preselect = true;
                        
                        resolve([item]);
                    } else {
                        resolve(null);
                    }
                } catch (error) {
                    console.error('Completion error:', error);
                    resolve(null);
                } finally {
                    this.abortController = null;
                }
            }, 400);
        });
    }
}
