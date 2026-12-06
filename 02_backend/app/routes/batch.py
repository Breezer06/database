"""C5 批次生命周期 + C6 状态机与前置校验 + C9 操作日志。

核心在事务里完成：提交审核的条件校验、状态更新、日志写入原子化；
并发（提交 vs 撤回）靠 BEGIN IMMEDIATE 写锁实现先到先得。
"""
from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from .. import auth, db, state
from ..errors import ApiError
from ..util import now

router = APIRouter(tags=["批次与审核"])


def aid(request: Request):
    return getattr(request.state, "person_id", None)


def load_batch(conn, bid: int):
    b = conn.execute("SELECT * FROM batch WHERE id=?", (bid,)).fetchone()
    if not b:
        raise ApiError("ERR_NOT_FOUND", "批次不存在", 404)
    return dict(b)


def confirm_progress(conn, bid: int):
    rows = conn.execute(
        "SELECT state, COUNT(*) AS n FROM confirmation WHERE batch_id=? GROUP BY state", (bid,)
    ).fetchall()
    counts = {r["state"]: r["n"] for r in rows}
    total = conn.execute("SELECT COUNT(*) AS n FROM batch_author_snapshot WHERE batch_id=?", (bid,)).fetchone()["n"]
    confirmed = counts.get("confirmed", 0)
    objection = counts.get("objection", 0)
    return {"confirmed": confirmed, "total": total, "objection": objection,
            "all_confirmed": total > 0 and confirmed == total}


@router.get("/papers/{pid}/batches")
def list_batches(pid: int, request: Request):
    auth.require_person(aid(request))
    rows = db.query("SELECT * FROM batch WHERE paper_id=? ORDER BY batch_no", (pid,))
    for r in rows:
        r["status_label"] = state.STATES.get(r["status"], r["status"])
    return rows


@router.get("/batches/{bid}")
def get_batch(bid: int, request: Request):
    auth.require_person(aid(request))
    b = db.query_one("SELECT * FROM batch WHERE id=?", (bid,))
    if not b:
        raise ApiError("ERR_NOT_FOUND", "批次不存在", 404)
    b["status_label"] = state.STATES.get(b["status"])
    b["progress"] = confirm_progress(db.connect(), bid)
    b["paper_snapshot"] = db.query_one("SELECT * FROM batch_paper_snapshot WHERE batch_id=?", (bid,))
    b["author_snapshot"] = db.query(
        "SELECT ba.*, p.name FROM batch_author_snapshot ba JOIN person p ON p.id=ba.person_id "
        "WHERE ba.batch_id=? ORDER BY ba.author_order", (bid,))
    b["material_snapshot"] = db.query(
        "SELECT bs.material_type, mv.filename, mv.version_no, mv.sha256 FROM batch_material_snapshot bs "
        "JOIN material_version mv ON mv.id=bs.material_version_id WHERE bs.batch_id=?", (bid,))
    b["confirmations"] = db.query(
        "SELECT c.*, p.name FROM confirmation c JOIN person p ON p.id=c.person_id WHERE c.batch_id=?", (bid,))
    b["reviews"] = db.query("SELECT r.*, p.name AS reviewer_name FROM review r "
                            "JOIN person p ON p.id=r.reviewer_id WHERE r.batch_id=?", (bid,))
    return b


