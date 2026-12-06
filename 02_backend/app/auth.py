"""认证与权限校验（C2 / C6 / C9）。

角色五类：admin 研究所管理员 / owner 论文负责人 / maintainer 授权维护成员 /
coauthor 共同作者 / data_user 数据使用者。
关键原则（任务书三）：
  - 项目维护权限(owner/maintainer)与作者确认身份(coauthor)分别判断；
  - 负责人属于作者时仍须以本人身份确认；
  - 授权维护成员不得代确认、不得代审核；
  - 数据使用者获得授权不产生作者或维护身份。
后端校验，不依赖页面隐藏或按钮禁用。
"""
from __future__ import annotations

from .db import query_one, query
from .errors import ApiError


def hash_password(plain: str) -> str:
    import hashlib
    return hashlib.sha256(plain.encode()).hexdigest()


def login(username: str, password: str) -> dict:
    acc = query_one("SELECT * FROM account WHERE username = ?", (username,))
    if acc is None or acc["password_hash"] != hash_password(password):
        raise ApiError("ERR_BAD_CREDENTIALS", "账号或密码错误", 401)
    if not acc["enabled"]:
        raise ApiError("ERR_ACCOUNT_DISABLED", "账号已停用", 403)
    person = query_one("SELECT * FROM person WHERE id = ?", (acc["person_id"],))
    grants = query(
        "SELECT role, scope_id FROM role_grant "
        "WHERE account_id = ? AND revoked_at IS NULL", (acc["id"],)
    )
    return {
        "account_id": acc["id"],
        "person_id": acc["person_id"],
        "person_name": person["name"],
        "institute_id": person["institute_id"],
        "is_external": bool(person["is_external"]),
        "roles": [{"role": g["role"], "scope_id": g["scope_id"]} for g in grants],
    }


# 请求上下文里的人由 X-Person-Id 注入（Mock 阶段；切库时换成 JWT/session）。
def require_person(person_id: int | None) -> dict:
    if person_id is None:
        raise ApiError("ERR_AUTH_REQUIRED", "请先登录", 401)
    p = query_one(
        "SELECT p.*, a.id AS account_id, a.enabled FROM person p "
        "LEFT JOIN account a ON a.person_id = p.id WHERE p.id = ?",
        (person_id,),
    )
    if p is None:
        raise ApiError("ERR_AUTH_REQUIRED", "身份无效", 401)
    if p["account_id"] is not None and not p["enabled"]:
        raise ApiError("ERR_ACCOUNT_DISABLED", "账号已停用", 403)
    return p


def has_role(person_id: int, role: str, scope_id: int | None = None) -> bool:
    sql = ("SELECT 1 FROM role_grant g JOIN account a ON a.id=g.account_id "
           "WHERE a.person_id=? AND g.role=? AND g.revoked_at IS NULL")
    params: list = [person_id, role]
    if scope_id is not None:
        sql += " AND g.scope_id=?"
        params.append(scope_id)
    return query_one(sql + " LIMIT 1", tuple(params)) is not None


def is_admin_of(person_id: int, institute_id: int) -> bool:
    return has_role(person_id, "admin", institute_id)


def is_owner_of(person_id: int, paper_id: int) -> bool:
    p = query_one("SELECT owner_person_id FROM paper WHERE id=?", (paper_id,))
    return p is not None and p["owner_person_id"] == person_id


def is_maintainer_of(person_id: int, paper_id: int) -> bool:
    return has_role(person_id, "maintainer", paper_id) or is_owner_of(person_id, paper_id)


def is_batch_author(person_id: int, batch_id: int) -> bool:
    return query_one(
        "SELECT 1 FROM batch_author_snapshot WHERE batch_id=? AND person_id=? LIMIT 1",
        (batch_id, person_id),
    ) is not None


def require_admin(person_id: int, institute_id: int) -> None:
    if not is_admin_of(person_id, institute_id):
        raise ApiError("ERR_FORBIDDEN", "仅研究所管理员可执行该操作", 403)


def require_owner(person_id: int, paper_id: int) -> None:
    if not is_owner_of(person_id, paper_id):
        raise ApiError("ERR_FORBIDDEN", "仅论文负责人可执行该操作", 403)


def require_maintainer(person_id: int, paper_id: int) -> None:
    if not is_maintainer_of(person_id, paper_id):
        raise ApiError("ERR_FORBIDDEN", "仅负责人或授权维护成员可执行该操作", 403)


def require_batch_author(person_id: int, batch_id: int) -> None:
    if not is_batch_author(person_id, batch_id):
        raise ApiError("ERR_NOT_BATCH_AUTHOR", "不是本批次作者，无权执行确认", 403)


def can_change_current(status: str) -> bool:
    """当前名单/材料是否仍可修改：仅草稿阶段可直接改，其余须走新批次。
    本批次未结束时（进行中状态）也不允许直接改当前论文信息。"""
    from .state import STATES
    return status == "draft"


def write_log(person_id, object_type, object_id, action, summary="") -> None:
    from .db import execute
    from .util import now
    execute(
        "INSERT INTO operation_log(operator_id,object_type,object_id,action,summary,created_at)"
        " VALUES(?,?,?,?,?,?)",
        (person_id, object_type, str(object_id), action, summary, now()),
    )
