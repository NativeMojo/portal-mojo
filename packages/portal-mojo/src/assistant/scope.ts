import type { CustomerAssistantContext, CustomerAssistantScope } from './types';

const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Canonical local reference only. The server alone supplies the opaque context_key. */
export function customerAssistantScope(ownerId: unknown, profile: unknown, groupId: unknown, context: unknown = null): CustomerAssistantScope | null {
    if (!positive(ownerId) || !positive(groupId) || typeof profile !== 'string' || !/^[a-z][a-z0-9_]{0,79}$/.test(profile)) return null;
    let reference: CustomerAssistantContext = null;
    if (context != null) {
        const raw = object(context);
        if (!raw || raw.type !== 'kiosk' || !positive(raw.kiosk) || Object.keys(raw).length !== 2) return null;
        reference = { type: 'kiosk', kiosk: raw.kiosk };
    }
    return { ownerId, profile, groupId, context: reference };
}

