/**
 * Unified API key authentication for `/api/*` and `/mcp`:
 * supports legacy `BOT_API_KEY` (transitional), Personal API Keys (`vxk_...`),
 * and LINE AutoCut Service Keys (`vxs_...` with mandatory `X-On-Behalf-Of: line:<userId>`).
 */
import type { ApiActor } from './apiAccess.ts';
import {
  isManagedApiKeyFormat,
  parseOnBehalfOf,
  type ApiKeyKind,
  type ApiKeyStore,
} from './apiKeyStore.ts';
import { extractBotApiKey, verifyBotApiKey, type StudioRole } from './authGuard.ts';

export interface ResolvedApiKeyIdentity {
  actor: Extract<ApiActor, 'bot' | 'personal_key' | 'service_key'>;
  uid: string;
  email: string;
  role: StudioRole;
  /** Account/virtual UID used for voice ownership and bot history isolation. */
  voiceUid?: string;
  /** Role used for voice ownership checks (service_key end users are always 'user', never 'owner'). */
  voiceRole?: StudioRole;
  onBehalfOf?: string;
  apiKey?: {
    id: string;
    name: string;
    kind: ApiKeyKind;
    dailyCreditLimit: number | null;
  };
  limiterKey: string;
}

export type ApiKeyAuthResult =
  | { matched: false }
  | { matched: true; ok: true; identity: ResolvedApiKeyIdentity }
  | { matched: true; ok: false; status: 400 | 401 | 403; code: string; error: string };

export async function authenticateApiKeyRequest(
  headers: {
    'x-bot-api-key'?: string | string[];
    'x-api-key'?: string | string[];
    'x-on-behalf-of'?: string | string[];
    authorization?: string | string[];
  },
  deps: {
    apiKeys: ApiKeyStore;
    legacyBotApiKey?: string;
    roleOfEmail: (email: string) => StudioRole | null;
    ip?: string;
  },
): Promise<ApiKeyAuthResult> {
  const providedKey = extractBotApiKey(headers);
  if (!providedKey) return { matched: false };

  // 1. Transitional legacy BOT_API_KEY (kept until BL-032)
  if (verifyBotApiKey(providedKey, deps.legacyBotApiKey)) {
    return {
      matched: true,
      ok: true,
      identity: {
        actor: 'bot',
        uid: 'bot',
        email: 'bot@internal',
        role: 'owner',
        limiterKey: `bot:${deps.ip || 'default'}`,
      },
    };
  }

  // 2. Managed Personal (`vxk_`) or Service (`vxs_`) API key
  if (isManagedApiKeyFormat(providedKey)) {
    const rec = await deps.apiKeys.verifyKey(providedKey);
    if (!rec) {
      return {
        matched: true,
        ok: false,
        status: 401,
        code: 'INVALID_API_KEY',
        error: 'Invalid or revoked API key.',
      };
    }

    if (rec.kind === 'service') {
      const obo = parseOnBehalfOf(headers['x-on-behalf-of']);
      if (!obo) {
        return {
          matched: true,
          ok: false,
          status: 400,
          code: 'ON_BEHALF_OF_REQUIRED',
          error: 'Service key requests require a valid X-On-Behalf-Of: line:<userId> header.',
        };
      }
      return {
        matched: true,
        ok: true,
        identity: {
          actor: 'service_key',
          uid: rec.ownerUid,
          email: rec.ownerEmail,
          role: 'owner',
          voiceUid: obo.ownerUid,
          voiceRole: 'user',
          onBehalfOf: obo.raw,
          apiKey: {
            id: rec.id,
            name: rec.name,
            kind: 'service',
            dailyCreditLimit: null,
          },
          limiterKey: `skey:${rec.id}`,
        },
      };
    }

    const role = deps.roleOfEmail(rec.ownerEmail);
    if (!role) {
      return {
        matched: true,
        ok: false,
        status: 403,
        code: 'EMAIL_NOT_ALLOWED',
        error: 'The owner of this API key is no longer authorized.',
      };
    }
    return {
      matched: true,
      ok: true,
      identity: {
        actor: 'personal_key',
        uid: rec.ownerUid,
        email: rec.ownerEmail,
        role,
        voiceUid: rec.ownerUid,
        voiceRole: role,
        apiKey: {
          id: rec.id,
          name: rec.name,
          kind: 'personal',
          dailyCreditLimit: rec.dailyCreditLimit,
        },
        limiterKey: `pkey:${rec.id}`,
      },
    };
  }

  // 3. Explicit X-Api-Key / X-Bot-Api-Key header that matched neither legacy nor managed key → 401
  if (headers['x-bot-api-key'] || headers['x-api-key']) {
    return {
      matched: true,
      ok: false,
      status: 401,
      code: 'INVALID_API_KEY',
      error: 'Invalid API key.',
    };
  }

  // Otherwise Authorization: Bearer <token> may be a Firebase ID token
  return { matched: false };
}
