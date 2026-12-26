/** Connexion au compte : clé API dans SecretStorage, profil, crédits, modèles. Le serveur fait foi. */
import * as vscode from 'vscode';
import { ApiError, MindusClient } from '../api/mindusClient';
import { Credits, Model, Profile, Usage } from '../api/types';
import { AGENT_MIN_INPUT, Budget, budgetFor, pickModel } from '../core/budget';

const SECRET = 'mindus-forge.apiKey';
const DEFAULT_URL = 'https://forge.indpns.com';

export class Session {
    profile?: Profile;
    credits?: Credits;
    usage?: Usage;
    models: Model[] = [];
    defaultModel = '';
    lastError = '';
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChange = this.changed.event;
    readonly client: MindusClient;

    constructor(private readonly context: vscode.ExtensionContext) {
        this.client = new MindusClient(
            () => vscode.workspace.getConfiguration('mindus-forge').get<string>('apiUrl') || DEFAULT_URL,
            async () => context.secrets.get(SECRET));
    }

    /** Reprend l'ancien réglage en clair (V1), uniquement s'il vient des réglages utilisateur. */
    async migrate(): Promise<void> {
        const config = vscode.workspace.getConfiguration('mindus-forge');
        const key = config.inspect<string>('apiKey');
        if (key?.globalValue) {
            await this.context.secrets.store(SECRET, key.globalValue);
            await config.update('apiKey', undefined, vscode.ConfigurationTarget.Global);
            void vscode.window.showInformationMessage('Mindus Forge : votre clé API a été déplacée des réglages vers le stockage sécurisé.');
        }
        if (key?.workspaceValue) {
            void vscode.window.showWarningMessage('Mindus Forge : une clé API figure dans les réglages de ce projet. Elle est ignorée ; supprimez-la et révoquez-la si le projet a été partagé.');
        }
        if (config.inspect<string>('apiUrl')?.globalValue?.replace(/\/+$/, '') === 'https://mindusforge.onrender.com') {
            await config.update('apiUrl', undefined, vscode.ConfigurationTarget.Global);
        }
    }

    async connect(): Promise<void> {
        const key = await vscode.window.showInputBox({
            title: 'Connexion à Mindus Forge', password: true, ignoreFocusOut: true,
            prompt: 'Collez une clé API (droits read + write), créée sur la page /api-keys de Mindus Forge',
            validateInput: v => /^mf_[A-Za-z0-9_-]{20,}$/.test(v.trim()) ? undefined : 'Une clé commence par mf_',
        });
        if (!key) { return; }
        const previous = await this.context.secrets.get(SECRET);
        await this.context.secrets.store(SECRET, key.trim());
        try {
            await this.refresh(true);
            void vscode.window.showInformationMessage(`Mindus Forge : connecté (${this.profile?.name}).`);
        } catch (e) {
            if (previous) { await this.context.secrets.store(SECRET, previous); } else { await this.context.secrets.delete(SECRET); }
            await this.refresh().catch(() => undefined);
            throw e;
        }
    }

    async disconnect(): Promise<void> {
        await this.context.secrets.delete(SECRET);
        this.reset();
        this.changed.fire();
    }

    private reset(): void {
        this.profile = undefined; this.credits = undefined; this.usage = undefined; this.models = []; this.lastError = '';
    }

    async refresh(throwOnError = false): Promise<void> {
        if (!await this.context.secrets.get(SECRET)) { this.reset(); this.changed.fire(); return; }
        try {
            this.profile = await this.client.me();
            const [credits, models, usage] = await Promise.all([
                this.client.credits(), this.client.models(), this.client.usage().catch(() => undefined)]);
            this.credits = credits; this.models = models.models; this.defaultModel = models.default_id; this.usage = usage;
            this.lastError = '';
        } catch (e) {
            if (e instanceof ApiError && e.status === 401) { this.reset(); }
            this.lastError = (e as Error).message;
            if (throwOnError) { throw e; }
        } finally {
            this.changed.fire();
        }
    }

    get selected(): string { return this.context.globalState.get<string>('model', ''); }

    /** Modèle effectif et budget. forAgent exige un contexte suffisant, sans jamais choisir un modèle payant. */
    async model(forAgent = false): Promise<{ id: string; budget: Budget }> {
        if (!this.models.length) { await this.refresh(true); }
        const m = pickModel(this.models, this.defaultModel, this.selected, forAgent ? AGENT_MIN_INPUT : 0);
        if (!m) {
            throw new Error(this.selected ? `Le modèle « ${this.selected} » n’est pas disponible. Choisissez-en un autre.`
                : 'Aucun modèle gratuit adapté : choisissez un modèle (« Mindus Forge: Choisir le modèle »).');
        }
        if (forAgent && (m.api_limits?.max_input_tokens ?? 0) < AGENT_MIN_INPUT) {
            throw new Error(`Le modèle « ${m.id} » a un contexte trop petit pour l’agent. Choisissez-en un autre.`);
        }
        return { id: m.id, budget: budgetFor(m) };
    }

    async select(id: string): Promise<void> {
        if (id && !this.models.some(m => m.id === id && m.is_available && m.api_limits?.chat_enabled !== false)) {
            throw new Error('Ce modèle n’est pas disponible pour votre compte.');
        }
        await this.context.globalState.update('model', id);
        this.changed.fire();
    }

    async pickModel(): Promise<void> {
        await this.refresh(true);
        const items = [{ label: 'Automatique (gratuit)', id: '', description: 'jamais de modèle payant' },
            ...this.models.filter(m => m.is_available && m.api_limits?.chat_enabled !== false).map(m => ({
                label: m.display_name || m.id, id: m.id,
                description: `${m.is_free ? 'gratuit' : `dès ${m.api_limits?.min_credits_per_request ?? 1} crédit(s)`} · ${m.api_limits?.max_input_tokens ?? '?'} jetons en entrée · ${m.api_limits?.requests_per_day ?? '?'}/jour`,
            }))];
        const choice = await vscode.window.showQuickPick(items, { title: 'Modèle IA' });
        if (choice) { await this.context.globalState.update('model', choice.id); this.changed.fire(); }
    }
}
