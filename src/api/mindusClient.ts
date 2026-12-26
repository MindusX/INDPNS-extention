/**
 * Client de l'API publique Mindus Forge v1 (api_public_routes.py du dépôt MindusX/MindusAI).
 * Aucune dépendance : http/https de Node (pris en charge par le réglage proxy de VS Code).
 */
import * as http from 'http';
import * as https from 'https';
import { validateApiUrl } from '../core/security';
import { ChatMsg, ChatOptions, ChatReply, Credits, Model, Profile, Session, SessionDetail, Usage } from './types';

export class ApiError extends Error {
    constructor(message: string, readonly status: number, readonly code = 'ERROR', readonly retryAfter?: number) {
        super(message);
        this.name = 'ApiError';
    }
}

const MESSAGES: Record<string, string> = {
    MISSING_API_KEY: 'Non connecté : utilisez « Mindus Forge: Connexion ».',
    INVALID_API_KEY: 'Clé API invalide ou révoquée. Reconnectez-vous.',
    KEY_INACTIVE: 'Cette clé API est désactivée.',
    INSUFFICIENT_SCOPE: 'La clé API doit avoir les droits « read » et « write ».',
    INSUFFICIENT_CREDITS: 'Crédits insuffisants : choisissez un modèle gratuit ou rechargez sur Mindus Forge.',
    SUBSCRIPTION_INACTIVE: 'Abonnement inactif : renouvelez-le sur Mindus Forge.',
    INPUT_TOO_LARGE: 'Contenu trop volumineux pour ce modèle : réduisez la sélection ou changez de modèle.',
    DAILY_LIMIT: 'Limite quotidienne de requêtes API atteinte (remise à zéro à 00:00 UTC).',
    MODEL_DAILY_LIMIT: 'Limite quotidienne de ce modèle atteinte : changez de modèle.',
    PROVIDER_ERROR: 'Le fournisseur IA ne répond pas (rien n’a été débité). Réessayez.',
};

const MAX_RESPONSE = 8 * 1024 * 1024;

export class MindusClient {
    constructor(private readonly getBaseUrl: () => string, private readonly getKey: () => Promise<string | undefined>) {}

