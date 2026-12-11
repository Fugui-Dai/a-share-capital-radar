"""
A 股委托合规校验（纯函数，**绝不下单**）。

用途：在把任何订单意图送入模拟撮合之前，先按板块涨跌幅限制、100 股整手与 T+1
可卖数量做一次与交易所规则一致的合法性检查。本模块不 import `xtquant`、不建立
任何网络连接，也不存在下单路径 —— 项目铁律要求模拟盘与真实券商资金接口彻底隔离。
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
    """板块涨跌幅限制：ST 5%，创业板/科创板 20%，北交所 30%，主板 10%。"""
    if is_st:
        return 5.0
    code = ts_code.split(".")[0]
    if code.startswith(("300", "301", "688", "689")):
        return 20.0
    if code.startswith(("8", "4", "92")):
        return 30.0
    return 10.0


def validate_ashare_order(intent: AShareOrderIntent) -> tuple[bool, str]:
    """返回 (是否合法, 原因)。封板不可成交、T+1 锁定均视为不合法。"""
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
