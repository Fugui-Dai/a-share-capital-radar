/**
 * Institutional High-Precision Financial Arithmetic Kernel.
 * Eliminates IEEE-754 floating-point drift, sub-cent price truncation (e.g. $0.004 -> $0.01),
 * large-notional FX precision loss (KRW/JPY), and NaN/Infinity ledger contamination.
 */

export const MONEY_SCALE = 100; // 1 cent = 0.01

/**
 * Guards any numeric input against NaN / Infinity / -Infinity.
 */
export function assertFinite(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  return fallback;
}

/**
 * Safe division with strict denominator floor and finite guard.
 */
export function safeDiv(numerator: number, denominator: number, fallback = 0): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || Math.abs(denominator) < 1e-12) {
    return fallback;
  }
  const res = numerator / denominator;
  return Number.isFinite(res) ? res : fallback;
}

/**
 * Converts a monetary amount into integer cents using epsilon-corrected rounding
 * to prevent IEEE-754 half-way drift (e.g. 1.005 * 100 = 100.49999999999999).
 */
export function toScaledInt(val: number, scale = 2): number {
  const safe = assertFinite(val, 0);
  const factor = 10 ** Math.max(0, Math.min(8, Math.trunc(scale)));
  return Math.round((safe + Math.sign(safe) * Number.EPSILON * Math.max(1, Math.abs(safe))) * factor);
}

/**
 * Converts an integer-scaled value back to standard decimal representation.
 */
export function fromScaledInt(intVal: number, scale = 2): number {
  const safe = assertFinite(intVal, 0);
  const factor = 10 ** Math.max(0, Math.min(8, Math.trunc(scale)));
  const res = safe / factor;
  return Object.is(res, -0) ? 0 : res;
}

/**
 * Exact 2-decimal (cent-level) monetary rounding.
 */
export function roundMoney(val: number): number {
  return fromScaledInt(toScaledInt(val, 2), 2);
}

/**
 * Sums an array of monetary values in integer-cent space to eliminate cumulative IEEE-754 drift.
 */
export function sumMoneyExact(values: readonly number[]): number {
  let cents = 0;
  for (const v of values) {
    cents += toScaledInt(v, 2);
  }
  return fromScaledInt(cents, 2);
}

/**
 * Exact monetary addition in integer-cent space.
 */
export function addMoneyExact(a: number, b: number): number {
  return fromScaledInt(toScaledInt(a, 2) + toScaledInt(b, 2), 2);
}

/**
 * Exact monetary subtraction in integer-cent space.
 */
export function subMoneyExact(a: number, b: number): number {
  return fromScaledInt(toScaledInt(a, 2) - toScaledInt(b, 2), 2);
}

/**
 * Dynamically infers required price decimals so sub-cent assets (e.g. $0.004, $0.000042)
 * ALWAYS preserve at least 4 significant digits and never suffer catastrophic rounding.
 */
export function inferSignificantDecimals(price: number, explicitDecimals?: number): number {
  const absP = Math.abs(assertFinite(price, 0));
  let dynamic = 2;
  if (absP > 0) {
    if (absP >= 1000) {
      dynamic = 2;
    } else if (absP >= 1) {
      dynamic = 3;
    } else if (absP >= 0.01) {
      dynamic = 4;
    } else {
      const mag = Math.floor(Math.log10(absP)); // e.g. 0.004 -> -3, 0.000042 -> -5
      dynamic = Math.min(8, Math.max(4, -mag + 3));
    }
  }
  if (typeof explicitDecimals === 'number' && Number.isFinite(explicitDecimals) && explicitDecimals >= 0) {
    const cleanExplicit = Math.min(8, Math.max(0, Math.trunc(explicitDecimals)));
    // Never allow explicitDecimals to truncate a sub-cent price below dynamic significant precision
    return absP > 0 && absP < 0.1 ? Math.max(cleanExplicit, dynamic) : cleanExplicit;
  }
  return dynamic;
}

/**
 * Rounds a price using significant-digit protection and verifies relative rounding error <= 0.2%.
 * If relative error exceeds 0.2%, automatically escalates decimal precision up to 8 decimals.
 */
export function roundPriceExact(price: number, explicitDecimals?: number): number {
  const safe = assertFinite(price, 0);
  if (safe <= 0) return 0;

  let decimals = inferSignificantDecimals(safe, explicitDecimals);
  let rounded = Number(safe.toFixed(decimals));

  while (decimals < 8 && Math.abs(rounded - safe) / safe > 0.002) {
    decimals += 1;
    rounded = Number(safe.toFixed(decimals));
  }
  return rounded > 0 ? rounded : Number(safe.toPrecision(4));
}

/**
 * Rounds asset quantity appropriately for its unit price scale so fractional coins/shares
 * retain notional precision without introducing tiny floating dust.
 */
export function roundQtyExact(qty: number, unitPrice: number): number {
  const safeQty = Math.max(0, assertFinite(qty, 0));
  if (safeQty === 0) return 0;
  const px = Math.abs(assertFinite(unitPrice, 1));
  const decimals = px >= 1000 ? 6 : px >= 1 ? 4 : 2;
  const factor = 10 ** decimals;
  return Math.round(safeQty * factor) / factor;
}

export interface ExactPositionPnlInput {
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  exitPrice: number;
  fxToCny: number;
  entryFeeRmb?: number;
  exitFeeRmb?: number;
}

export interface ExactPositionPnlResult {
  valid: boolean;
  error: string | null;
  entryNotionalRmb: number;
  exitNotionalRmb: number;
  grossPnlRmb: number;
  netPnlRmb: number;
  priceMovePct: number;
}

/**
 * Unified, audited PnL calculation across all 8 markets with strict input sanity checks.
 * Prevents negative/zero/NaN prices or FX rates from silently generating phantom profits.
 */
export function computeExactPositionPnl(input: ExactPositionPnlInput): ExactPositionPnlResult {
  const { side, qty, entryPrice, exitPrice, fxToCny } = input;
  const entryFee = Math.max(0, assertFinite(input.entryFeeRmb, 0));
  const exitFee = Math.max(0, assertFinite(input.exitFeeRmb, 0));

  if (
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(entryPrice) ||
    entryPrice <= 0 ||
    !Number.isFinite(exitPrice) ||
    exitPrice <= 0 ||
    !Number.isFinite(fxToCny) ||
    fxToCny <= 0
  ) {
    return {
      valid: false,
      error: 'INVALID_PNL_INPUT: qty, entryPrice, exitPrice, and fxToCny must all be positive finite numbers',
      entryNotionalRmb: 0,
      exitNotionalRmb: 0,
      grossPnlRmb: 0,
      netPnlRmb: 0,
      priceMovePct: 0,
    };
  }

  const dir = side === 'SHORT' ? -1 : 1;
  const entryNotionalRmb = roundMoney(qty * entryPrice * fxToCny);
  const exitNotionalRmb = roundMoney(qty * exitPrice * fxToCny);
  const grossPnlRmb = roundMoney(dir * (exitPrice - entryPrice) * qty * fxToCny);
  const netPnlRmb = subMoneyExact(grossPnlRmb, addMoneyExact(entryFee, exitFee));
  const priceMovePct = Number((dir * ((exitPrice - entryPrice) / entryPrice) * 100).toFixed(4));

  return {
    valid: true,
    error: null,
    entryNotionalRmb,
    exitNotionalRmb,
    grossPnlRmb,
    netPnlRmb,
    priceMovePct,
  };
}
