/**
 * Server-only immutable JSONL trade audit log + short-window clientOrderId idempotency cache.
 * Inspired by quants.md `trade-audit-log` and `paper-trading-runbook`.
 * Never throws or blocks the primary order execution path.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface TradeAuditEvent {
  timestamp: string;
  event: 'ORDER_SUBMITTED' | 'ORDER_FILLED' | 'ORDER_REJECTED' | 'ORDER_DUPLICATE' | 'ORDER_CANCELLED' | 'FLATTEN_ALL';
  market: string;
  actor: 'AI' | 'MANUAL';
  clientOrderId?: string;
  orderId?: string;
  symbol?: string;
  side?: string;
  orderType?: string;
  notionalRmb?: number;
  price?: number;
  gateVerdict?: 'GO' | 'NO_GO';
  lossAtStopRmb?: number;
  reason?: string;
}

const DATA_DIR = path.join(process.cwd(), 'data');
const AUDIT_FILE = path.join(DATA_DIR, 'trade-audit.jsonl');

export function appendTradeAuditLog(event: Omit<TradeAuditEvent, 'timestamp'>): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const line: TradeAuditEvent = {
      timestamp: new Date().toISOString(),
      ...event,
    };
    fs.appendFileSync(AUDIT_FILE, `${JSON.stringify(line)}\n`, 'utf8');
  } catch {
    // Non-blocking audit log per quants.md `trade-audit-log` principle
  }
}

export function readRecentTradeAuditLogs(limit = 80): TradeAuditEvent[] {
  try {
    if (!fs.existsSync(AUDIT_FILE)) return [];
    const raw = fs.readFileSync(AUDIT_FILE, 'utf8');
    const lines = raw.trim().split(/\r?\n/).filter(Boolean);
    const slice = lines.slice(-Math.max(1, Math.min(300, limit)));
    const parsed: TradeAuditEvent[] = [];
    for (let i = slice.length - 1; i >= 0; i--) {
      try {
        const obj = JSON.parse(slice[i]) as TradeAuditEvent;
        if (obj && typeof obj.timestamp === 'string') {
          parsed.push(obj);
        }
      } catch {
        // skip corrupted line
      }
    }
    return parsed;
  } catch {
    return [];
  }
}

interface IdempotencyEntry {
  storedAtMs: number;
  payload: unknown;
}

const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

const globalIdempotency = globalThis as unknown as {
  __aShareRadarIdempotencyMap?: Map<string, IdempotencyEntry>;
};

function getIdempotencyMap(): Map<string, IdempotencyEntry> {
  if (!globalIdempotency.__aShareRadarIdempotencyMap) {
    globalIdempotency.__aShareRadarIdempotencyMap = new Map();
  }
  return globalIdempotency.__aShareRadarIdempotencyMap;
}

export function getIdempotentOrderReceipt<T = unknown>(
  scope: string,
  clientOrderId: string | undefined | null
): T | null {
  if (!clientOrderId || typeof clientOrderId !== 'string') return null;
  const trimmed = clientOrderId.trim();
  if (!trimmed) return null;
  const map = getIdempotencyMap();
  const key = `${scope}:${trimmed}`;
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.storedAtMs > IDEMPOTENCY_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.payload as T;
}

export function rememberIdempotentOrderReceipt(
  scope: string,
  clientOrderId: string | undefined | null,
  payload: unknown
): void {
  if (!clientOrderId || typeof clientOrderId !== 'string') return;
  const trimmed = clientOrderId.trim();
  if (!trimmed) return;
  const map = getIdempotencyMap();
  const now = Date.now();
  // Prune expired entries opportunistically
  if (map.size > 200) {
    for (const [k, v] of map.entries()) {
      if (now - v.storedAtMs > IDEMPOTENCY_TTL_MS) map.delete(k);
    }
  }
  map.set(`${scope}:${trimmed}`, { storedAtMs: now, payload });
}
