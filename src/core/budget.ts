/** Choix du modèle et budget de contexte, d'après api_limits (GET /api/v1/models). */
import { Model } from '../api/types';

export interface Budget { inputChars: number; outputTokens: number; }

export function budgetFor(model: Model | undefined): Budget {
    const input = model?.api_limits?.max_input_tokens ?? 2000;
    const output = model?.api_limits?.max_output_tokens ?? 1024;
    // Le serveur estime 1 jeton ≈ 3 caractères ; marge de 10 % + enveloppe des messages.
    return { inputChars: Math.max(2000, Math.floor((input * 0.9 - 100) * 3)), outputTokens: output };
}

export const AGENT_MIN_INPUT = 5000;

/** Ne choisit jamais un modèle payant à la place de l'utilisateur. */
export function pickModel(models: Model[], defaultId: string, wanted: string, minInput = 0): Model | undefined {
    const usable = models.filter(m => m.is_available && m.api_limits?.chat_enabled !== false);
    const input = (m: Model) => m.api_limits?.max_input_tokens ?? 0;
    if (wanted) { return usable.find(m => m.id === wanted); }
    const def = usable.find(m => m.id === defaultId);
    if (def && def.is_free && input(def) >= minInput) { return def; }
    const free = usable.filter(m => m.is_free).sort((a, b) => input(b) - input(a));
    return free.find(m => input(m) >= minInput) ?? (minInput ? undefined : free[0]);
}
