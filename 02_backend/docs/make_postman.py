"""从 FastAPI 的 OpenAPI 生成 Postman 集合，保证文档与实现一致（C1/C10）。
运行：python docs/make_postman.py → 输出 docs/postman_collection.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.main import app

BASE = "http://127.0.0.1:8848"
OUT = Path(__file__).resolve().parent / "postman_collection.json"


def main():
    spec = app.openapi()
    items = []
    for path, methods in spec["paths"].items():
        for method, op in methods.items():
            if method not in ("get", "post", "put", "delete", "patch"):
                continue
            name = op.get("summary") or op.get("operationId") or path
            req = {
                "method": method.upper(),
                "header": [
                    {"key": "Content-Type", "value": "application/json"},
                    {"key": "X-Person-Id", "value": "{{person_id}}",
                     "description": "Mock 阶段身份注入；登录后改为 Bearer Token"},
                ],
                "url": {
                    "raw": BASE + path,
                    "host": [BASE],
                    "path": [p for p in path.strip("/").split("/")],
                },
                "description": (op.get("description") or "") + "\n标签: " + ",".join(op.get("tags", [])),
            }
            # 把路径参数换成占位
            for p in list(req["url"]["path"]):
                if p.startswith("{") and p.endswith("}"):
                    idx = req["url"]["path"].index(p)
                    req["url"]["path"][idx] = ":" + p[1:-1]
            req["url"]["raw"] = BASE + "/" + "/".join(
                (":" + p[1:-1]) if p.startswith("{") else p for p in path.strip("/").split("/"))
            # body 示例（仅 JSON 接口）
            if "requestBody" in op:
                try:
                    schema = op["requestBody"]["content"]["application/json"]["schema"]
                    ref = schema.get("$ref", "").split("/")[-1]
                    props = spec["components"]["schemas"][ref].get("properties", {})
                    example = {k: ("string" if v.get("type") == "string" else 0)
                               for k, v in props.items()}
                    req["body"] = {"mode": "raw", "raw": json.dumps(example, ensure_ascii=False, indent=2)}
                except Exception:
                    pass
            items.append({"name": name, "request": req})

    collection = {
        "info": {
            "name": "科研论文原始数据汇交管理平台 · 服务端 C",
            "description": "由 OpenAPI 自动生成，与实现一致。演示账号见 02_backend/README.md。",
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        "variable": [
            {"key": "baseUrl", "value": BASE},
            {"key": "person_id", "value": "2", "description": "当前操作人 person_id：1管理员 2负责人 3/4共同作者 5外部 6使用者"},
        ],
        "item": items,
    }
    OUT.write_text(json.dumps(collection, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"生成 {OUT}，共 {len(items)} 条请求")


if __name__ == "__main__":
    main()
