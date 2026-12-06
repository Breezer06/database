"""统一错误码。前缀 ERR_，与公共基线命名约定一致。"""
from __future__ import annotations

from fastapi import Request
from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, code: str, message: str, status: int = 400, detail=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.detail = detail


ERRORS = {
    "ERR_AUTH_REQUIRED": ("请先登录", 401),
    "ERR_BAD_CREDENTIALS": ("账号或密码错误", 401),
    "ERR_ACCOUNT_DISABLED": ("账号已停用", 403),
    "ERR_FORBIDDEN": ("无权执行该操作", 403),
    "ERR_NOT_FOUND": ("对象不存在", 404),
    "ERR_VALIDATION": ("参数不合法", 422),
    "ERR_ILLEGAL_TRANSITION": ("状态不允许该操作", 409),
    "ERR_NOT_ALL_CONFIRMED": ("本批次尚未全员确认", 409),
    "ERR_EMPTY_AUTHORS": ("作者名单为空，不能发起确认", 409),
    "ERR_MISSING_MATERIAL": ("缺少必要材料版本，不能发起确认", 409),
    "ERR_DUPLICATE_CONFIRM": ("重复确认不产生新记录", 409),
    "ERR_ALREADY_CONFIRMED": ("已确认，无需重复确认", 409),
    "ERR_NO_PENDING_CONFIRM": ("当前无待撤回的本人确认", 409),
    "ERR_NOT_BATCH_AUTHOR": ("不是本批次作者，无权确认", 403),
    "ERR_CROSS_BATCH": ("外部作者只能确认本人所属批次", 403),
    "ERR_DUPLICATE": ("对象已存在", 409),
    "ERR_NO_PERMISSION": ("材料未公开且未获授权", 403),
    "ERR_VERSION_SCOPE": ("授权不覆盖该材料版本", 403),
    "ERR_CONCURRENT_LOST": ("并发冲突：本次操作因状态已变化被拒绝", 409),
}


async def api_error_handler(request: Request, exc: ApiError):
    return JSONResponse(
        status_code=exc.status,
        content={"error": exc.code, "message": exc.message, "detail": exc.detail},
    )
