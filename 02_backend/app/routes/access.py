"""C8 访问控制：访问申请、管理员审批、按"材料+版本"粒度鉴权下载。

关键口径（任务书四-8 / 五 / 七异常⑦）：
  - 归档不自动公开；授权明确到材料版本；
  - 获授一个版本不覆盖其他版本，新版本不自动继承授权。
"""
from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from pathlib import Path

from .. import auth, db
from ..errors import ApiError
from ..util import now, STORAGE_DIR

router = APIRouter(tags=["共享与访问"])


def aid(request: Request):
    return getattr(request.state, "person_id", None)


def version_info(vid: int):
    return db.query_one(
        "SELECT mv.*, m.paper_id, m.material_type, m.name AS material_name, "
        "p.institute_id, p.visibility AS paper_visibility FROM material_version mv "
        "JOIN material m ON m.id=mv.material_id JOIN paper p ON p.id=m.paper_id WHERE mv.id=?", (vid,))


class RequestIn(BaseModel):
    material_version_id: int
    reason: str


@router.post("/access/requests")
def apply(body: RequestIn, request: Request):
    who = aid(request)
    auth.require_person(who)
    if not body.reason.strip():
        raise ApiError("ERR_VALIDATION", "申请必须填写理由", 422)
    if not version_info(body.material_version_id):
        raise ApiError("ERR_NOT_FOUND", "材料版本不存在", 404)
    rid = db.execute(
        "INSERT INTO access_request(applicant_id,material_version_id,reason,state,created_at)"
        " VALUES(?,?,?,'pending',?)", (who, body.material_version_id, body.reason, now()))
    auth.write_log(who, "access_request", rid, "apply", body.reason)
    return {"request_id": rid}


@router.get("/institutes/{iid}/access-requests")
def list_requests(iid: int, request: Request, state_filter: str | None = None):
    who = aid(request)
    auth.require_admin(who, iid)
    sql = "SELECT ar.*, pe.name AS applicant, mv.filename, m.name AS material_name " \
          "FROM access_request ar JOIN person pe ON pe.id=ar.applicant_id " \
          "JOIN material_version mv ON mv.id=ar.material_version_id " \
          "JOIN material m ON m.id=mv.material_id WHERE p.institute_id=?"
    # 上方缺 paper join，改用子查询
    sql = ("SELECT ar.*, pe.name AS applicant, mv.filename, m.name AS material_name "
           "FROM access_request ar JOIN person pe ON pe.id=ar.applicant_id "
           "JOIN material_version mv ON mv.id=ar.material_version_id "
           "JOIN material m ON m.id=mv.material_id "
           "WHERE m.paper_id IN (SELECT id FROM paper WHERE institute_id=?)")
    params: list = [iid]
    if state_filter:
        sql += " AND ar.state=?"; params.append(state_filter)
    return db.query(sql + " ORDER BY ar.id DESC", tuple(params))


class DecideIn(BaseModel):
    decision: str  # approve / reject
    note: str = ""


@router.post("/access/requests/{rid}/decide")
def decide(rid: int, body: DecideIn, request: Request):
    who = aid(request)
    if body.decision not in ("approve", "reject"):
        raise ApiError("ERR_VALIDATION", "决定只能是 approve 或 reject", 422)
    with db.transaction() as conn:
        req = conn.execute("SELECT * FROM access_request WHERE id=?", (rid,)).fetchone()
        if not req:
            raise ApiError("ERR_NOT_FOUND", "申请不存在", 404)
        v = conn.execute("SELECT p.institute_id FROM material_version mv "
                         "JOIN material m ON m.id=mv.material_id JOIN paper p ON p.id=m.paper_id "
                         "WHERE mv.id=?", (req["material_version_id"],)).fetchone()
        auth.require_admin(who, v["institute_id"])
        if req["state"] != "pending":
            raise ApiError("ERR_ILLEGAL_TRANSITION", "申请已处理", 409)
        conn.execute("UPDATE access_request SET state=?,reviewer_id=?,reviewed_at=?,decision_note=? WHERE id=?",
                     ("approved" if body.decision == "approve" else "rejected", who, now(), body.note, rid))
        if body.decision == "approve":
            conn.execute("INSERT INTO access_grant(request_id,grantee_id,material_version_id,granted_by,granted_at)"
                         " VALUES(?,?,?,?,?)",
                         (rid, req["applicant_id"], req["material_version_id"], who, now()))
        auth.write_log(who, "access_request", rid, body.decision, body.note)
        return {"state": "approved" if body.decision == "approve" else "rejected"}


def can_download(who: int, v: dict) -> bool:
    """下载鉴权：按材料+版本粒度。版本级 visibility=specified 时只能靠显式授权。"""
    # 显式授权（仅该版本）——任何情况都生效
    if db.query_one("SELECT 1 FROM access_grant WHERE grantee_id=? AND material_version_id=? LIMIT 1",
                    (who, v["id"])):
        return True
    vis = v["visibility"]  # inherit / public / institute / specified
    if vis == "specified":
        return False  # 指定人员范围：未获授权一律拒绝，本所/作者规则不自动放行
    if vis == "public":
        return True
    effective = v["paper_visibility"] if vis == "inherit" else vis
    if effective == "public":
        return True
    # 论文作者（含外部）可访问本论文材料
    if db.query_one("SELECT 1 FROM paper_author WHERE paper_id=? AND person_id=? LIMIT 1",
                    (v["paper_id"], who)):
        return True
    if effective == "institute":
        p = db.query_one("SELECT institute_id FROM person WHERE id=?", (who,))
        if p and p["institute_id"] == v["institute_id"]:
            return True
    return False


@router.get("/materials/versions/{vid}/download")
def download(vid: int, request: Request):
    """下载接口检查实际权限。受限版本必须逐版本授权，不因材料更新自动扩大。"""
    who = aid(request)
    auth.require_person(who)
    v = version_info(vid)
    if not v:
        raise ApiError("ERR_NOT_FOUND", "版本不存在", 404)
    if not can_download(who, v):
        raise ApiError("ERR_NO_PERMISSION", "材料未公开且未获该版本授权", 403)
    path = STORAGE_DIR / v["storage_key"]
    if not path.exists():
        raise ApiError("ERR_NOT_FOUND", "文件不存在", 404)
    return FileResponse(str(path), filename=v["filename"])


@router.get("/materials/versions/{vid}/permission")
def check_permission(vid: int, request: Request):
    """供验收脚本核对：返回该人对此版本是否有下载权及依据。"""
    who = aid(request)
    auth.require_person(who)
    v = version_info(vid)
    if not v:
        raise ApiError("ERR_NOT_FOUND", "版本不存在", 404)
    granted = db.query_one("SELECT 1 FROM access_grant WHERE grantee_id=? AND material_version_id=? LIMIT 1",
                           (who, vid)) is not None
    return {"version_id": vid, "allowed": can_download(who, v), "explicit_grant": granted,
            "visibility": v["visibility"], "paper_visibility": v["paper_visibility"],
            "material_type": v["material_type"]}


@router.get("/persons/{who}/grants")
def my_grants(who: int, request: Request):
    caller = aid(request)
    auth.require_person(caller)
    if caller != who:
        # 管理员可查他人的授权
        p = db.query_one("SELECT institute_id FROM person WHERE id=?", (caller,))
        if not auth.is_admin_of(caller, p["institute_id"]):
            raise ApiError("ERR_FORBIDDEN", "无权查看他人授权", 403)
    return db.query("SELECT g.*, mv.filename FROM access_grant g JOIN material_version mv "
                    "ON mv.id=g.material_version_id WHERE g.grantee_id=?", (who,))
