/**
 * Helper for parsing/validating the public legal contact email (`LEGAL_CONTACT_EMAIL`)
 * and substituting placeholder brackets in legal documents at render time.
 *
 * Keeping the shared Terms/Privacy source files byte-identical ensures document
 * versions remain unchanged and existing users are not forced to re-accept.
 */

export const LEGAL_CONTACT_FALLBACK_TH =
  'ติดต่อผู้ให้บริการผ่านช่องทางที่ระบุในหน้าเข้าสู่ระบบ';

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;

// Strict plain email pattern: no whitespace, no angle brackets, no newlines, no commas.
const PLAIN_EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

const TLD_RE = /^(?:[A-Za-z]{2,}|xn--[A-Za-z0-9-]{2,})$/;

const LEGAL_CONTACT_PLACEHOLDER_RE = /\[กรอกอีเมลหรือช่องทางติดต่อ[^\]]*\]/g;

export function parseLegalContactEmail(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.includes('\n') || raw.includes('\r')) return null;

  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LENGTH) return null;
  if (!PLAIN_EMAIL_RE.test(trimmed)) return null;

  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@')) return null;

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length > MAX_LOCAL_LENGTH) return null;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;

  const tld = domain.slice(domain.lastIndexOf('.') + 1);
  if (!TLD_RE.test(tld)) return null;

  return trimmed;
}

export interface HealthPayload {
  ok: true;
  authRequired: true;
  mcpPath: '/mcp';
  legalContactEmail: string | null;
}

export function buildHealthPayload(env: Record<string, string | undefined>): HealthPayload {
  return {
    ok: true,
    authRequired: true,
    mcpPath: '/mcp',
    legalContactEmail: parseLegalContactEmail(env.LEGAL_CONTACT_EMAIL),
  };
}

export type LegalParagraphPart =
  | { type: 'text'; text: string }
  | { type: 'email'; email: string };

export function resolveLegalParagraphParts(
  paragraph: string,
  contactEmail: string | null | undefined,
): LegalParagraphPart[] {
  const matches = Array.from(paragraph.matchAll(LEGAL_CONTACT_PLACEHOLDER_RE));
  if (matches.length === 0) {
    return [{ type: 'text', text: paragraph }];
  }

  const validEmail = parseLegalContactEmail(contactEmail);
  const parts: LegalParagraphPart[] = [];
  let cursor = 0;

  const pushText = (text: string) => {
    if (!text) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.type === 'text') {
      prev.text += text;
    } else {
      parts.push({ type: 'text', text });
    }
  };

  for (const match of matches) {
    const start = match.index ?? 0;
    if (start > cursor) {
      pushText(paragraph.slice(cursor, start));
    }
    if (validEmail) {
      parts.push({ type: 'email', email: validEmail });
    } else {
      pushText(LEGAL_CONTACT_FALLBACK_TH);
    }
    cursor = start + match[0].length;
  }

  if (cursor < paragraph.length) {
    pushText(paragraph.slice(cursor));
  }

  return parts;
}
