"""第七节演示数据：一个研究所+管理员，一篇四位作者论文（3内1外），非作者使用者，对照材料。
数据库为空时自动灌入，保证接口一启动就能跑通主流程。
"""
from __future__ import annotations

import sqlite3
from .auth import hash_password
from .util import now, sha256_bytes, save_file


def seed_if_empty(conn: sqlite3.Connection) -> None:
    if conn.execute("SELECT COUNT(*) FROM person").fetchone()[0] > 0:
        return
    t = now()
    cur = conn.cursor()

    # 研究所与管理员
    cur.execute("INSERT INTO institute(name,intro,created_at) VALUES(?,?,?)",
                ("计算技术研究所", "演示用研究所", t))
    inst = 1

    def add_person(name, no, cat, ext, title="研究人员"):
        cur.execute(
            "INSERT INTO person(institute_id,name,employee_no,contact,category,title_or_grade,"
            "join_at,is_external,active) VALUES(?,?,?,?,?,?,?,?,1)",
            (inst, name, no, f"{no}@demo.local", cat, title, "2024-09-01", ext))
        return cur.lastrowid

    admin = add_person("王管理员", "A001", "internal", 0, "管理员")
    owner = add_person("李负责人", "A002", "internal", 0, "副研究员")
    c2 = add_person("张共同作者", "A003", "internal", 0)
    c3 = add_person("陈共同作者", "A004", "internal", 0)
    external = add_person("赵外部作者", "E001", "external", 1, "外单位合作")
    data_user = add_person("孙数据使用者", "A005", "internal", 0, "访问者")
    # 对照：另一篇论文的作者，用于越权验证
    other_author = add_person("周其他项目", "A006", "internal", 0)

    def add_account(pid, uname, pwd="123456", enabled=1):
        cur.execute("INSERT INTO account(person_id,username,password_hash,enabled) VALUES(?,?,?,?)",
                    (pid, uname, hash_password(pwd), enabled))
        acc = cur.lastrowid
        cur.execute("INSERT INTO permission_log(target_account_id,action,detail,created_at) VALUES(?,?,?,?)",
                    (acc, "create", "初始化演示账号", t))
        return acc

    admin_acc = add_account(admin, "admin")
    add_account(owner, "owner")
    add_account(c2, "author2")
    add_account(c3, "author3")
    add_account(external, "external")
    add_account(data_user, "datauser")
    add_account(other_author, "other")

    def grant(pid, role, scope=0):
        cur.execute("INSERT INTO role_grant(account_id,role,scope_id,granted_at) "
                    "SELECT id,?,?,? FROM account WHERE person_id=?",
                    (role, scope, t, pid))

    grant(admin, "admin", inst)
    grant(owner, "owner", 1)
    grant(data_user, "data_user")
    grant(other_author, "data_user")

    # 论文 + 四位作者（负责人计入作者且排第一）
    cur.execute(
        "INSERT INTO paper(institute_id,owner_person_id,title,abstract,keywords,research_field,"
        "venue,visibility,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        (inst, owner, "多源数据融合方法研究", "摘要示例", "数据融合;溯源", "数据工程",
         "演示会议", "institute", t, t))
    paper_id = cur.lastrowid
    for order, (pid, corr, aff) in enumerate(
        [(owner, 1, "本所"), (c2, 0, "本所"), (c3, 0, "本所"), (external, 0, "外单位")], start=1
    ):
        cur.execute(
            "INSERT INTO paper_author(paper_id,person_id,author_order,is_corresponding,affiliation)"
            " VALUES(?,?,?,?,?)", (paper_id, pid, order, corr, aff))

    # 另一篇论文（对照材料）：owner=other_author，外部作者不可访问
    cur.execute(
        "INSERT INTO paper(institute_id,owner_person_id,title,visibility,created_at,updated_at)"
        " VALUES(?,?,?,?,?,?)", (inst, other_author, "对照项目论文", "project", t, t))
    other_paper = cur.lastrowid
    cur.execute("INSERT INTO paper_author(paper_id,person_id,author_order) VALUES(?,?,1)",
                (other_paper, other_author))

    def add_material(pid, name, mtype):
        cur.execute("INSERT INTO material(paper_id,name,material_type,created_at) VALUES(?,?,?,?)",
                    (pid, name, mtype, t))
        return cur.lastrowid

    def add_version(mid, vno, fname, ftype, content, uploader, note="", visibility="inherit"):
        data = content.encode("utf-8")
        key = save_file(mid, vno, fname, data)
        cur.execute(
            "INSERT INTO material_version(material_id,version_no,filename,format,size_bytes,"
            "storage_key,sha256,uploader_id,uploaded_at,change_note,visibility) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (mid, vno, fname, ftype, len(data), key, sha256_bytes(data), uploader, t, note, visibility))
        return cur.lastrowid

    # 主论文材料：论文版本 + 代码/数据/配置/日志/结果
    m_paper = add_material(paper_id, "论文正文", "paper")
    v_paper = add_version(m_paper, 1, "paper_v1.md", "md", "# 多源数据融合方法研究 V1", owner, "初稿")
    m_code = add_material(paper_id, "实验代码", "code")
    v_code = add_version(m_code, 1, "train_v1.py", "py", "print('train v1')", owner, "首版")
    m_data = add_material(paper_id, "原始数据", "data")
    v_data = add_version(m_data, 1, "data_v1.csv", "csv", "id,value\n1,42\n2,43", owner)
    m_cfg = add_material(paper_id, "实验配置", "config")
    v_cfg = add_version(m_cfg, 1, "config_v1.yaml", "yaml", "lr: 0.01\nepochs: 10", owner)
    m_log = add_material(paper_id, "运行日志", "log")
    v_log = add_version(m_log, 1, "run_v1.log", "log", "epoch 10 loss 0.02", owner)
    m_result = add_material(paper_id, "实验结果", "result")
    v_result = add_version(m_result, 1, "result_v1.csv", "csv", "metric,value\nacc,0.92", owner)
    # 受限数据版本（供共享申请验证：未公开且未授权）
    m_restricted = add_material(paper_id, "受限原始数据", "data")
    v_restricted = add_version(m_restricted, 1, "restricted_v1.csv", "csv", "secret,data", owner,
                               visibility="specified")
    # 对照项目的材料（越权验证）
    m_other = add_material(other_paper, "对照材料", "data")
    v_other = add_version(m_other, 1, "other_v1.csv", "csv", "other project data", other_author)
    # 对照项目也配齐必需材料，使它能独立发起批次（用于越权测试）
    for nm, tp, fn, ct in [("对照论文", "paper", "opaper_v1.md", "# other paper"),
                           ("对照代码", "code", "ocode_v1.py", "print('other')"),
                           ("对照配置", "config", "ocfg_v1.yaml", "lr: 0.1"),
                           ("对照日志", "log", "olog_v1.log", "done"),
                           ("对照结果", "result", "ores_v1.csv", "acc,0.5\n")]:
        mm = add_material(other_paper, nm, tp)
        add_version(mm, 1, fn, fn.rsplit(".", 1)[-1], ct, other_author)
    cur.execute("INSERT INTO experiment_task(paper_id,title,purpose,plan,metric,created_by,created_at)"
                " VALUES(?,?,?,?,?,?,?)", (other_paper, "对照实验", "p", "plan", "m", other_author, t))
    otask = cur.lastrowid
    ocode = conn.execute(
        "SELECT mv.id FROM material_version mv JOIN material m ON m.id=mv.material_id "
        "WHERE m.paper_id=? AND m.material_type='code'", (other_paper,)).fetchone()["id"]
    odata = conn.execute(
        "SELECT mv.id FROM material_version mv JOIN material m ON m.id=mv.material_id "
        "WHERE m.paper_id=? AND m.material_type='data'", (other_paper,)).fetchone()["id"]
    conn.execute("INSERT INTO experiment_run(task_id,code_version_id,data_version_id,params,env,"
                 "start_at,end_at,state,created_by) VALUES(?,?,?,?,?,?,?,'done',?)",
                 (otask, ocode, odata, "lr=0.1", "env", t, t, other_author))

    # 实验任务与运行（关联确定的代码/数据版本）
    cur.execute(
        "INSERT INTO experiment_task(paper_id,title,purpose,plan,metric,created_by,created_at)"
        " VALUES(?,?,?,?,?,?,?)",
        (paper_id, "融合实验一", "验证融合方法", "按配置训练并记录", "accuracy",
         owner, t))
    task = cur.lastrowid
    cur.execute(
        "INSERT INTO experiment_run(task_id,code_version_id,data_version_id,config_version_id,"
        "params,env,start_at,end_at,state,log_version_id,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (task, v_code, v_data, v_cfg, "lr=0.01;epochs=10", "Python3.13/Linux/CPU",
         t, t, "done", v_log, owner))
    run = cur.lastrowid
    cur.execute(
        "INSERT INTO experiment_result(run_id,result_version_id,metric_values,figure_no,conclusion)"
        " VALUES(?,?,?,?,?)", (run, v_result, "accuracy=0.92", "图3", "方法有效"))

    conn.commit()
