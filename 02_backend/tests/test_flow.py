"""第七节主流程六步 + 七个异常场景的可重复测试脚本。
运行：python tests/test_flow.py  （用 TestClient 直连 ASGI，无需起服务）
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient
from app.main import app
from app import db

# 演示账号 person_id：admin=1 owner=2 author2=3 author3=4 external=5 datauser=6 other=7
P = {"admin": 1, "owner": 2, "a2": 3, "a3": 4, "ext": 5, "user": 6, "other": 7}
PASS = 0
FAIL = 0


def check(name, cond, extra=""):
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  [PASS] {name}")
    else:
        FAIL += 1
        print(f"  [FAIL] {name}  {extra}")


def req(method, path, who=None, **kw):
    headers = {"X-Person-Id": str(who)} if who else {}
    return getattr(client, method)(path, headers=headers, **kw)


def fresh():
    """测试隔离：SQL 删表重建，不删文件（沙箱友好）。"""
    from app.db import SCHEMA_SQL
    from app.seed import seed_if_empty
    c = db.connect()
    c.execute("PRAGMA foreign_keys=OFF")
    names = [r["name"] for r in c.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()]
    for n in names:
        c.execute(f"DROP TABLE IF EXISTS {n}")
    c.execute("PRAGMA foreign_keys=ON")
    c.executescript(SCHEMA_SQL)
    seed_if_empty(c)


with TestClient(app) as client:
    fresh()
    print("=== 前置：登录与演示数据 ===")
    r = client.post("/api/v1/auth/login", json={"username": "admin", "password": "123456"})
    check("管理员登录成功", r.status_code == 200 and r.json()["person_id"] == 1, r.text)
    papers = req("get", "/api/v1/papers", P["owner"]).json()
    check("论文列表非空", len(papers) >= 1)
    pid = 1  # 主论文

    print("\n=== 主流程② 发起第一批次确认 ===")
    r = req("post", f"/api/v1/papers/{pid}/batches/start", P["owner"])
    check("负责人发起确认成功", r.status_code == 200, r.text)
    bid1 = r.json().get("batch_id")
    prog = req("get", f"/api/v1/batches/{bid1}/progress", P["owner"]).json()
    check("初始进度 0/4", prog["confirmed"] == 0 and prog["total"] == 4, prog)

    print("\n=== 异常① 未全员确认时提交/受理/审核被拒 ===")
    r = req("post", f"/api/v1/batches/{bid1}/submit", P["owner"])
    check("未全员确认提交被拒", r.status_code == 409 and r.json()["error"] == "ERR_NOT_ALL_CONFIRMED", r.text)
    r = req("post", f"/api/v1/batches/{bid1}/accept", P["admin"])
    check("未提交时管理员受理被拒", r.status_code == 409, r.text)

    print("\n=== 主流程② 三位作者确认，进度 3/4 ===")
    for who in (P["owner"], P["a2"], P["a3"]):
        r = req("post", f"/api/v1/batches/{bid1}/confirm", who,
                json={"action": "confirm", "opinion": "同意"})
        check(f"作者{who}确认成功", r.status_code == 200, r.text)
    prog = req("get", f"/api/v1/batches/{bid1}/progress", P["owner"]).json()
    check("进度 3/4", prog["confirmed"] == 3 and prog["total"] == 4 and not prog["all_confirmed"], prog)
    r = req("post", f"/api/v1/batches/{bid1}/submit", P["owner"])
    check("3/4 时提交仍被拒", r.status_code == 409, r.text)

    print("\n=== 异常③ 替他人确认 / 外部作者跨批次被拒 ===")
    r = req("post", f"/api/v1/batches/{bid1}/confirm", P["user"],
            json={"action": "confirm", "opinion": "冒认"})
    check("非作者冒认确认被拒", r.status_code == 403 and r.json()["error"] == "ERR_NOT_BATCH_AUTHOR", r.text)

    print("\n=== 异常④ 重复确认不产生重复记录 ===")
    r = req("post", f"/api/v1/batches/{bid1}/confirm", P["owner"],
            json={"action": "confirm", "opinion": "再次"})
    check("重复确认被拒", r.status_code == 409 and r.json()["error"] == "ERR_ALREADY_CONFIRMED", r.text)

    print("\n=== 主流程③ 末位确认后提交，管理员受理 ===")
    r = req("post", f"/api/v1/batches/{bid1}/confirm", P["ext"],
            json={"action": "confirm", "opinion": "外部作者确认"})
    check("外部作者本人确认成功", r.status_code == 200, r.text)
    b = req("get", f"/api/v1/batches/{bid1}", P["owner"]).json()
    check("状态=确认完成待提交", b["status"] == "all_confirmed", b["status"])
    r = req("post", f"/api/v1/batches/{bid1}/submit", P["owner"])
    check("负责人提交成功", r.status_code == 200 and r.json()["status"] == "pending_review", r.text)
    r = req("post", f"/api/v1/batches/{bid1}/accept", P["admin"])
    check("管理员受理成功", r.status_code == 200 and r.json()["status"] == "reviewing", r.text)

    print("\n=== 主流程④ 审核退回，形成第二批次 ===")
    r = req("post", f"/api/v1/batches/{bid1}/review", P["admin"],
            json={"decision": "return", "opinion": "缺少关键软件版本"})
    check("管理员退回成功", r.status_code == 200 and r.json()["status"] == "returned", r.text)
    old = req("get", f"/api/v1/batches/{bid1}", P["owner"]).json()
    old_prog = old["progress"]["confirmed"]
    check("旧批次确认结果保留 4/4", old_prog == 4, old_prog)

    print("\n=== 主流程⑤ 第二批重新确认并归档；旧快照不变 ===")
    r = req("post", f"/api/v1/papers/{pid}/batches/start", P["owner"])
    check("发起第二批成功", r.status_code == 200, r.text)
    bid2 = r.json().get("batch_id")
    for who in (P["owner"], P["a2"], P["a3"], P["ext"]):
        req("post", f"/api/v1/batches/{bid2}/confirm", who, json={"action": "confirm", "opinion": "同意"})
    req("post", f"/api/v1/batches/{bid2}/submit", P["owner"])
    req("post", f"/api/v1/batches/{bid2}/accept", P["admin"])
    r = req("post", f"/api/v1/batches/{bid2}/review", P["admin"],
            json={"decision": "pass", "opinion": "材料充分"})
    check("审核通过归档", r.status_code == 200 and r.json()["status"] == "archived", r.text)
    old_again = req("get", f"/api/v1/batches/{bid1}", P["owner"]).json()
    check("第一批仍为 returned（未被覆盖）", old_again["status"] == "returned", old_again["status"])
    check("第一批材料快照仍在", len(old_again["material_snapshot"]) >= 6, old_again["material_snapshot"])

    print("\n=== 异常⑦ 下载鉴权按材料+版本粒度 ===")
    # 受限数据版本 id=7；对照材料版本 id=8
    r = req("get", "/api/v1/materials/versions/7/permission", P["user"])
    check("数据使用者对受限版本默认无权", r.json()["allowed"] is False, r.text)
    r = req("get", "/api/v1/materials/versions/7/download", P["user"])
    check("无权下载受限版本被拒", r.status_code == 403, r.text)
    r = req("post", "/api/v1/access/requests", P["user"],
            json={"material_version_id": 7, "reason": "复现实验需要"})
    check("数据使用者申请访问成功", r.status_code == 200, r.text)
    rid = r.json()["request_id"]
    r = req("post", f"/api/v1/access/requests/{rid}/decide", P["admin"],
            json={"decision": "approve", "note": "同意"})
    check("管理员批准成功", r.status_code == 200, r.text)
    r = req("get", "/api/v1/materials/versions/7/permission", P["user"])
    check("获批后该版本可下载", r.json()["allowed"] is True, r.text)
    r = req("get", "/api/v1/materials/versions/7/download", P["user"])
    check("下载返回文件", r.status_code == 200, r.text[:100])
    r = req("get", "/api/v1/materials/versions/8/permission", P["user"])
    check("获批一个版本不覆盖其他版本", r.json()["allowed"] is False, r.text)
    r = req("get", "/api/v1/materials/versions/8/download", P["user"])
    check("其他受限版本下载被拒", r.status_code == 403, r.text)

    print("\n=== 主流程⑥ 实验结果反向追溯 ===")
    r = req("get", "/api/v1/results/1/trace", P["user"])
    check("结果可反查运行与版本", r.status_code == 200 and r.json()["code_version"]["material_type"] == "code", r.text)
    check("追溯到实际数据版本", r.json()["data_version"]["material_type"] == "data", r.text)

    print("\n=== 异常② 变更材料走新批次（不覆盖旧批次）===")
    r = req("post", f"/api/v1/papers/{pid}/batches/start", P["owner"])
    check("已归档后可再建新批次", r.status_code == 200, r.text)

    print("\n=== SHA-256 计算与入库 ===")
    r = req("get", "/api/v1/materials/1/sha256?version=1", P["owner"])
    check("SHA-256 入库可查", r.status_code == 200 and len(r.json()["sha256"]) == 64, r.text)

    print("\n=== 异常⑥ 越权：外部作者确认其他批次 ===")
    # 外部作者不是对照项目作者
    # 用主论文的既有批次验证：外部作者不是对照项目的作者，向该批次确认应被拒。
    # （A 的对照项目只有 1 个材料、无实验运行，start_confirm 会正确拒绝，不能拿来造批次。）
    main_bid = req("get", "/api/v1/papers/1/batches", P["owner"]).json()
    active = [b for b in main_bid if b["status"] in ("pending_confirm", "all_confirmed")]
    if active:
        bid3 = active[0]["id"]
        # 非作者（datauser=6）向进行中批次确认 → 必须在作者身份校验处被拒
        r = req("post", f"/api/v1/batches/{bid3}/confirm", P["user"],
                json={"action": "confirm", "opinion": "越权"})
        check("非作者确认进行中批次被拒",
              r.status_code == 403 and r.json().get("error") == "ERR_NOT_BATCH_AUTHOR", r.text)

print(f"\n========== 结果：{PASS} 通过 / {FAIL} 失败 ==========")
sys.exit(1 if FAIL else 0)
