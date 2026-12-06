"""C7 实验登记与追溯：结果文件关联到具体运行，可从结果反查版本，不用最新替代实际版本。"""
from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel

from .. import auth, db
from ..errors import ApiError
from ..util import now

router = APIRouter(tags=["实验追溯"])


def aid(request: Request):
    return getattr(request.state, "person_id", None)


class TaskIn(BaseModel):
    paper_id: int
    title: str
    purpose: str = ""
    plan: str = ""
    metric: str = ""


@router.post("/experiments/tasks")
def create_task(body: TaskIn, request: Request):
    who = aid(request)
    auth.require_maintainer(who, body.paper_id)
    tid = db.execute(
        "INSERT INTO experiment_task(paper_id,title,purpose,plan,metric,created_by,created_at)"
        " VALUES(?,?,?,?,?,?,?)",
        (body.paper_id, body.title, body.purpose, body.plan, body.metric, who, now()))
    auth.write_log(who, "experiment_task", tid, "create", body.title)
    return {"task_id": tid}


@router.get("/papers/{pid}/experiments")
def list_tasks(pid: int, request: Request):
    auth.require_person(aid(request))
    return db.query("SELECT * FROM experiment_task WHERE paper_id=? ORDER BY id", (pid,))


class RunIn(BaseModel):
    task_id: int
    code_version_id: int
    data_version_id: int
    params: str = ""
    env: str = ""
    log_version_id: int | None = None
    start_at: str = ""
    end_at: str = ""


def check_version_type(conn, vid: int, expected: str):
    v = conn.execute("SELECT m.material_type FROM material_version mv JOIN material m ON m.id=mv.material_id "
                     "WHERE mv.id=?", (vid,)).fetchone()
    if not v:
        raise ApiError("ERR_NOT_FOUND", f"版本 {vid} 不存在", 404)
    if v["material_type"] != expected:
        raise ApiError("ERR_VALIDATION", f"版本 {vid} 类型应为 {expected}，实际 {v['material_type']}", 422)


@router.post("/experiments/runs")
def create_run(body: RunIn, request: Request):
    """登记运行：所引用的代码/数据/日志版本必须存在且类型正确。"""
    who = aid(request)
    task = db.query_one("SELECT * FROM experiment_task WHERE id=?", (body.task_id,))
    if not task:
        raise ApiError("ERR_NOT_FOUND", "实验任务不存在", 404)
    auth.require_maintainer(who, task["paper_id"])
    with db.transaction() as conn:
        check_version_type(conn, body.code_version_id, "code")
        check_version_type(conn, body.data_version_id, "data")
        if body.log_version_id is not None:
            check_version_type(conn, body.log_version_id, "log")
        rid = conn.execute(
            "INSERT INTO experiment_run(task_id,code_version_id,data_version_id,params,env,"
            "start_at,end_at,state,log_version_id,created_by) VALUES(?,?,?,?,?,?,?,'done',?,?)",
            (body.task_id, body.code_version_id, body.data_version_id, body.params, body.env,
             body.start_at or now(), body.end_at or now(), body.log_version_id, who)).lastrowid
        auth.write_log(who, "experiment_run", rid, "create", f"task={body.task_id}")
    return {"run_id": rid}


class ResultIn(BaseModel):
    run_id: int
    result_version_id: int
    metric_values: str = ""
    figure_no: str = ""
    conclusion: str = ""


@router.post("/experiments/results")
def add_result(body: ResultIn, request: Request):
    who = aid(request)
    with db.transaction() as conn:
        run = conn.execute("SELECT et.paper_id FROM experiment_run er JOIN experiment_task et "
                           "ON et.id=er.task_id WHERE er.id=?", (body.run_id,)).fetchone()
        if not run:
            raise ApiError("ERR_NOT_FOUND", "运行不存在", 404)
        auth.require_maintainer(who, run["paper_id"])
        check_version_type(conn, body.result_version_id, "result")
        rid = conn.execute(
            "INSERT INTO experiment_result(run_id,result_version_id,metric_values,figure_no,conclusion)"
            " VALUES(?,?,?,?,?)",
            (body.run_id, body.result_version_id, body.metric_values, body.figure_no, body.conclusion)).lastrowid
        auth.write_log(who, "experiment_result", rid, "create", body.metric_values)
    return {"result_id": rid}


@router.get("/results/{result_id}/trace")
def trace(result_id: int, request: Request):
    auth.require_person(aid(request))
    r = db.query_one("SELECT * FROM experiment_result WHERE id=?", (result_id,))
    if not r:
        raise ApiError("ERR_NOT_FOUND", "结果不存在", 404)
    run = db.query_one("SELECT * FROM experiment_run WHERE id=?", (r["run_id"],))
    def vname(vid):
        if vid is None:
            return None
        v = db.query_one("SELECT mv.*, m.name, m.material_type FROM material_version mv "
                         "JOIN material m ON m.id=mv.material_id WHERE mv.id=?", (vid,))
        return v
    return {
        "result": r,
        "result_version": vname(r["result_version_id"]),
        "run": run,
        "code_version": vname(run["code_version_id"]),
        "data_version": vname(run["data_version_id"]),
        "log_version": vname(run["log_version_id"]),
        "note": "均为运行时实际使用的版本，未以最新版本替代",
    }


@router.get("/papers/{pid}/trace")
def trace_all(pid: int, request: Request):
    auth.require_person(aid(request))
    return db.query(
        "SELECT r.id AS result_id, r.figure_no, er.params, er.env, er.start_at, er.end_at "
        "FROM experiment_result r JOIN experiment_run er ON er.id=r.run_id "
        "JOIN experiment_task et ON et.id=er.task_id WHERE et.paper_id=?", (pid,))
