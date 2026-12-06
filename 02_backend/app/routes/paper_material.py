"""C3 论文与作者 + C4 材料与版本（SHA-256、历史版本不可覆盖）。"""
from __future__ import annotations

from fastapi import APIRouter, Request, UploadFile, File, Form
from pydantic import BaseModel

from .. import auth, db
from ..errors import ApiError
from ..util import now, sha256_bytes, save_file

router = APIRouter(tags=["论文与材料"])


def aid(request: Request):
    return getattr(request.state, "person_id", None)


class PaperIn(BaseModel):
    institute_id: int
    title: str
    abstract: str = ""
    keywords: str = ""
    research_field: str = ""
    venue: str = ""
    submission_status: str = "draft"
    doi: str = ""
    visibility: str = "institute"


@router.post("/papers")
def create_paper(body: PaperIn, request: Request):
    who = aid(request)
    auth.require_person(who)
    t = now()
    pid = db.execute(
        "INSERT INTO paper(institute_id,owner_person_id,title,abstract,keywords,research_field,"
        "venue,submission_status,doi,visibility,created_at,updated_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (body.institute_id, who, body.title, body.abstract, body.keywords, body.research_field,
         body.venue, body.submission_status, body.doi, body.visibility, t, t))
    db.execute("INSERT INTO role_grant(account_id,role,scope_id,granted_at) "
               "SELECT id,'owner',?,? FROM account WHERE person_id=?", (pid, t, who))
    auth.write_log(who, "paper", pid, "create", body.title)
    return {"paper_id": pid}


@router.get("/papers")
def list_papers(request: Request, owner: int | None = None, author: int | None = None,
                status: str | None = None):
    auth.require_person(aid(request))
    sql = "SELECT DISTINCT p.* FROM paper p WHERE 1=1"
    params: list = []
    if owner is not None:
        sql += " AND p.owner_person_id=?"; params.append(owner)
    if author is not None:
        sql += " AND EXISTS(SELECT 1 FROM paper_author pa WHERE pa.paper_id=p.id AND pa.person_id=?)"
        params.append(author)
    if status is not None:
        sql += " AND EXISTS(SELECT 1 FROM batch b WHERE b.paper_id=p.id AND b.status=? "
        sql += "AND b.id=(SELECT MAX(id) FROM batch WHERE paper_id=p.id))"
        params.append(status)
    return db.query(sql, tuple(params))


@router.get("/papers/{pid}")
def get_paper(pid: int, request: Request):
    auth.require_person(aid(request))
    p = db.query_one("SELECT * FROM paper WHERE id=?", (pid,))
    if not p:
        raise ApiError("ERR_NOT_FOUND", "论文不存在", 404)
    p["authors"] = db.query(
        "SELECT pa.*, pe.name, pe.is_external FROM paper_author pa JOIN person pe ON pe.id=pa.person_id "
        "WHERE pa.paper_id=? ORDER BY pa.author_order", (pid,))
    return p


class AuthorIn(BaseModel):
    person_id: int
    author_order: int
    is_corresponding: int = 0
    affiliation: str = ""


@router.post("/papers/{pid}/authors")
def add_author(pid: int, body: AuthorIn, request: Request):
    who = aid(request)
    paper = db.query_one("SELECT * FROM paper WHERE id=?", (pid,))
    if not paper:
        raise ApiError("ERR_NOT_FOUND", "论文不存在", 404)
    auth.require_maintainer(who, pid)
    # 只有草稿阶段可改作者名单；已发起确认须通过新批次
    b = db.query_one("SELECT status FROM batch WHERE paper_id=? ORDER BY id DESC LIMIT 1", (pid,))
    if b and not auth.can_change_current(b["status"]):
        raise ApiError("ERR_ILLEGAL_TRANSITION", "已有进行中或已结束批次，变更作者须先结束本轮并新建批次", 409)
    try:
        db.execute("INSERT INTO paper_author(paper_id,person_id,author_order,is_corresponding,affiliation)"
                   " VALUES(?,?,?,?,?)",
                   (pid, body.person_id, body.author_order, body.is_corresponding, body.affiliation))
    except Exception:
        raise ApiError("ERR_DUPLICATE", "作者重复或作者顺序重复", 409)
    auth.write_log(who, "paper_author", pid, "add", f"person={body.person_id} order={body.author_order}")
    return {"ok": True}


@router.delete("/papers/{pid}/authors/{person_id}")
def remove_author(pid: int, person_id: int, request: Request):
    who = aid(request)
    auth.require_maintainer(who, pid)
    db.execute("DELETE FROM paper_author WHERE paper_id=? AND person_id=?", (pid, person_id))
    auth.write_log(who, "paper_author", pid, "remove", f"person={person_id}")
    return {"ok": True}


class MaterialIn(BaseModel):
    paper_id: int
    name: str
    material_type: str


@router.post("/materials")
def create_material(body: MaterialIn, request: Request):
    who = aid(request)
    auth.require_maintainer(who, body.paper_id)
    try:
        mid = db.execute("INSERT INTO material(paper_id,name,material_type,created_at) VALUES(?,?,?,?)",
                         (body.paper_id, body.name, body.material_type, now()))
    except Exception:
        raise ApiError("ERR_DUPLICATE", "材料已存在", 409)
    return {"material_id": mid}


@router.get("/papers/{pid}/materials")
def list_materials(pid: int, request: Request):
    auth.require_person(aid(request))
    return db.query(
        "SELECT m.*, (SELECT COUNT(*) FROM material_version mv WHERE mv.material_id=m.id) AS version_count "
        "FROM material m WHERE m.paper_id=?", (pid,))


@router.post("/materials/{mid}/versions")
async def upload_version(mid: int, request: Request, file: UploadFile = File(...),
                         change_note: str = Form("")):
    """上传即计算 SHA-256 并入库；新版本单独成行，历史版本不可覆盖。"""
    who = aid(request)
    m = db.query_one("SELECT * FROM material WHERE id=?", (mid,))
    if not m:
        raise ApiError("ERR_NOT_FOUND", "材料不存在", 404)
    auth.require_maintainer(who, m["paper_id"])
    data = await file.read()
    with db.transaction() as conn:
        last = conn.execute("SELECT MAX(version_no) AS v FROM material_version WHERE material_id=?", (mid,)).fetchone()
        vno = (last["v"] or 0) + 1
        key = save_file(mid, vno, file.filename or "file.bin", data)
        cur = conn.execute(
            "INSERT INTO material_version(material_id,version_no,filename,format,size_bytes,"
            "storage_key,sha256,uploader_id,uploaded_at,change_note) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (mid, vno, file.filename, (file.filename or "").rsplit(".", 1)[-1], len(data),
             key, sha256_bytes(data), who, now(), change_note))
        vid = cur.lastrowid
        auth.write_log(who, "material_version", vid, "upload",
                       f"{file.filename} v{vno} sha256={sha256_bytes(data)[:12]}")
    return {"version_id": vid, "version_no": vno, "sha256": sha256_bytes(data)}


@router.get("/materials/{mid}/versions")
def list_versions(mid: int, request: Request):
    auth.require_person(aid(request))
    return db.query("SELECT * FROM material_version WHERE material_id=? ORDER BY version_no", (mid,))


@router.get("/materials/{mid}/sha256")
def sha_of(mid: int, request: Request, version: int = 1):
    v = db.query_one("SELECT sha256 FROM material_version WHERE material_id=? AND version_no=?", (mid, version))
    if not v:
        raise ApiError("ERR_NOT_FOUND", "版本不存在", 404)
    return v
