import * as vscode from 'vscode';
import { MindusClient } from './api/mindusClient';
import { CompletionProvider } from './providers/completionProvider';
import { ChatPanel } from './webview/chatPanel';

export function activate(context: vscode.ExtensionContext) {
    console.log('Mindus Forge est actif !');
    
    const config = vscode.workspace.getConfiguration('mindus-forge');
    const apiUrl = config.get<string>('apiUrl') || 'https://mindusforge.onrender.com';
    const apiKey = config.get<string>('apiKey') || '';
    const client = new MindusClient(apiUrl, apiKey);
    
    // Commande : Générer un projet
    const generateCommand = vscode.commands.registerCommand('mindus-forge.generateProject', async () => {
        const prompt = await vscode.window.showInputBox({
            prompt: 'Décris le projet que tu veux générer',
            placeHolder: 'Ex: Une API REST Flask avec authentification JWT'
        });
        if (!prompt) return;
        
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Mindus Forge - Génération du projet...'
        }, async () => {
            const result = await client.generateProject(prompt);
            if (result.success) {
                const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
                if (!workspaceFolder) {
                    vscode.window.showErrorMessage('Ouvre un dossier de projet d\'abord');
                    return;
                }
                for (const file of result.files) {
                    const filePath = vscode.Uri.joinPath(workspaceFolder.uri, file.path);
                    const dirPath = filePath.with({ path: filePath.path.substring(0, filePath.path.lastIndexOf('/')) });
                    await vscode.workspace.fs.createDirectory(dirPath);
                    await vscode.workspace.fs.writeFile(filePath, Buffer.from(file.content, 'utf-8'));
                }
                vscode.window.showInformationMessage(`✅ Projet généré : ${result.files.length} fichiers créés`);
            } else {
                vscode.window.showErrorMessage(`❌ Erreur : ${result.error}`);
            }
        });
    });
    
    // Commande : Analyser le code
    const analyzeCommand = vscode.commands.registerCommand('mindus-forge.analyzeCode', async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showWarningMessage('Ouvre un fichier d\'abord');
            return;
        }
        const code = editor.document.getText();
        const fileName = editor.document.fileName.split('/').pop() || 'fichier';
        
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Mindus Forge - Analyse du code...'
        }, async () => {
            const result = await client.analyzeCode(code, fileName);
            if (result.success) {
                const panel = vscode.window.createWebviewPanel('mindusAnalysis', `Analyse de ${fileName}`, vscode.ViewColumn.Beside, { enableScripts: true });
                panel.webview.html = `<html><body><h1>🤖 Mindus Forge - Analyse</h1><pre>${result.analysis}</pre></body></html>`;
            } else {
                vscode.window.showErrorMessage(`❌ Analyse échouée : ${result.error}`);
            }
        });
    });
    
    // Commande : Ouvrir le chat
    const chatCommand = vscode.commands.registerCommand('mindus-forge.openChat', () => {
        ChatPanel.createOrShow(context.extensionUri, client);
    });
    
    // Autocomplétion
    const completionProvider = vscode.languages.registerCompletionItemProvider(
        ['javascript', 'typescript', 'python', 'java', 'go', 'rust', 'php'],
        new CompletionProvider(client),
        '.', ' ', '(', '{', '[', '\n'
    );
    
    context.subscriptions.push(generateCommand, analyzeCommand, chatCommand, completionProvider);
}

export function deactivate() {}