@router.post("/papers/{pid}/batches/start")
def start_confirm(pid: int, request: Request):
    """发起确认：冻结论文信息、作者名单顺序、公开范围、材料与实验版本快照。"""
    who = aid(request)
    paper = db.query_one("SELECT * FROM paper WHERE id=?", (pid,))
    if not paper:
        raise ApiError("ERR_NOT_FOUND", "论文不存在", 404)
    auth.require_owner(who, pid)

    with db.transaction() as conn:
        # 同一论文同一时间只允许一个未结束批次
        open_b = conn.execute(
            "SELECT 1 FROM batch WHERE paper_id=? AND status NOT IN ('objection','returned',"
            "'withdrawn','archived') LIMIT 1", (pid,)).fetchone()
        if open_b:
            raise ApiError("ERR_ILLEGAL_TRANSITION", "本论文已有未结束批次，不能重复发起", 409)

        authors = conn.execute(
            "SELECT pa.*, pe.is_external FROM paper_author pa JOIN person pe ON pe.id=pa.person_id "
            "WHERE pa.paper_id=? ORDER BY pa.author_order", (pid,)).fetchall()
        if not authors:
            raise ApiError("ERR_EMPTY_AUTHORS", "作者名单为空，不能发起确认", 409)

        # 必要材料：论文版本 + 代码 + 数据 + 配置 + 日志 + 结果
        needed = {"paper", "code", "data", "config", "log", "result"}

        # 先取实验运行：冻结的必须是"运行实际使用"的代码/数据版本，
        # 不能盲目取最新版本（A 的演示数据里 data 有 V1/V2，运行用的是 V1）。
        run = conn.execute(
            "SELECT er.* FROM experiment_run er JOIN experiment_task et ON et.id=er.task_id "
            "WHERE et.paper_id=? AND er.code_version_id IS NOT NULL AND er.data_version_id IS NOT NULL "
            "ORDER BY er.id DESC LIMIT 1", (pid,)).fetchone()
        if not run:
            raise ApiError("ERR_MISSING_MATERIAL", "缺少关联代码与数据版本的实验运行", 409)

        # 每种类型取"主材料"(最早建立的那个)的最新版本；code/data 用运行实际版本覆盖。
        versions = conn.execute(
            "SELECT mv.id, m.material_type FROM material_version mv JOIN material m ON m.id=mv.material_id "
            "WHERE m.paper_id=? AND m.id=(SELECT MIN(id) FROM material WHERE paper_id=? "
            "AND material_type=m.material_type) AND mv.version_no="
            "(SELECT MAX(version_no) FROM material_version WHERE material_id=m.id)",
            (pid, pid)).fetchall()
        got = {v["material_type"]: v["id"] for v in versions}
        got["code"] = run["code_version_id"]
        got["data"] = run["data_version_id"]
        if run["log_version_id"]:
            got["log"] = run["log_version_id"]
        missing = needed - set(got)
        if missing:
            raise ApiError("ERR_MISSING_MATERIAL", f"缺少必要材料：{','.join(sorted(missing))}", 409)

        bno = conn.execute("SELECT COALESCE(MAX(batch_no),0)+1 AS n FROM batch WHERE paper_id=?", (pid,)).fetchone()["n"]
        t = now()
        cur = conn.execute(
            "INSERT INTO batch(paper_id,batch_no,initiator_id,status,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?)", (pid, bno, who, "pending_confirm", t, t))
        bid = cur.lastrowid

        conn.execute(
            "INSERT INTO batch_paper_snapshot(batch_id,title,abstract,visibility,paper_version_id,frozen_at)"
            " VALUES(?,?,?,?,?,?)", (bid, paper["title"], paper["abstract"], paper["visibility"], got["paper"], t))
        for a in authors:
            conn.execute(
                "INSERT INTO batch_author_snapshot(batch_id,person_id,author_order,is_corresponding,"
                "is_external,affiliation) VALUES(?,?,?,?,?,?)",
                (bid, a["person_id"], a["author_order"], a["is_corresponding"],
                 a["is_external"], a["affiliation"]))
        for mtype in needed:
            conn.execute("INSERT INTO batch_material_snapshot(batch_id,material_type,material_version_id)"
                         " VALUES(?,?,?)", (bid, mtype, got[mtype]))
        conn.execute(
            "INSERT INTO batch_experiment_snapshot(batch_id,experiment_run_id,code_version_id,"
            "data_version_id,params,env,log_version_id) VALUES(?,?,?,?,?,?,?)",
            (bid, run["id"], run["code_version_id"], run["data_version_id"], run["params"],
             run["env"], run["log_version_id"]))
        # 每位作者初始化一条 pending 确认（含负责人，不默认已确认）
        bas = conn.execute("SELECT id, person_id FROM batch_author_snapshot WHERE batch_id=?", (bid,)).fetchall()
        for s in bas:
            conn.execute("INSERT INTO confirmation(batch_id,batch_author_id,person_id,state,updated_at)"
                         " VALUES(?,?,?,'pending',?)", (bid, s["id"], s["person_id"], t))
        auth.write_log(who, "batch", bid, "start", f"第{bno}批，冻结{len(authors)}位作者")
    return {"batch_id": bid, "batch_no": bno, "status": "pending_confirm"}


class ConfirmIn(BaseModel):
    action: str  # confirm / withdraw_confirm / object
    opinion: str = ""


