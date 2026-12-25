import type { StudioTheme } from './types';

/** Theme for anyone who has no saved choice. `index.html` must start with the same one. */
export const DEFAULT_THEME: StudioTheme = 'analog';

export function normalizeTheme(value: unknown): StudioTheme {
  return value === 'dark' || value === 'light' || value === 'analog' ? value : DEFAULT_THEME;
}
