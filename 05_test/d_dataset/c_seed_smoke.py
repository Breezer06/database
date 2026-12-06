#!/usr/bin/env python3
"""Exercise the C seed on a newly generated loopback-only C service, then remove it."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, ProxyHandler

from c_seed import seed

FIXTURE=Path(__file__).with_name("functional.json")


def run(backend, fixture):
    with tempfile.TemporaryDirectory(prefix="d-c-fixture-") as temp:
        path=Path(temp)
        app=path/"backend"
        with fixture.open(encoding="utf-8") as file:
            doc=json.load(file)
        report=seed(doc,backend,app)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1",0))
            port=listener.getsockname()[1]
        base=f"http://127.0.0.1:{port}/api/v1"
        cases=[]
        # Loopback requests only; don't send fixture usernames through a user proxy.
        opener=build_opener(ProxyHandler({}))

        def call(url,who=None,body=None,want=200,raw=False,post=False,upload=None):
            headers={}
            if who is not None:
                headers["X-Person-Id"]=str(who)
            if body is not None:
                headers["Content-Type"]="application/json"
            data=json.dumps(body).encode() if body is not None else None
            if upload:
                filename,payload=upload
                boundary="d-fixture-multipart-boundary"
                headers["Content-Type"]="multipart/form-data; boundary="+boundary
                data=(f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
                      "Content-Type: text/plain\r\n\r\n").encode()+payload+f"\r\n--{boundary}--\r\n".encode()
            req=Request(base+url,data=data,headers=headers,method="POST" if post or data is not None else "GET")
            try:
                resp=opener.open(req,timeout=10)
            except HTTPError as err:
                resp=err
            with resp:
                data=resp.read()
                assert resp.status==want, f"{url}: expected HTTP {want}, got {resp.status}: {data[:600]}"
                return data if raw else json.loads(data)

        def login(username,want=200):
            return call("/auth/login",body={"username":username,"password":"demo123"},want=want)

        with (path/"uvicorn.log").open("wb") as log:
            service=subprocess.Popen([sys.executable,"-m","uvicorn","app.main:app","--host","127.0.0.1","--port",str(port)],cwd=app,stdout=log,stderr=log)
            try:
                deadline=time.monotonic()+15
                while True:
                    if service.poll() is not None or time.monotonic()>deadline:
                        raise RuntimeError((path/"uvicorn.log").read_text(errors="replace"))
                    try:
                        if call("/health")["status"]=="ok":break
                    except (OSError,URLError):
                        time.sleep(.1)
                cases.append("原始 C 代码读取测试数据库并启动")
                ss,sh=report["case"]["submit"],report["case"]["share"]
                logged={u:login(u)["person_id"] for u in {ss["owner_username"],ss["last_author_username"],
                    ss["admin_username"],ss["different_institute_admin"],sh["admin_username"],sh["approved_username"],sh["pending_username"]}}
                assert login("disabled",403)["error"]=="ERR_ACCOUNT_DISABLED"
                cases.append("测试账号登录、角色验证和停用拒绝")
                owner=logged[ss["owner_username"]]
                author=logged[ss["last_author_username"]]
                admin=logged[ss["admin_username"]]
                wrong=logged[ss["different_institute_admin"]]
                dest=f'/batches/{ss["batch_id"]}'
                initial=call(dest+"/progress",owner)
                assert initial["confirmed"]==initial["total"]-1
                assert call(dest+"/submit",owner,want=409,post=True)["error"]=="ERR_NOT_ALL_CONFIRMED"
                assert call(dest+"/accept",admin,want=409,post=True)["error"]=="ERR_ILLEGAL_TRANSITION"
                cases.append("缺最后一位确认：C 拒绝送审/提前受理并返回精确错误码")
                reader=logged[sh["approved_username"]]
                assert call(dest+"/confirm",reader,{"action":"confirm"},want=403)["error"]=="ERR_NOT_BATCH_AUTHOR"
                assert call(dest+"/confirm",owner,{"action":"confirm"},want=409)["error"]=="ERR_ALREADY_CONFIRMED"
                assert call(f'/papers/{ss["paper_id"]}/authors',owner,{"person_id":reader,"author_order":5},want=409)["error"]=="ERR_ILLEGAL_TRANSITION"
                cases.append("非作者代确认、重复确认、活动批次改作者名单均被拒")
                assert call(dest+"/confirm",author,{"action":"confirm"})["status"]=="all_confirmed"
                assert call(dest+"/submit",owner,post=True)["status"]=="pending_review"
                assert call(dest+"/submit",owner,want=409,post=True)["error"]=="ERR_ILLEGAL_TRANSITION"
                cases.append("最后作者确认后负责人成功送审，重复提交被拒")
                assert call(dest+"/accept",wrong,want=403,post=True)["error"]=="ERR_FORBIDDEN"
                assert call(dest+"/accept",admin,post=True)["status"]=="reviewing"
                assert call(dest+"/review",admin,{"decision":"return","opinion":"请补运行版本号"})["status"]=="returned"
                assert call(dest,owner)["reviews"][-1]["opinion"]=="请补运行版本号"
                cases.append("跨所管理员拒绝，正确主管可受理与退回，意见持久化")
                old=call(dest,owner)
                old_doc=next(x for x in old["material_snapshot"] if x["material_type"]=="paper")
                pid=ss["paper_id"]
                source=next(x for x in call(f"/papers/{pid}/materials",owner) if x["material_type"]=="paper")
                new_content=b"# second-round manuscript\n"
                call(f'/materials/{source["id"]}/versions',owner,upload=("second-round.md",new_content))
                second=call(f"/papers/{pid}/batches/start",owner,post=True)
                new_dest=f'/batches/{second["batch_id"]}'
                new=call(new_dest,owner)
                new_doc=next(x for x in new["material_snapshot"] if x["material_type"]=="paper")
                assert second["batch_no"]==old["batch_no"]+1 and new["progress"]["confirmed"]==0
                assert new_doc["sha256"]==hashlib.sha256(new_content).hexdigest() and old_doc["sha256"]!=new_doc["sha256"]
                cases.append("退回后可上传新版发起第二轮，确认归零并冻结新版")
                for x in new["author_snapshot"]:
                    call(new_dest+"/confirm",x["person_id"],{"action":"confirm"})
                call(new_dest+"/submit",owner,post=True)
                call(new_dest+"/accept",admin,post=True)
                assert call(new_dest+"/review",admin,{"decision":"pass","opinion":"第二轮通过"})["status"]=="archived"
                persisted=call(dest,owner)
                assert persisted["status"]=="returned" and persisted["material_snapshot"]==old["material_snapshot"]
                cases.append("第二轮通过归档，第一轮状态和版本快照仍可查询且不变")
                share_admin=logged[sh["admin_username"]]
                reader=logged[sh["approved_username"]]
                pending=logged[sh["pending_username"]]
                current=f'/materials/versions/{sh["version_id"]}'
                older=f'/materials/versions/{sh["older_version_id"]}'
                expected=next(v["sha256"] for v in doc["state"]["versions"] if v["id"]==doc["meta"]["archiveData"])
                assert hashlib.sha256(call(current+"/download",reader,raw=True)).hexdigest()==expected
                assert call(older+"/download",reader,want=403)["error"]=="ERR_NO_PERMISSION"
                assert call(current+"/download",pending,want=403)["error"]=="ERR_NO_PERMISSION"
                cases.append("指定 V2 文件真实下载，校验字节指纹；旧版本和待审批用户被拒")
                assert call(f'/access/requests/{sh["request_id"]}/decide',share_admin,{"decision":"approve","note":"真实 C 测试"})["state"]=="approved"
                assert hashlib.sha256(call(current+"/download",pending,raw=True)).hexdigest()==expected
                cases.append("真实 C 共享审批后，已批准用户获得该版本的下载权")
                trace=call(f'/results/{sh["result_id"]}/trace',reader)
                assert trace["data_version"]["id"]==sh["version_id"] and trace["run"]["env"].endswith("CPU")
                cases.append("结果追溯到冻结的具体数据版本及运行环境")
                with sqlite3.connect(app/"data/mock.db") as conn:
                    state,logs=conn.execute("""SELECT status,(
                     SELECT COUNT(*) FROM operation_log WHERE object_type='batch' AND object_id=? AND action='submit'
                    ) FROM batch WHERE id=?""",(str(ss["batch_id"]),ss["batch_id"])).fetchone()
                    assert (state,logs)==("returned",1)
                cases.append("SQLite 批次和新增送审日志一致")
            finally:
                service.terminate()
                try:service.wait(timeout=10)
                except subprocess.TimeoutExpired:service.kill();service.wait()
        return {"sqlite_integrity":report["integrity_check"],"c_schema_sha256":report["c_schema_sha256"],
                "cases":cases,"passed":len(cases),"protocol":"loopback HTTP; original C app; freshly seeded temporary SQLite; serial functional checks"}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backend",required=True,type=Path)
    parser.add_argument("--fixture",default=FIXTURE,type=Path)
    args=parser.parse_args()
    print(json.dumps(run(args.backend.resolve(strict=True),args.fixture),ensure_ascii=False,indent=2))


if __name__=="__main__":
    main()
