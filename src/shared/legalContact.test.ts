import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LEGAL_PRIVACY_VERSION,
  LEGAL_TERMS_VERSION,
  VOICE_CLONE_CONSENT_VERSION,
} from './legal/versions.ts';
import { TERMS_OF_SERVICE_TH } from './legal/terms.ts';
import { PRIVACY_POLICY_TH } from './legal/privacy.ts';
import {
  LEGAL_CONTACT_FALLBACK_TH,
  buildHealthPayload,
  parseLegalContactEmail,
  resolveLegalParagraphParts,
} from './legal/contact.ts';

test('parseLegalContactEmail accepts valid plain email addresses and trims outer spaces', () => {
  assert.equal(parseLegalContactEmail('legal-contact@example.com'), 'legal-contact@example.com');
  assert.equal(parseLegalContactEmail('  legal-contact@example.com  '), 'legal-contact@example.com');
  assert.equal(
    parseLegalContactEmail('privacy+pdpa@mail.example.com'),
    'privacy+pdpa@mail.example.com',
  );

  // Exactly 254 characters (valid local <= 64, domain labels <= 63)
  const local = 'a'.repeat(64);
  const label = 'b'.repeat(61);
  // 64 + 1 (@) + 61 + 1 + 61 + 1 + 61 + 4 (.com) = 254
  const maxEmail = `${local}@${label}.${label}.${label}.com`;
  assert.equal(maxEmail.length, 254);
  assert.equal(parseLegalContactEmail(maxEmail), maxEmail);
});

test('parseLegalContactEmail rejects empty, malformed, oversized, or multi-address values', () => {
  const invalidValues: Array<string | null | undefined> = [
    undefined,
    null,
    '',
    '   ',
    'not-an-email',
    '@example.com',
    'user@',
    'user@localhost',
    'user@.example.com',
    'user@example.com.',
    'user@example..com',
    'user@-example.com',
    'user@example.c',
    '.user@example.com',
    'user.@example.com',
    'us..er@example.com',
    'a@example.com b@example.com',
    'a@example.com,b@example.com',
    'Support <legal-contact@example.com>',
    '<legal-contact@example.com>',
    'legal-contact@example.com\nX-Injected: 1',
    'legal-contact@example.com\r\n',
    'legal contact@example.com',
    `${'a'.repeat(65)}@example.com`,
    `${'a'.repeat(64)}@${'b'.repeat(61)}.${'b'.repeat(61)}.${'b'.repeat(62)}.com`, // 255 chars
  ];

  for (const val of invalidValues) {
    assert.equal(parseLegalContactEmail(val), null, `expected null for ${JSON.stringify(val)}`);
  }
});

test('buildHealthPayload keeps existing public fields and exposes validated legalContactEmail', () => {
  assert.deepEqual(buildHealthPayload({ LEGAL_CONTACT_EMAIL: '  legal-contact@example.com ' }), {
    ok: true,
    authRequired: true,
    mcpPath: '/mcp',
    legalContactEmail: 'legal-contact@example.com',
  });

  assert.deepEqual(buildHealthPayload({ LEGAL_CONTACT_EMAIL: '' }), {
    ok: true,
    authRequired: true,
    mcpPath: '/mcp',
    legalContactEmail: null,
  });

  assert.deepEqual(buildHealthPayload({ LEGAL_CONTACT_EMAIL: 'bad <email>' }), {
    ok: true,
    authRequired: true,
    mcpPath: '/mcp',
    legalContactEmail: null,
  });

  assert.deepEqual(buildHealthPayload({}), {
    ok: true,
    authRequired: true,
    mcpPath: '/mcp',
    legalContactEmail: null,
  });
});

test('resolveLegalParagraphParts replaces placeholders in Terms and Privacy with email or fallback', () => {
  for (const doc of [TERMS_OF_SERVICE_TH, PRIVACY_POLICY_TH]) {
    const allParagraphs = doc.sections.flatMap((s) => s.paragraphs);

    // With configured email
    let emailMatches = 0;
    for (const p of allParagraphs) {
      const parts = resolveLegalParagraphParts(p, 'legal-contact@example.com');
      const combined = parts
        .map((part) => (part.type === 'email' ? part.email : part.text))
        .join('');
      assert.doesNotMatch(combined, /\[กรอกอีเมล/);
      assert.doesNotMatch(combined, /undefined/);
      emailMatches += parts.filter(
        (part) => part.type === 'email' && part.email === 'legal-contact@example.com',
      ).length;
    }
    assert.equal(emailMatches, 1, `expected exactly one email slot in ${doc.id}`);

    // Without configured email (null / invalid)
    for (const missing of [null, undefined, '', 'not-an-email']) {
      let fallbackMatches = 0;
      for (const p of allParagraphs) {
        const parts = resolveLegalParagraphParts(p, missing);
        assert.equal(parts.some((part) => part.type === 'email'), false);
        const combined = parts.map((part) => (part.type === 'text' ? part.text : part.email)).join('');
        assert.doesNotMatch(combined, /\[กรอกอีเมล/);
        assert.doesNotMatch(combined, /undefined/);
        if (combined.includes(LEGAL_CONTACT_FALLBACK_TH)) {
          fallbackMatches += 1;
        }
      }
      assert.equal(
        fallbackMatches,
        1,
        `expected exactly one fallback line in ${doc.id} when contact is ${JSON.stringify(missing)}`,
      );
    }
  }
});

test('legal document versions remain unchanged from main so users are not forced to re-accept', () => {
  assert.equal(LEGAL_TERMS_VERSION, '2026-12-15-draft');
  assert.equal(LEGAL_PRIVACY_VERSION, '2026-12-15-draft');
  assert.equal(VOICE_CLONE_CONSENT_VERSION, '2026-12-15-draft');
});