def do_confirmation(bid: int, who: int, body: ConfirmIn):
    if body.action not in ("confirm", "withdraw_confirm", "object"):
        raise ApiError("ERR_VALIDATION", "非法确认动作", 422)
    with db.transaction() as conn:
        b = load_batch(conn, bid)
        if b["status"] not in ("pending_confirm", "all_confirmed"):
            raise ApiError("ERR_ILLEGAL_TRANSITION", "本批次当前状态不允许确认操作", 409)

        # 越权：必须是本批次作者；外部作者只能确认本人所属批次（本身就由本批次快照保证）
        author = conn.execute(
            "SELECT id FROM batch_author_snapshot WHERE batch_id=? AND person_id=?", (bid, who)).fetchone()
        if not author:
            raise ApiError("ERR_NOT_BATCH_AUTHOR", "不是本批次作者，无权确认", 403)
        if body.action == "object" and not body.opinion.strip():
            raise ApiError("ERR_VALIDATION", "提出异议必须填写理由", 422)

        row = conn.execute("SELECT * FROM confirmation WHERE batch_id=? AND batch_author_id=?",
                           (bid, author["id"])).fetchone()
        if body.action == "confirm":
            if row["state"] == "confirmed":
                raise ApiError("ERR_ALREADY_CONFIRMED", "已确认，无需重复确认", 409)
            new_state = "confirmed"
            conn.execute("UPDATE confirmation SET state='confirmed',opinion=?,updated_at=? WHERE id=?",
                         (body.opinion, now(), row["id"]))
        elif body.action == "withdraw_confirm":
            if row["state"] != "confirmed":
                raise ApiError("ERR_NO_PENDING_CONFIRM", "当前无待撤回的本人确认", 409)
            new_state = "withdrawn"
            conn.execute("UPDATE confirmation SET state='withdrawn',opinion=?,updated_at=? WHERE id=?",
                         (body.opinion, now(), row["id"]))
        else:  # object
            new_state = "objection"
            conn.execute("UPDATE confirmation SET state='objection',opinion=?,updated_at=? WHERE id=?",
                         (body.opinion, now(), row["id"]))

        conn.execute("INSERT INTO confirmation_log(batch_id,person_id,action,opinion,created_at)"
                     " VALUES(?,?,?,?,?)", (bid, who, body.action, body.opinion, now()))

        pg = confirm_progress(conn, bid)
        if body.action == "object":
            target = "objection"
        elif pg["all_confirmed"]:
            target = "all_confirmed"
        else:
            target = "pending_confirm"
        conn.execute("UPDATE batch SET status=?,updated_at=? WHERE id=?", (target, now(), bid))
        auth.write_log(who, "batch", bid, body.action, f"确认进度 {pg['confirmed']}/{pg['total']}")
        return {"status": target, "progress": pg}


@router.post("/batches/{bid}/confirm")
def confirm(bid: int, body: ConfirmIn, request: Request):
    return do_confirmation(bid, aid(request), body)


@router.get("/batches/{bid}/progress")
def progress(bid: int, request: Request):
    auth.require_person(aid(request))
    return confirm_progress(db.connect(), bid)


class SubmitIn(BaseModel):
    pass


@router.post("/batches/{bid}/submit")
def submit(bid: int, request: Request):
    """提交审核：全员确认 + 状态合法 + 状态更新 + 日志在同一事务内完成。"""
    who = aid(request)
    with db.transaction() as conn:
        b = load_batch(conn, bid)
        paper = conn.execute("SELECT owner_person_id FROM paper WHERE id=?", (b["paper_id"],)).fetchone()
        if paper["owner_person_id"] != who:
            raise ApiError("ERR_FORBIDDEN", "仅论文负责人可提交审核", 403)
        pg = confirm_progress(conn, bid)
        # 未全员确认优先给出精确错误码；已结束/审核中批次由状态机拦截
        if b["status"] in ("pending_confirm", "all_confirmed") and not pg["all_confirmed"]:
            raise ApiError("ERR_NOT_ALL_CONFIRMED",
                           f"尚未全员确认（{pg['confirmed']}/{pg['total']}）", 409)
        target = state.target_state(b["status"], "submit")  # 非法流转统一拦截
        # 已送审/已结束批次的确认结果不得直接修改；提交只做状态推进
        conn.execute("UPDATE batch SET status=?,updated_at=? WHERE id=?", (target, now(), bid))
        auth.write_log(who, "batch", bid, "submit", "提交审核，事务内校验+改状态+日志")
        return {"status": target}


