"""C2 认证与组织管理：登录、账号启用停用、角色分配、研究所与人员档案。"""
from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from .. import auth, db
from ..errors import ApiError
from ..util import now

router = APIRouter(tags=["认证与组织"])


class LoginIn(BaseModel):
    username: str
    password: str


@router.post("/auth/login")
def login(body: LoginIn):
    return auth.login(body.username, body.password)


@router.get("/institutes")
def list_institutes(request: Request):
    auth.require_person(actor_id(request))
    return db.query("SELECT * FROM institute")


class InstIn(BaseModel):
    name: str
    intro: str = ""


@router.post("/institutes")
def create_institute(body: InstIn, request: Request):
    aid = actor_id(request)
    # 建研究所要求已是某所管理员（演示中由首位管理员完成，或放宽给已登录者）
    if auth.query_one("SELECT 1 FROM role_grant WHERE role='admin' LIMIT 1") is None:
        db.execute("INSERT INTO institute(name,intro,created_at) VALUES(?,?,?)",
                   (body.name, body.intro, now()))
    else:
        inst = db.query_one("SELECT institute_id FROM person WHERE id=?", (aid,))
        if not auth.is_admin_of(aid, inst["institute_id"]):
            raise ApiError("ERR_FORBIDDEN", "仅管理员可新建研究所", 403)
        db.execute("INSERT INTO institute(name,intro,created_at) VALUES(?,?,?)",
                   (body.name, body.intro, now()))
    return {"ok": True}


class PersonIn(BaseModel):
    institute_id: int
    name: str
    employee_no: str
    contact: str = ""
    category: str = "internal"
    title_or_grade: str = ""
    is_external: int = 0


@router.get("/institutes/{iid}/persons")
def list_persons(iid: int, request: Request):
    auth.require_person(actor_id(request))
    return db.query("SELECT * FROM person WHERE institute_id=?", (iid,))


@router.post("/persons")
def create_person(body: PersonIn, request: Request):
    aid = actor_id(request)
    auth.require_admin(aid, body.institute_id)
    try:
        pid = db.execute(
            "INSERT INTO person(institute_id,name,employee_no,contact,category,title_or_grade,"
            "join_at,is_external) VALUES(?,?,?,?,?,?,?,?)",
            (body.institute_id, body.name, body.employee_no, body.contact, body.category,
             body.title_or_grade, now(), body.is_external))
    except Exception:
        raise ApiError("ERR_DUPLICATE", "工号重复", 409)
    auth.write_log(aid, "person", pid, "create", f"新增人员 {body.name}")
    return {"person_id": pid}


class AccountIn(BaseModel):
    person_id: int
    username: str
    password: str = "123456"


@router.post("/accounts")
def create_account(body: AccountIn, request: Request):
    aid = actor_id(request)
    p = auth.require_person(aid)
    inst = db.query_one("SELECT institute_id FROM person WHERE id=?", (body.person_id,))
    auth.require_admin(aid, inst["institute_id"])
    try:
        acc = db.execute("INSERT INTO account(person_id,username,password_hash,enabled) VALUES(?,?,?,1)",
                         (body.person_id, body.username, auth.hash_password(body.password)))
    except Exception:
        raise ApiError("ERR_DUPLICATE", "账号名重复或人员已有账号", 409)
    auth.write_log(aid, "account", acc, "create", f"开账号 {body.username}")
    return {"account_id": acc}


@router.post("/accounts/{account_id}/enabled")
def set_enabled(account_id: int, enabled: bool, request: Request):
    aid = actor_id(request)
    p = auth.require_person(aid)
    target = db.query_one("SELECT institute_id FROM person WHERE id=(SELECT person_id FROM account WHERE id=?)",
                          (account_id,))
    auth.require_admin(aid, target["institute_id"])
    db.execute("UPDATE account SET enabled=? WHERE id=?", (1 if enabled else 0, account_id))
    auth.write_log(aid, "account", account_id, "enable" if enabled else "disable", "")
    return {"ok": True}


class GrantIn(BaseModel):
    account_id: int
    role: str
    scope_id: int = 0


@router.post("/roles/grant")
def grant_role(body: GrantIn, request: Request):
    aid = actor_id(request)
    p = auth.require_person(aid)
    target = db.query_one("SELECT institute_id FROM person WHERE id=(SELECT person_id FROM account WHERE id=?)",
                          (body.account_id,))
    auth.require_admin(aid, target["institute_id"])
    try:
        db.execute("INSERT INTO role_grant(account_id,role,scope_id,granted_at) VALUES(?,?,?,?)",
                   (body.account_id, body.role, body.scope_id, now()))
    except Exception:
        raise ApiError("ERR_DUPLICATE", "角色已授予", 409)
    auth.write_log(aid, "role_grant", body.account_id, "grant",
                   f"{body.role} scope={body.scope_id}")
    return {"ok": True}


@router.post("/roles/revoke")
def revoke_role(body: GrantIn, request: Request):
    aid = actor_id(request)
    p = auth.require_person(aid)
    target = db.query_one("SELECT institute_id FROM person WHERE id=(SELECT person_id FROM account WHERE id=?)",
                          (body.account_id,))
    auth.require_admin(aid, target["institute_id"])
    db.execute("UPDATE role_grant SET revoked_at=? WHERE account_id=? AND role=? AND scope_id=? "
               "AND revoked_at IS NULL", (now(), body.account_id, body.role, body.scope_id))
    auth.write_log(aid, "role_grant", body.account_id, "revoke", body.role)
    return {"ok": True}


def actor_id(request: Request) -> int | None:
    return getattr(request.state, "person_id", None)
