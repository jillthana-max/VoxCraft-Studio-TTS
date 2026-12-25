import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_PREFERENCES } from '../utils/storage';
import { DEFAULT_THEME, normalizeTheme } from './theme';

test('the default theme is Warm Analog Hi-Fi', () => {
  assert.equal(DEFAULT_THEME, 'analog');
  assert.equal(DEFAULT_PREFERENCES.theme, DEFAULT_THEME);
});

test('normalizeTheme keeps a saved choice and falls back to the default', () => {
  for (const theme of ['dark', 'light', 'analog'] as const) assert.equal(normalizeTheme(theme), theme);
  for (const bad of [undefined, null, '', 'sepia', 1]) assert.equal(normalizeTheme(bad), DEFAULT_THEME);
});

test('index.html starts in the default theme, so new visitors see no colour flash', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, new RegExp(`<html[^>]*data-theme="${DEFAULT_THEME}"`));
});