@router.post("/batches/{bid}/accept")
def accept_review(bid: int, request: Request):
    who = aid(request)
    with db.transaction() as conn:
        b = load_batch(conn, bid)
        inst = conn.execute("SELECT institute_id FROM paper WHERE id=?", (b["paper_id"],)).fetchone()
        auth.require_admin(who, inst["institute_id"])
        target = state.target_state(b["status"], "accept_review")
        # 正式提交前管理员不得受理：只有 pending_review 能受理，已由状态机保证
        conn.execute("UPDATE batch SET status=?,updated_at=? WHERE id=?", (target, now(), bid))
        auth.write_log(who, "batch", bid, "accept", "管理员受理")
        return {"status": target}


class ReviewIn(BaseModel):
    decision: str  # pass / return
    opinion: str = ""


@router.post("/batches/{bid}/review")
def review(bid: int, body: ReviewIn, request: Request):
    """管理员作出通过或退回决定：审核记录写入与状态更新原子化。"""
    if body.decision not in ("pass", "return"):
        raise ApiError("ERR_VALIDATION", "决定只能是 pass 或 return", 422)
    who = aid(request)
    with db.transaction() as conn:
        b = load_batch(conn, bid)
        inst = conn.execute("SELECT institute_id FROM paper WHERE id=?", (b["paper_id"],)).fetchone()
        auth.require_admin(who, inst["institute_id"])
        action = "pass" if body.decision == "pass" else "return"
        target = state.target_state(b["status"], action)  # 仅 reviewing 允许
        if body.decision == "return" and not body.opinion.strip():
            raise ApiError("ERR_VALIDATION", "退回必须填写意见", 422)
        conn.execute("INSERT INTO review(batch_id,reviewer_id,decision,opinion,created_at)"
                     " VALUES(?,?,?,?,?)", (bid, who, body.decision, body.opinion, now()))
        conn.execute("UPDATE batch SET status=?,updated_at=? WHERE id=?", (target, now(), bid))
        auth.write_log(who, "batch", bid, action, body.opinion)
        return {"status": target}


@router.post("/batches/{bid}/withdraw")
def withdraw(bid: int, request: Request):
    """负责人整体撤回：仅三状态可撤；审核中须由管理员退回处理。"""
    who = aid(request)
    with db.transaction() as conn:
        b = load_batch(conn, bid)
        paper = conn.execute("SELECT owner_person_id FROM paper WHERE id=?", (b["paper_id"],)).fetchone()
        if paper["owner_person_id"] != who:
            raise ApiError("ERR_FORBIDDEN", "仅论文负责人可撤回", 403)
        if b["status"] not in state.OWNER_WITHDRAWABLE:
            raise ApiError("ERR_ILLEGAL_TRANSITION", "当前状态不允许负责人撤回", 409)
        conn.execute("UPDATE batch SET status='withdrawn',updated_at=? WHERE id=?", (now(), bid))
        auth.write_log(who, "batch", bid, "withdraw", "负责人整体撤回")
        return {"status": "withdrawn"}


@router.get("/institutes/{iid}/pending")
def institute_pending(iid: int, request: Request):
    """管理员看板：本所汇交进度 + 已确认/总人数/未确认/异议人员。"""
    who = aid(request)
    auth.require_admin(who, iid)
    rows = db.query(
        "SELECT b.*, p.title FROM batch b JOIN paper p ON p.id=b.paper_id "
        "WHERE p.institute_id=? ORDER BY b.id DESC", (iid,))
    out = []
    for b in rows:
        pg = confirm_progress(db.connect(), b["id"])
        people = db.query(
            "SELECT pe.name, c.state, c.opinion FROM confirmation c "
            "JOIN person pe ON pe.id=c.person_id WHERE c.batch_id=?", (b["id"],))
        out.append({**b, "status_label": state.STATES.get(b["status"]), "progress": pg,
                    "unconfirmed": [p for p in people if p["state"] != "confirmed"],
                    "objectors": [p for p in people if p["state"] == "objection"]})
    return out


@router.get("/todo/{person_id}")
def my_todo(person_id: int, request: Request):
    who = aid(request)
    auth.require_person(who)
    if who != person_id:
        raise ApiError("ERR_FORBIDDEN", "只能查看本人待办", 403)
    return db.query(
        "SELECT b.id AS batch_id, b.status, p.title, c.state AS my_state, c.opinion, "
        "b.paper_id FROM confirmation c JOIN batch b ON b.id=c.batch_id "
        "JOIN batch_paper_snapshot ps ON ps.batch_id=b.id JOIN paper p ON p.id=b.paper_id "
        "WHERE c.person_id=? AND b.status IN ('pending_confirm','all_confirmed') "
        "ORDER BY b.id DESC", (person_id,))
