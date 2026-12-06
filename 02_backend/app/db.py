"""数据访问层（C 自洽版，SQLite）。

表结构由本文件的 SCHEMA_SQL 定义，是 C 的口径真相源；
A/B 按 docs/C对接契约.md 配合本结构。事务用 BEGIN IMMEDIATE 实现并发先到先得。
"""
from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DB_PATH = DATA_DIR / "mock.db"

# 每线程一个连接；FastAPI 同步路由跑在线程池里，thread-local 足够安全。
_local = threading.local()


def connect() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 10000")
        _local.conn = conn
    return conn


def close_conn() -> None:
    conn = getattr(_local, "conn", None)
    if conn is not None:
        conn.close()
        _local.conn = None


@contextmanager
def transaction():
    """显式事务：进入时 BEGIN IMMEDIATE（拿写锁，串行化并发），成功提交，异常整体回滚。

    并发场景（提交审核 vs 撤回确认）依赖 BEGIN IMMEDIATE 的写锁：
    先拿到锁的一方完成并提交，后到的一方读到新状态后再判断，从而实现"先到先得"。
    """
    conn = connect()
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
    except Exception:
        conn.execute("ROLLBACK")
        raise
    else:
        conn.execute("COMMIT")


def query(sql: str, params=()):
    return [dict(r) for r in connect().execute(sql, params).fetchall()]


def query_one(sql: str, params=()):
    row = connect().execute(sql, params).fetchone()
    return dict(row) if row is not None else None


def execute(sql: str, params=()):
    cur = connect().execute(sql, params)
    return cur.lastrowid


