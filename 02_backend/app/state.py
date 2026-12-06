"""九状态机 + 前置校验集中定义（C6 / C5 / C7）。

任务书第四节九个状态：
  draft 草稿 / pending_confirm 待共同作者确认 / all_confirmed 确认完成待提交
  pending_review 待管理员审核 / reviewing 审核中 / objection 存在异议
  returned 退回修改 / withdrawn 已撤回 / archived 已归档

所有状态流转必须走 transition()，统一拦截非法流转；页面按钮仅作提示不作防线。
"""
from __future__ import annotations

from .errors import ApiError

STATES = {
    "draft": "草稿",
    "pending_confirm": "待共同作者确认",
    "all_confirmed": "确认完成待提交",
    "pending_review": "待管理员审核",
    "reviewing": "审核中",
    "objection": "存在异议",
    "returned": "退回修改",
    "withdrawn": "已撤回",
    "archived": "已归档",
}

# 允许操作矩阵：(当前状态, 动作) -> 目标状态。未列出的组合一律拒绝。
# 动作命名与接口一致，便于 router 直接调用 transition。
ALLOWED: dict[tuple[str, str], str] = {
    ("draft", "start_confirm"): "pending_confirm",          # 发起确认（冻结快照）
    ("pending_confirm", "confirm"): "pending_confirm",      # 可能升为 all_confirmed，由调用方判定
    ("pending_confirm", "withdraw_confirm"): "pending_confirm",
    ("pending_confirm", "object"): "objection",             # 提出异议，本轮结束
    ("all_confirmed", "confirm"): "all_confirmed",
    ("all_confirmed", "withdraw_confirm"): "pending_confirm",  # 撤回使全员确认失效
    ("all_confirmed", "object"): "objection",
    ("all_confirmed", "submit"): "pending_review",          # 提交审核（需全员确认）
    ("pending_review", "accept_review"): "reviewing",       # 管理员受理
    ("pending_review", "withdraw"): "withdrawn",            # 负责人整体撤回（未受理前）
    ("reviewing", "pass"): "archived",                      # 审核通过并归档
    ("reviewing", "return"): "returned",                    # 退回修改
}

# 负责人可整体撤回的状态（任务书四-5）
OWNER_WITHDRAWABLE = {"pending_confirm", "all_confirmed", "pending_review"}
TERMINAL_STATES = {"objection", "returned", "withdrawn", "archived"}


def can_transition(current: str, action: str) -> bool:
    return (current, action) in ALLOWED


def target_state(current: str, action: str) -> str:
    if (current, action) not in ALLOWED:
        raise ApiError(
            "ERR_ILLEGAL_TRANSITION",
            f"当前状态[{STATES.get(current, current)}]不允许执行[{action}]操作",
            409,
        )
    return ALLOWED[(current, action)]
