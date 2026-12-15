import { useEffect, useState } from 'react';
import { parseLegalContactEmail } from '../shared/legal/contact';

let cachedEmail: string | null = null;
let hasLoaded = false;
let inflight: Promise<string | null> | null = null;

function fetchLegalContactEmail(): Promise<string | null> {
  if (hasLoaded) return Promise.resolve(cachedEmail);
  if (inflight) return inflight;

  inflight = fetch('/api/health')
    .then(async (resp) => {
      if (!resp.ok) return null;
      const data = (await resp.json().catch(() => null)) as {
        legalContactEmail?: unknown;
      } | null;
      return typeof data?.legalContactEmail === 'string'
        ? parseLegalContactEmail(data.legalContactEmail)
        : null;
    })
    .catch(() => null)
    .then((email) => {
      cachedEmail = email;
      hasLoaded = true;
      inflight = null;
      return email;
    });

  return inflight;
}

/**
 * Fetches the public legal contact email from `/api/health` once per page session
 * and caches it for all legal document modals (works both before and after sign-in).
 */
export function useLegalContactEmail(): string | null {
  const [email, setEmail] = useState<string | null>(() => cachedEmail);

  useEffect(() => {
    if (hasLoaded) {
      setEmail(cachedEmail);
      return;
    }
    let cancelled = false;
    void fetchLegalContactEmail().then((resolved) => {
      if (!cancelled) {
        setEmail(resolved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return email;
}
