'use client';

interface SwrEnvelope<T> {
  v: 1;
  savedAt: number;
  data: T;
}

const PREFIX = 'radar_swr_v1:';

/**
 * Browser Stale-While-Revalidate (SWR) instant-paint cache strictly for public market snapshots
 * (quant radar pool, public diagnostics display).
 *
 * - Never used for private mutable user ledgers (cash/positions/fills)
 * - Gracefully handles SSR, QuotaExceededError, and corrupted JSON
 * - Enforces maxAgeMs so ancient snapshots are discarded automatically
 */
export function readClientSwrCache<T>(
  key: string,
  maxAgeMs = 30 * 60_000
): { data: T; savedAt: number } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SwrEnvelope<T>>;
    if (
      parsed.v !== 1 ||
      typeof parsed.savedAt !== 'number' ||
      parsed.data === undefined ||
      Date.now() - parsed.savedAt > maxAgeMs
    ) {
      return null;
    }
    return { data: parsed.data, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export function writeClientSwrCache<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    const envelope: SwrEnvelope<T> = {
      v: 1,
      savedAt: Date.now(),
      data,
    };
    window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    // QuotaExceededError or private browsing mode — prune our own SWR keys and retry once
    try {
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(PREFIX)) {
          window.localStorage.removeItem(k);
        }
      }
      const envelope: SwrEnvelope<T> = { v: 1, savedAt: Date.now(), data };
      window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(envelope));
    } catch {
      // ignore if storage is completely unavailable
    }
  }
}