    async request<T>(method: string, route: string, body?: unknown,
        opts: { signal?: AbortSignal; timeout?: number; auth?: boolean; raw?: boolean } = {}): Promise<T> {
        const url = new URL(validateApiUrl(this.getBaseUrl()) + '/api/v1' + route);
        const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'mindus-forge-vscode/2.0' };
        if (opts.auth !== false) {
            const key = await this.getKey();
            if (!key) { throw new ApiError(MESSAGES.MISSING_API_KEY, 401, 'MISSING_API_KEY'); }
            headers.Authorization = `Bearer ${key}`;
        }
        const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
        if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(data.length); }
        if (opts.signal?.aborted) { throw new ApiError('Requête annulée.', 0, 'ABORTED'); }

        const res = await new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
            const transport = url.protocol === 'https:' ? https : http;
            let settled = false;
            const done = (fn: () => void) => {
                if (settled) { return; }
                settled = true;
                clearTimeout(timer);
                opts.signal?.removeEventListener('abort', onAbort);
                fn();
            };
            const fail = (e: ApiError) => done(() => { req.destroy(); reject(e); });
            const req = transport.request(url, { method, headers }, r => {
                const chunks: Buffer[] = [];
                let size = 0;
                r.on('data', (c: Buffer) => {
                    size += c.length;
                    if (size > MAX_RESPONSE) { fail(new ApiError('Réponse serveur trop volumineuse.', 0, 'TOO_LARGE')); return; }
                    chunks.push(c);
                });
                r.on('end', () => done(() => resolve({ status: r.statusCode ?? 0, headers: r.headers, text: Buffer.concat(chunks).toString('utf8') })));
                r.on('error', () => fail(new ApiError('Connexion interrompue.', 0, 'NETWORK')));
            });
            const onAbort = () => fail(new ApiError('Requête annulée.', 0, 'ABORTED'));
            const timer = setTimeout(() => fail(new ApiError(
                'Délai dépassé. Un serveur Render en veille peut mettre une minute à répondre : réessayez.', 0, 'TIMEOUT')),
                opts.timeout ?? 60_000);
            opts.signal?.addEventListener('abort', onAbort);
            req.on('error', e => fail(new ApiError(`Erreur réseau : ${(e as NodeJS.ErrnoException).code ?? e.message}`, 0, 'NETWORK')));
            if (data) { req.write(data); }
            req.end();
        });

        // Jamais de redirection suivie : la clé ne doit pas partir vers un autre hôte.
        if (res.status >= 300 && res.status < 400) {
            throw new ApiError(`Le serveur redirige vers ${res.headers.location ?? '?'} : corrigez le réglage mindus-forge.apiUrl.`, res.status, 'REDIRECT');
        }
        let json: any;
        try { json = JSON.parse(res.text); } catch {
            throw new ApiError(`Réponse non JSON (HTTP ${res.status}). Vérifiez mindus-forge.apiUrl.`, res.status, 'BAD_RESPONSE');
        }
        if (opts.raw && res.status === 200) { return json as T; }
        if (!json || typeof json !== 'object' || json.success !== true || json.data === undefined) {
            const code = typeof json?.code === 'string' ? json.code : 'HTTP_' + res.status;
            const retry = Number(res.headers['retry-after']) || undefined;
            const msg = MESSAGES[code] ?? (typeof json?.error === 'string' ? json.error.slice(0, 500) : `Erreur HTTP ${res.status}`);
            throw new ApiError(msg, res.status, code, retry);
        }
        return json.data as T;
    }

    /** Une seule reprise, et seulement pour les lectures (aucun risque de double débit). */
    private get<T>(route: string): Promise<T> {
        return this.request<T>('GET', route).catch(e => {
            if (e instanceof ApiError && e.code === 'NETWORK') { return this.request<T>('GET', route); }
            throw e;
        });
    }

    status() { return this.request<{ status: string }>('GET', '/status', undefined, { auth: false }); }
    me() { return this.get<Profile>('/me'); }
    credits() { return this.get<Credits>('/credits'); }
    usage(days = 30) { return this.get<Usage>(`/usage?days=${days}`); }

    async models(): Promise<{ models: Model[]; default_id: string }> {
        const d = await this.get<{ models: Model[]; default_id: string }>('/models');
        if (!Array.isArray(d.models)) { throw new ApiError('Catalogue de modèles invalide.', 200, 'BAD_RESPONSE'); }
        return { models: d.models.filter(m => m && typeof m.id === 'string'), default_id: String(d.default_id ?? '') };
    }

    /** Routes réellement publiées par le serveur (pour activer les fonctions optionnelles). */
    async serverPaths(): Promise<string[]> {
        const spec = await this.request<{ paths?: Record<string, unknown> }>('GET', '/openapi.json', undefined, { auth: false, raw: true });
        return Object.keys(spec.paths ?? {});
    }

    async chat(messages: ChatMsg[], o: ChatOptions = {}): Promise<ChatReply> {
        const { signal, ...rest } = o;
        return this.checkReply(await this.request<ChatReply>('POST', '/chat/completions', { messages, ...rest }, { signal, timeout: 180_000 }));
    }

    async sendInSession(id: string, content: string, o: ChatOptions = {}): Promise<ChatReply> {
        const { signal, ...rest } = o;
        return this.checkReply(await this.request<ChatReply>('POST', `/chat/sessions/${encodeURIComponent(id)}/messages`,
            { content, ...rest }, { signal, timeout: 180_000 }));
    }

    private checkReply(r: ChatReply): ChatReply {
        if (typeof r?.content !== 'string') { throw new ApiError('Réponse IA invalide.', 200, 'BAD_RESPONSE'); }
        return r;
    }

    async listSessions(offset = 0, limit = 20) {
        return this.get<{ sessions: Session[] }>(`/chat/sessions?limit=${limit}&offset=${offset}`);
    }
    createSession(title?: string) { return this.request<Session>('POST', '/chat/sessions', title ? { title } : {}); }
    getSession(id: string) { return this.get<SessionDetail>(`/chat/sessions/${encodeURIComponent(id)}?limit=200`); }
    renameSession(id: string, title: string) { return this.request<Session>('PATCH', `/chat/sessions/${encodeURIComponent(id)}`, { title }); }
    deleteSession(id: string) { return this.request<unknown>('DELETE', `/chat/sessions/${encodeURIComponent(id)}`); }

    /** Disponible seulement après application du correctif backend-patch/. */
    research(query: string, signal?: AbortSignal) {
        return this.request<{ results: { title: string; url: string; snippet?: string }[] }>('POST', '/research/search', { query }, { signal });
    }
}
