"""
MiniQMT (XtQuant) Compliant A-Share Adapter Skeleton for NautilusTrader.
Enforces 100-share lots, T+1 sell lock, and board-specific price-limit checks
before forwarding any order to a broker's local MiniQMT terminal.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class AShareOrderIntent:
    ts_code: str
    side: str  # "BUY" | "SELL"
    shares: int
    limit_price: float
    change_pct: float
    sellable_shares: int = 0
    is_st: bool = False


def get_board_limit_pct(ts_code: str, is_st: bool = False) -> float:
    if is_st:
        return 5.0
    code = ts_code.split(".")[0]
    if code.startswith(("300", "301", "688", "689")):
        return 20.0
    if code.startswith(("8", "4", "92")):
        return 30.0
    return 10.0


def validate_ashare_order(intent: AShareOrderIntent) -> tuple[bool, str]:
    if intent.limit_price <= 0:
        return False, "Invalid limit price"
    if intent.shares < 100 or intent.shares % 100 != 0:
        return False, "A-share orders must be multiples of 100 shares"

    limit_pct = get_board_limit_pct(intent.ts_code, intent.is_st)
    if intent.side == "BUY" and intent.change_pct >= limit_pct - 0.15:
        return False, f"Blocked: locked at +{limit_pct}% limit-up"
    if intent.side == "SELL":
        if intent.change_pct <= -(limit_pct - 0.15):
            return False, f"Blocked: locked at -{limit_pct}% limit-down"
        if intent.shares > intent.sellable_shares:
            return False, f"T+1 lock: only {intent.sellable_shares} shares sellable today"

    return True, "OK"
