import { connection, NextResponse } from 'next/server';
import {
  fetchMarketUnlockAlerts,
  type MarketUnlocksPayload,
} from '@/lib/market-unlocks';

export type { MarketUnlocksPayload };

/**
 * GET /api/market/unlocks
 * Fetches real A-share restricted-share lock-up expiry schedule (-14d expired & sellable to +21d upcoming)
 * from public Eastmoney DataCenter RPT_LIFT_STAGE.
 */
export async function GET() {
  await connection();
  const payload = await fetchMarketUnlockAlerts(false);
  return NextResponse.json(payload);
}
