export interface Profile { id: number; name: string; username?: string; email?: string | null; plan_type: string; is_vip: boolean; }
export interface Credits { forge_credits: number; plan_type: string; plan_status: string; is_vip: boolean; }
export interface ApiLimits {
    chat_enabled: boolean; max_input_tokens: number; max_output_tokens: number;
    requests_per_minute: number; requests_per_day: number; min_credits_per_request: number;
}
export interface Model {
    id: string; display_name: string; tier: string; is_free: boolean; is_available: boolean;
    credit_cost?: number; context_window?: number; api_limits?: ApiLimits;
}
export interface Usage { window_days: number; requests: number; successful: number; failed: number; tokens: number; }
export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string; }
export interface ChatReply {
    content: string; model: string; finish_reason: string; session_uuid?: string;
    billing?: { credits_charged: number; credits_remaining: number };
}
export interface Session { session_uuid: string; title: string; updated_at: string | null; }
export interface SessionDetail extends Session { messages: { role: string; content: string }[]; message_count?: number; }
export interface ChatOptions { model?: string; system?: string; max_tokens?: number; temperature?: number; signal?: AbortSignal; }
