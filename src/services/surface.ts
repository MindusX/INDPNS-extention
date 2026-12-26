/** Seul canal d'affichage des réponses, plans et rapports : le panneau de conversation. */
import { Diff } from '../core/diff';
import { Task } from '../core/agentRunner';

export interface Action { label: string; run: () => unknown; }

export interface ApprovalRequest {
    title: string;
    ok: string;
    detail?: string;
    markdown?: string;
    diff?: Diff;
    /** Ouvre la prévisualisation dans l'éditeur, seulement sur demande. */
    view?: () => unknown;
}

export interface Surface {
    say(markdown: string, actions?: Action[]): void;
    note(text: string): void;
    approve(request: ApprovalRequest, signal?: AbortSignal): Promise<boolean>;
    taskChanged(task: Task): void;
    /** Affiche l'état « génération en cours » avec annulation. */
    run<T>(label: string, work: (signal: AbortSignal) => Promise<T>): Promise<T>;
    focus(): Promise<void>;
}
