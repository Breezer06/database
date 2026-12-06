#!/usr/bin/env python3
"""Make a disposable, data-rich copy of member C's supplied SQLite service."""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
from pathlib import Path, PurePath
import shutil
import sqlite3
import sys

STAMP = "2026-11-26T09:00:00+08:00"
STATUSES = {"draft","pending_confirm","all_confirmed","pending_review","reviewing","objection","returned","withdrawn","archived"}
TYPE = {"dictionary": "dict", "description": "note"}
VIS = {"restricted": "specified"}
CONFIRM_ACTION = {"unconfirm": "withdraw_confirm"}
BATCH_ACTION = {"approve": "pass"}
C_TYPES = {"paper","code","data","config","log","result","dict","figure","note"}


def sha(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def index(rows):
    return {r["id"]: i for i,r in enumerate(rows, 1)}


def schema(backend):
    tree = ast.parse((backend / "app/db.py").read_text(encoding="utf-8-sig"))
    for n in tree.body:
        if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "SCHEMA_SQL" for t in n.targets):
            sql = ast.literal_eval(n.value)
            if not isinstance(sql, str):
                break
            return sql
    raise ValueError("C 的 app/db.py 未找到可读取的 SCHEMA_SQL；禁止猜测结构。")


def seed(doc, backend: Path, out: Path):
    s, meta = doc["state"], doc["meta"]
    schema_sql = schema(backend)
    # Output MUST not exist and MUST not be inside source C. Never writes original files.
    if backend == out or backend in out.parents:
        raise ValueError("--out 必须在 C 原目录之外")
    if out.exists() or out.is_symlink():
        raise FileExistsError("目标目录已存在；不会覆盖：" + str(out))
    if any(p.is_symlink() for p in (backend / "app").rglob("*")):
        raise ValueError("C app/ 含符号链接；为避免复制链接目标，已停止。")
    out.mkdir(parents=True, exist_ok=False)
    try:
        shutil.copytree(backend / "app",out / "app",ignore=shutil.ignore_patterns("__pycache__","*.pyc"))
        shutil.copy2(backend / "requirements.txt",out / "requirements.txt")
        (out / "data").mkdir()
        (out / "storage").mkdir()
        conn = sqlite3.connect(out / "data" / "mock.db")
        try:
            conn.execute("PRAGMA foreign_keys=ON")
            conn.executescript(schema_sql)
            report = populate(conn, s, meta, out / "storage")
            conn.commit()
        finally:
            conn.close()
        report["c_schema_sha256"] = sha(schema_sql.encode())
        (out / "fixture-manifest.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
        return report
    except BaseException:
        # This process exclusively made this directory; no existing input or data is touched.
        shutil.rmtree(out)
        raise


def populate(conn, s, meta, storage):
    i,p,a,q,m,v,t,r,b,req = [index(s[name]) for name in
        ("institutes","people","accounts","papers","materials","versions","tasks","runs","batches","requests")]
    p_by_name={x["name"]:p[x["id"]] for x in s["people"]}
    people={x["id"]:x for x in s["people"]}
    papers={x["id"]:x for x in s["papers"]}
    materials={x["id"]:x for x in s["materials"]}
    versions={x["id"]:x for x in s["versions"]}
    author_sets={key:{author["person_id"] for author in paper["authors"]} for key,paper in papers.items()}
    grant_admin={1:"admin",2:"otheradmin",3:"dual"}
    inst_by_name={x["name"]:i[x["id"]] for x in s["institutes"]}
    def ins(table, columns, rows):
        names=columns.split(",")
        conn.executemany("INSERT INTO "+table+"("+columns+") VALUES("+",".join("?" for _ in names)+")", rows)
    def vis(x):
        return VIS.get(x,x)
    def kind(x):
        return TYPE.get(x,x)
    def reviewer(paper_id):
        return p[grant_admin[i[papers[paper_id]["institute_id"]]]]
    def passhash(password):
        return sha(password.encode())
    ins("institute","id,name,intro,created_at",((i[x["id"]],x["name"],x["description"],STAMP) for x in s["institutes"]))
    ins("person","id,institute_id,name,employee_no,contact,category,title_or_grade,join_at,leave_at,active,is_external",
        ((p[x["id"]],3 if x["id"]=="dual" else inst_by_name[x["affiliation"]],x["name"],x["number"],x["contact"],
          "external" if x["category"]=="外部" else "internal", x["rank"],x["joined_at"],x["left_at"] or None,int(x["active"]),int(x["category"]=="外部")) for x in s["people"]))
    ins("account","id,person_id,username,password_hash,enabled",
        ((a[x["id"]],p[x["person_id"]],x["username"],passhash(meta["testPassword"] if x["username"]=="registered" else "demo123"),int(x["active"])) for x in s["accounts"]))
    ins("permission_log","operator_id,target_account_id,action,detail,created_at",
        ((p["admin"],a[x["id"]],"create","合成测试账号",STAMP) for x in s["accounts"]))
    ins("paper","id,institute_id,owner_person_id,title,abstract,keywords,research_field,venue,submission_status,doi,visibility,created_at,updated_at",
        ((q[x["id"]],i[x["institute_id"]],p[x["owner_id"]],x["title"],x["abstract"],x["keywords"],x["direction"],x["venue"],
          {"准备投稿":"draft","已投稿":"submitted","已发表":"published"}.get(x["publication_status"],"draft"),x["doi"],vis(x["visibility"]),STAMP,STAMP) for x in s["papers"]))
    ins("paper_author","paper_id,person_id,author_order,is_corresponding,affiliation",
        ((q[x["id"]],p[z["person_id"]],z["order"],int(z["corresponding"]),z["affiliation"]) for x in s["papers"] for z in x["authors"]))
    def grants():
        for x in s["accounts"]:
            person_id=x["person_id"]
            acc=a[x["id"]]
            for iid,who in grant_admin.items():
                if person_id==who: yield (acc,"admin",iid,STAMP)
            if "user" in x["roles"]: yield (acc,"data_user",0,STAMP)
            for paper in s["papers"]:
                pid=q[paper["id"]]
                if paper["owner_id"]==person_id: yield (acc,"owner",pid,STAMP)
                if person_id in paper["editor_ids"]: yield (acc,"maintainer",pid,STAMP)
                if person_id in author_sets[paper["id"]]: yield (acc,"coauthor",pid,STAMP)
    ins("role_grant","account_id,role,scope_id,granted_at",grants())
    ins("material","id,paper_id,name,material_type,visibility,created_at",
        ((m[x["id"]],q[x["paper_id"]],x["name"],kind(x["type"]),vis(x["visibility"]),STAMP) for x in s["materials"]))
    def version_rows():
        for x in s["versions"]:
            material=materials[x["material_id"]]; paper=papers[material["paper_id"]]
            filename=x["filename"]
            if PurePath(filename).name!=filename or "\\" in filename or filename in (".","..",""):
                raise ValueError("非安全测试文件名：" + filename)
            key=Path(str(m[material["id"]]),str(x["version"]),filename)
            payload=x["content"].encode("utf-8")
            if sha(payload)!=x["sha256"] or len(payload)!=x["size"]:
                raise ValueError("版本文件大小或哈希不匹配：" + x["id"])
            target=storage/key
            target.parent.mkdir(parents=True,exist_ok=True)
            with target.open("xb") as handle:
                handle.write(payload)
            # C's documented version vocabulary has no project. Inherit the paper's project
            # visibility where possible; otherwise conservatively require an explicit grant.
            visibility=vis(material["visibility"])
            if visibility=="project":
                visibility="inherit" if paper["visibility"]=="project" else "specified"
            yield (v[x["id"]],m[material["id"]],x["version"],filename,x["format"],x["size"],key.as_posix(),x["sha256"],p_by_name[x["uploader"]],x["created_at"],x["notes"],visibility)
    ins("material_version","id,material_id,version_no,filename,format,size_bytes,storage_key,sha256,uploader_id,uploaded_at,change_note,visibility",version_rows())
    ins("experiment_task","id,paper_id,title,purpose,plan,metric,created_by,created_at",
        ((t[x["id"]],q[x["paper_id"]],x["name"],x["purpose"],x["method"],x["metrics"],p[papers[x["paper_id"]]["owner_id"]],STAMP) for x in s["tasks"]))
    ins("experiment_run","id,task_id,code_version_id,data_version_id,config_version_id,params,env,start_at,end_at,state,log_version_id,created_by",
        ((r[x["id"]],t[x["task_id"]],v[x["code_version_id"]],v[x["data_version_id"]],v[x["config_version_id"]],x["parameters"],x["environment"],x["started_at"],x["ended_at"],{"completed":"done"}.get(x["status"],x["status"]),v[x["log_version_id"]],p[papers[x["paper_id"]]["owner_id"]]) for x in s["runs"]))
    ins("experiment_result","id,run_id,result_version_id,metric_values,figure_no,conclusion",
        ((r[x["id"]],r[x["id"]],v[x["result_version_id"]],"MAE=0.15",x["figure"],"合成结果，仅供测试") for x in s["runs"]))
    ins("batch","id,paper_id,batch_no,initiator_id,status,created_at,updated_at",
        ((b[x["id"]],q[x["paper_id"]],x["round"],p[x["snapshot"]["paper"]["owner_id"]],x["status"],x["updated_at"],x["updated_at"]) for x in s["batches"]))
    def files_for(batch):
        return {kind(materials[x["material_id"]]["type"]):v[x["id"]] for x in batch["snapshot"]["versions"]}
    ins("batch_paper_snapshot","batch_id,title,abstract,visibility,paper_version_id,frozen_at",
        ((b[x["id"]],x["snapshot"]["paper"]["title"],x["snapshot"]["paper"]["abstract"],vis(x["snapshot"]["paper"]["visibility"]),files_for(x)["paper"],x["updated_at"]) for x in s["batches"]))
    def batch_authors():
        serial=0
        for x in s["batches"]:
            for row in x["snapshot"]["authors"]:
                serial+=1
                yield serial,x,row
    ins("batch_author_snapshot","id,batch_id,person_id,author_order,is_corresponding,is_external,affiliation",
        ((j,b[x["id"]],p[z["person_id"]],z["order"],int(z["corresponding"]),int(people[z["person_id"]]["category"]=="外部"),z["affiliation"]) for j,x,z in batch_authors()))
    ins("batch_material_snapshot","batch_id,material_type,material_version_id",
        ((b[x["id"]],tp,vid) for x in s["batches"] for tp,vid in files_for(x).items()))
    ins("batch_experiment_snapshot","batch_id,experiment_run_id,code_version_id,data_version_id,params,env,log_version_id",
        ((b[x["id"]],r[z["id"]],v[z["code_version_id"]],v[z["data_version_id"]],z["parameters"],z["environment"],v[z["log_version_id"]]) for x in s["batches"] for z in x["snapshot"]["runs"]))
    def confirmations():
        previous=None
        for j,x,z in batch_authors():
            if x["id"]!=previous:
                previous=x["id"]
                lookup={y["person_id"]:y for y in x["confirmations"]}
            row=lookup.get(z["person_id"],{})
            yield (b[x["id"]],j,p[z["person_id"]],row.get("status","pending"),row.get("reason",""),row.get("time") or x["updated_at"])
    ins("confirmation","batch_id,batch_author_id,person_id,state,opinion,updated_at",confirmations())
    ins("confirmation_log","batch_id,person_id,action,opinion,created_at",
        ((b[x["id"]],p_by_name[e["actor"]],CONFIRM_ACTION.get(e["action"],e["action"]),e["reason"],e["time"]) for x in s["batches"] for e in x["history"] if e["action"] in {"confirm","unconfirm","object"}))
    ins("review","batch_id,reviewer_id,decision,opinion,created_at",
        ((b[x["id"]],reviewer(x["paper_id"]),BATCH_ACTION.get(e["action"],e["action"]),e["reason"],e["time"]) for x in s["batches"] for e in x["reviews"] if e["action"] in {"approve","return"}))
    def operation_rows():
        for x in s["batches"]:
            for e in x["history"]:
                who=reviewer(x["paper_id"]) if e["action"] in {"accept","approve","return","remind"} else p_by_name[e["actor"]]
                yield (who,"batch",str(b[x["id"]]),BATCH_ACTION.get(e["action"],CONFIRM_ACTION.get(e["action"],e["action"])),e["reason"],e["time"])
        for x in s["versions"]:
            yield (p_by_name[x["uploader"]],"material_version",str(v[x["id"]]),"upload",x["notes"],x["created_at"])
    ins("operation_log","operator_id,object_type,object_id,action,summary,created_at",operation_rows())
    def version_reviewer(vid):
        return reviewer(materials[versions[vid]["material_id"]]["paper_id"])
    ins("access_request","id,applicant_id,material_version_id,reason,state,reviewer_id,reviewed_at,decision_note,created_at",
        ((req[x["id"]],p[x["applicant_id"]],v[x["version_id"]],x["reason"],x["status"],version_reviewer(x["version_id"]) if x["reviewer"] else None,x["decided_at"] or None,x["decision_reason"],x["created_at"]) for x in s["requests"]))
    ins("access_grant","request_id,grantee_id,material_version_id,granted_by,granted_at",
        ((req[x["id"]],p[x["applicant_id"]],v[x["version_id"]],version_reviewer(x["version_id"]),x["decided_at"]) for x in s["requests"] if x["status"]=="approved"))
    def access_logs():
        for x in s["requests"]:
            yield (p[x["applicant_id"]],"access_request",str(req[x["id"]]),"apply",x["reason"],x["created_at"])
            if x["status"]!="pending":
                yield (version_reviewer(x["version_id"]),"access_request",str(req[x["id"]]),"approve" if x["status"]=="approved" else "reject",x["decision_reason"],x["decided_at"])
    ins("operation_log","operator_id,object_type,object_id,action,summary,created_at",access_logs())
    ins("registration","username,real_name,password_hash,state,reviewer_id,reviewed_at,reason,created_at",
        ((x["username"],x["real_name"],passhash(meta["testPassword"]),x["status"],p["admin"] if x.get("reviewer") else None,x.get("decided_at"),x.get("reason",""),x["created_at"]) for x in s["registrations"]))
    if conn.execute("PRAGMA foreign_key_check").fetchone() or conn.execute("PRAGMA integrity_check").fetchone()!=("ok",):
        raise ValueError("SQLite 外键或数据库完整性校验失败")
    def values(column, table):
        return {row[0] for row in conn.execute(f"SELECT DISTINCT {column} FROM {table}")}
    if values("status","batch")!=STATUSES or values("material_type","material")!=C_TYPES:
        raise ValueError("C 数据未覆盖九态或九类材料")
    mismatch=conn.execute("""
      SELECT COUNT(*) FROM batch b
      JOIN (SELECT batch_id,COUNT(*) n,SUM(state='confirmed') c FROM confirmation GROUP BY batch_id) s ON s.batch_id=b.id
      WHERE (status IN ('all_confirmed','pending_review','reviewing','returned','archived') AND s.n<>s.c)
         OR (status='pending_confirm' AND s.n=s.c)
    """).fetchone()[0]
    if mismatch:
        raise ValueError("C 数据的批次状态和确认计数不一致："+str(mismatch))
    names=["institute","person","account","role_grant","paper","paper_author","material","material_version","experiment_task","experiment_run","experiment_result","batch","batch_author_snapshot","batch_material_snapshot","confirmation","confirmation_log","review","access_request","access_grant","registration","operation_log"]
    counts={name:conn.execute("SELECT COUNT(*) FROM "+name).fetchone()[0] for name in names}
    last_confirm=next(x for x in s["batches"] if x["id"]==f'p2-b{meta["rounds"]}')["snapshot"]["authors"][-1]["person_id"]
    result_run=next(x["id"] for x in s["runs"] if x["result_version_id"]==meta["archiveResult"])
    return {
        "profile": meta["profile"],"seed":meta["seed"],"counts":counts,"integrity_check":"ok","foreign_key_check":"ok",
        "case":{"submit":{"paper_id":q["p2"],"batch_id":b[f'p2-b{meta["rounds"]}'],"institute_id":i[papers["p2"]["institute_id"]],
                          "owner_username":"owner","last_author_username":last_confirm,"admin_username":"otheradmin","different_institute_admin":"admin"},
                "share":{"paper_id":q["p9"],"archive_batch_id":b[meta["archive"]],"version_id":v[meta["archiveData"]],"older_version_id":v[meta["olderData"]],"result_id":r[result_run],"institute_id":i[papers["p9"]["institute_id"]],"admin_username":"dual",
                         "approved_username":"reader","pending_username":"reader2","request_id":req["req-pending"]}},
        "all_accounts_use":"demo123 （registered 账号使用功能 JSON 的 meta.testPassword）"
    }


def main(argv):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend",required=True,type=Path,help="用户提供的 C/02_backend 解压目录")
    parser.add_argument("--fixture",default=Path(__file__).with_name("functional.json"),type=Path)
    parser.add_argument("--out",required=True,type=Path,help="新目录；不能存在，不能在 C 原目录内")
    args=parser.parse_args(argv)
    if not args.fixture.is_file():
        parser.error("测试 JSON 路径不存在")
    try:
        with args.fixture.open(encoding="utf-8") as stream:
            doc=json.load(stream)
        report=seed(doc,args.backend.resolve(strict=True),args.out.resolve())
        print(json.dumps(report,ensure_ascii=False,indent=2))
    except (OSError,sqlite3.Error,ValueError,KeyError) as err:
        parser.exit(1,f"{err}\n")


if __name__=="__main__":
    main(sys.argv[1:])
