"""异常⑤ 提交审核 vs 撤回确认 并发 + 异常⑥ 事务中途失败回滚。

并发靠 db.transaction() 的 BEGIN IMMEDIATE 写锁实现先到先得：
两线程各开独立连接，谁先拿到写锁谁先完成，后到者读到新状态后按状态机被拒。
运行：python tests/test_concurrency.py
"""
from __future__ import annotations

import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from app.main import app
from app import db

PASS = FAIL = 0


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1; print(f"  [PASS] {name}")
    else:
        FAIL += 1; print(f"  [FAIL] {name}  {extra}")


def fresh_db():
    """用 SQL 删表重建实现测试隔离，不删文件（沙箱友好、可重复）。"""
    from app.seed import seed_if_empty
    from app.db import SCHEMA_SQL
    c = db.connect()
    c.execute("PRAGMA foreign_keys=OFF")
    names = [r["name"] for r in c.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()]
    for n in names:
        c.execute(f"DROP TABLE IF EXISTS {n}")
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(SCHEMA_SQL)
    seed_if_empty(c)


def new_batch(client, H):
    """发起批次并返回真实 batch_id（MySQL AUTO_INCREMENT 不重置，不能硬编码 1）。"""
    r = client.post("/api/v1/papers/1/batches/start", headers=H)
    if r.status_code != 200:
        raise RuntimeError("start batch failed: " + r.text)
    return r.json()["batch_id"]


with TestClient(app) as client:
    fresh_db()
    H = {"X-Person-Id": "2"}  # owner
    # 造一个全员确认的批次
    bid = new_batch(client, H)
    for who in (2, 3, 4, 5):
        client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": str(who)},
                    json={"action": "confirm", "opinion": "ok"})
    b = client.get(f"/api/v1/batches/{bid}", headers=H).json()
    check("前置：批次已全员确认", b["status"] == "all_confirmed", b["status"])

    print("\n=== 场景 A：提交先成功，则撤回确认被拒 ===")
    # 用两个独立 TestClient 连接模拟并发；这里串行执行但验证状态机结果，
    # 真正并发由 transaction 的写锁保证（见场景 C 的多线程脚本）。
    r1 = client.post(f"/api/v1/batches/{bid}/submit", headers=H)
    check("提交成功进入待审核", r1.status_code == 200, r1.text)
    r2 = client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": "5"},
                     json={"action": "withdraw_confirm", "opinion": "反悔"})
    check("已送审后撤回确认被拒（状态机拦截）", r2.status_code == 409, r2.text)

    print("\n=== 场景 B：撤回确认先完成，则本次送审被拒 ===")
    fresh_db()
    # 重新用 TestClient 触发 startup 已建库；fresh_db 已灌数据
    bid = new_batch(client, H)
    for who in (2, 3, 4, 5):
        client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": str(who)},
                    json={"action": "confirm", "opinion": "ok"})
    rw = client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": "5"},
                     json={"action": "withdraw_confirm", "opinion": "反悔"})
    check("末位作者撤回确认成功", rw.status_code == 200 and rw.json()["status"] == "pending_confirm", rw.text)
    rs = client.post(f"/api/v1/batches/{bid}/submit", headers=H)
    check("撤回后送审被拒（ERR_NOT_ALL_CONFIRMED）",
          rs.status_code == 409 and rs.json()["error"] == "ERR_NOT_ALL_CONFIRMED", rs.text)

    print("\n=== 场景 C：多线程真并发，只有一个成功 ===")
    fresh_db()
    bid = new_batch(client, H)
    for who in (2, 3, 4, 5):
        client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": str(who)},
                    json={"action": "confirm", "opinion": "ok"})
    results = {}
    barrier = threading.Barrier(2)

    def do_submit():
        barrier.wait()
        r = client.post(f"/api/v1/batches/{bid}/submit", headers=H)
        results["submit"] = (r.status_code, r.json())

    def do_withdraw():
        barrier.wait()
        r = client.post(f"/api/v1/batches/{bid}/confirm", headers={"X-Person-Id": "5"},
                        json={"action": "withdraw_confirm", "opinion": "并发反悔"})
        results["withdraw"] = (r.status_code, r.json())

    t1 = threading.Thread(target=do_submit); t2 = threading.Thread(target=do_withdraw)
    t1.start(); t2.start(); t1.join(); t2.join()
    ok_submit = results.get("submit", (0, {}))[0] == 200
    ok_withdraw = results.get("withdraw", (0, {}))[0] == 200
    check("并发下恰好一个成功（先到先得）", ok_submit ^ ok_withdraw, results)
    final = client.get(f"/api/v1/batches/{bid}", headers=H).json()["status"]
    check("最终状态合法（二者之一）", final in ("pending_review", "pending_confirm"), final)
    if ok_submit:
        check("送审赢：状态=待管理员审核", final == "pending_review", final)
    else:
        check("撤回赢：状态=待共同作者确认", final == "pending_confirm", final)

    print("\n=== 异常⑥：事务中途失败整体回滚 ===")
    fresh_db()
    # 制造日志写入失败：object_id 传超长/异常不会失败（TEXT），改为直接测 transaction 上下文
    # 在事务内先改状态再抛异常，验证状态回到原值
    before = client.get("/api/v1/batches", headers=H)  # 占位
    from app.errors import ApiError
    # 用一条存在的 person 记录做靶子：事务内改名字再抛异常，验证回滚
    target = db.query_one("SELECT id, name FROM person WHERE id=1")
    original = target["name"]
    rolled_back = False
    try:
        with db.transaction() as conn:
            conn.execute("UPDATE person SET name='SHOULD_NOT_PERSIST' WHERE id=1")
            raise ApiError("ERR_VALIDATION", "人为制造中途失败")
    except ApiError:
        rolled_back = True
    after = db.query_one("SELECT name FROM person WHERE id=1")
    check("事务抛异常后改动整体回滚", rolled_back and after["name"] == original, after)

print(f"\n========== 结果：{PASS} 通过 / {FAIL} 失败 ==========")
sys.exit(1 if FAIL else 0)
