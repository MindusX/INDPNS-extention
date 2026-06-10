import axios from 'axios';

export class MindusClient {
    constructor(private baseUrl: string, private apiKey: string) {}
    
    async generateProject(prompt: string): Promise<any> {
        try {
            const response = await axios.post(`${this.baseUrl}/api/forge/generate`, {
                prompt: prompt,
                platform: 'github',
                repository_name: 'temp'
            }, {
                headers: { 'Authorization': `Bearer ${this.apiKey}` }
            });
            return response.data;
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
    
    async analyzeCode(code: string, fileName: string): Promise<any> {
        try {
            const response = await axios.post(`${this.baseUrl}/api/gemini/chat/message`, {
                prompt: `Analyse ce fichier ${fileName}:\n\n${code}\n\nDonne-moi:\n1. Ce que fait ce fichier\n2. Les points forts\n3. Les points faibles\n4. Suggestions d'amélioration`,
                conversation_id: `analyze-${Date.now()}`
            }, {
                headers: { 'Authorization': `Bearer ${this.apiKey}` }
            });
            if (response.data.success) {
                return { success: true, analysis: response.data.response };
            }
            return { success: false, error: response.data.error };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
    
    async getCompletion(context: string, language: string): Promise<string | null> {
        try {
            const response = await axios.post(`${this.baseUrl}/api/code/complete`, {
                context: context,
                language: language,
                max_tokens: 100
            }, {
                headers: { 'Authorization': `Bearer ${this.apiKey}` },
                timeout: 2000
            });
            return response.data.suggestion || null;
        } catch (error) {
            return null;
        }
    }
    
    async sendChatMessage(message: string, conversationId: string): Promise<any> {
        try {
            const response = await axios.post(`${this.baseUrl}/api/gemini/chat/message`, {
                prompt: message,
                conversation_id: conversationId
            }, {
                headers: { 'Authorization': `Bearer ${this.apiKey}` }
            });
            return response.data;
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }
}