SCHEMA_SQL = """
-- 组织与身份
CREATE TABLE IF NOT EXISTS institute (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  intro TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS person (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL REFERENCES institute(id),
  name TEXT NOT NULL,
  employee_no TEXT NOT NULL UNIQUE,
  contact TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,          -- internal / external
  title_or_grade TEXT NOT NULL DEFAULT '',
  join_at TEXT NOT NULL DEFAULT '',
  leave_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  is_external INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS account (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL UNIQUE REFERENCES person(id),
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,     -- Mock 阶段用 sha256(明文)，切库时换 bcrypt
  enabled INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS role_grant (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES account(id),
  role TEXT NOT NULL,              -- admin / owner / maintainer / data_user
  scope_id INTEGER NOT NULL DEFAULT 0,  -- admin=研究所id；owner/maintainer=论文id；data_user=0
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE(account_id, role, scope_id)
);
CREATE TABLE IF NOT EXISTS permission_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_id INTEGER,
  target_account_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 论文与作者
CREATE TABLE IF NOT EXISTS paper (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institute_id INTEGER NOT NULL REFERENCES institute(id),
  owner_person_id INTEGER NOT NULL REFERENCES person(id),
  title TEXT NOT NULL,
  abstract TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '',
  research_field TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL DEFAULT '',
  submission_status TEXT NOT NULL DEFAULT 'draft',
  doi TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'institute',  -- public/institute/project/specified
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS paper_author (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES paper(id),
  person_id INTEGER NOT NULL REFERENCES person(id),
  author_order INTEGER NOT NULL,
  is_corresponding INTEGER NOT NULL DEFAULT 0,
  affiliation TEXT NOT NULL DEFAULT '',
  UNIQUE(paper_id, person_id),
  UNIQUE(paper_id, author_order)
);

-- 材料与版本（逻辑材料 + 具体版本，历史版本不可覆盖）
CREATE TABLE IF NOT EXISTS material (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES paper(id),
  name TEXT NOT NULL,
  material_type TEXT NOT NULL,  -- paper/code/data/dict/config/log/result/figure/note
  visibility TEXT NOT NULL DEFAULT 'inherit',  -- D 契约：材料级访问范围
  created_at TEXT NOT NULL,
  UNIQUE(paper_id, name, material_type)
);
CREATE TABLE IF NOT EXISTS material_version (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES material(id),
  version_no INTEGER NOT NULL,
  filename TEXT NOT NULL,
  format TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  uploader_id INTEGER NOT NULL REFERENCES person(id),
  uploaded_at TEXT NOT NULL,
  change_note TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'inherit',  -- inherit/public/institute/specified；指定人员须显式授权
  UNIQUE(material_id, version_no)
);

-- 批次与冻结快照
CREATE TABLE IF NOT EXISTS batch (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES paper(id),
  batch_no INTEGER NOT NULL,
  initiator_id INTEGER NOT NULL REFERENCES person(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(paper_id, batch_no)
);
CREATE TABLE IF NOT EXISTS batch_paper_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL UNIQUE REFERENCES batch(id),
  title TEXT NOT NULL,
  abstract TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL,
  paper_version_id INTEGER,
  frozen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS batch_author_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  person_id INTEGER NOT NULL REFERENCES person(id),
  author_order INTEGER NOT NULL,
  is_corresponding INTEGER NOT NULL DEFAULT 0,
  is_external INTEGER NOT NULL DEFAULT 0,
  affiliation TEXT NOT NULL DEFAULT '',
  UNIQUE(batch_id, person_id),
  UNIQUE(batch_id, author_order)
);
CREATE TABLE IF NOT EXISTS batch_material_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  material_type TEXT NOT NULL,
  material_version_id INTEGER NOT NULL REFERENCES material_version(id),
  UNIQUE(batch_id, material_type)
);
CREATE TABLE IF NOT EXISTS batch_experiment_snapshot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  experiment_run_id INTEGER NOT NULL,
  code_version_id INTEGER,
  data_version_id INTEGER,
  params TEXT NOT NULL DEFAULT '',
  env TEXT NOT NULL DEFAULT '',
  log_version_id INTEGER,
  UNIQUE(batch_id, experiment_run_id)
);

-- 确认（当前状态 + 历史）
CREATE TABLE IF NOT EXISTS confirmation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  batch_author_id INTEGER NOT NULL REFERENCES batch_author_snapshot(id),
  person_id INTEGER NOT NULL REFERENCES person(id),
  state TEXT NOT NULL,             -- pending/confirmed/withdrawn/objection
  opinion TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(batch_id, batch_author_id)  -- 关键：约束"本批次作者"的对应关系
);
CREATE TABLE IF NOT EXISTS confirmation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  person_id INTEGER NOT NULL REFERENCES person(id),
  action TEXT NOT NULL,
  opinion TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 实验登记与追溯
CREATE TABLE IF NOT EXISTS experiment_task (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  paper_id INTEGER NOT NULL REFERENCES paper(id),
  title TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '',
  metric TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES person(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS experiment_run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES experiment_task(id),
  code_version_id INTEGER NOT NULL REFERENCES material_version(id),
  data_version_id INTEGER NOT NULL REFERENCES material_version(id),
  config_version_id INTEGER REFERENCES material_version(id),
  params TEXT NOT NULL DEFAULT '',
  env TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'done',
  log_version_id INTEGER REFERENCES material_version(id),
  created_by INTEGER NOT NULL REFERENCES person(id)
);
CREATE TABLE IF NOT EXISTS experiment_result (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES experiment_run(id),
  result_version_id INTEGER NOT NULL REFERENCES material_version(id),
  metric_values TEXT NOT NULL DEFAULT '',
  figure_no TEXT NOT NULL DEFAULT '',
  conclusion TEXT NOT NULL DEFAULT ''
);

-- 审核
CREATE TABLE IF NOT EXISTS review (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES batch(id),
  reviewer_id INTEGER NOT NULL REFERENCES person(id),
  decision TEXT NOT NULL,          -- accept / reject
  opinion TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 访问申请与授权（按材料+版本粒度，新版本不继承）
CREATE TABLE IF NOT EXISTS access_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  applicant_id INTEGER NOT NULL REFERENCES person(id),
  material_version_id INTEGER NOT NULL REFERENCES material_version(id),
  reason TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',  -- pending/approved/rejected
  reviewer_id INTEGER REFERENCES person(id),
  reviewed_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS access_grant (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL UNIQUE REFERENCES access_request(id),
  grantee_id INTEGER NOT NULL REFERENCES person(id),
  material_version_id INTEGER NOT NULL REFERENCES material_version(id),
  granted_by INTEGER NOT NULL REFERENCES person(id),
  granted_at TEXT NOT NULL
);

-- 操作日志（C 服务端写入；B 的触发器另覆盖确认/材料版本/审核）
CREATE TABLE IF NOT EXISTS auth_token (
  token TEXT PRIMARY KEY,
  person_id INTEGER NOT NULL REFERENCES person(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS registration (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  real_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  reviewer_id INTEGER REFERENCES person(id),
  reviewed_at TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS operation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_id INTEGER REFERENCES person(id),
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_owner ON paper(owner_person_id);
CREATE INDEX IF NOT EXISTS idx_batch_paper_status ON batch(paper_id, status);
CREATE INDEX IF NOT EXISTS idx_confirm_batch ON confirmation(batch_id, state);
CREATE INDEX IF NOT EXISTS idx_pa_person ON paper_author(person_id);
CREATE INDEX IF NOT EXISTS idx_mv_material ON material_version(material_id, version_no);
CREATE INDEX IF NOT EXISTS idx_run_task ON experiment_run(task_id);
CREATE INDEX IF NOT EXISTS idx_grant_grantee ON access_grant(grantee_id, material_version_id);
"""


def _migrate(conn: sqlite3.Connection) -> None:
    """对旧库补列（ SQLite 的 CREATE TABLE IF NOT EXISTS 不会改已存在的表）。"""
    def cols(table):
        return {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if "material" in {r["name"] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'").fetchall()}:
        if "visibility" not in cols("material"):
            conn.execute("ALTER TABLE material ADD COLUMN visibility TEXT NOT NULL DEFAULT 'inherit'")
    if "experiment_run" in {r["name"] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'").fetchall()}:
        if "config_version_id" not in cols("experiment_run"):
            conn.execute("ALTER TABLE experiment_run ADD COLUMN config_version_id INTEGER")


def init_db() -> None:
    conn = connect()
    conn.executescript(SCHEMA_SQL)
    _migrate(conn)
    from .seed import seed_if_empty
    seed_if_empty(conn)
