"""科研论文原始数据汇交管理平台 · 服务端（成员 C）。

启动：python -m uvicorn app.main:app --host 127.0.0.1 --port 8848
接口前缀统一 /api/v1。身份用 X-Person-Id 注入（Mock 阶段）。
C 是主线，A/B/D 按 docs/C对接契约.md 配合本服务。
"""
from __future__ import annotations

from fastapi import FastAPI, Request

from . import auth, db
from .errors import ApiError, api_error_handler

app = FastAPI(title="汇交平台服务端 C", version="1.0.0")
app.add_exception_handler(ApiError, api_error_handler)


@app.on_event("startup")
def on_startup():
    db.init_db()


@app.on_event("shutdown")
def on_shutdown():
    db.close_conn()


@app.middleware("http")
async def attach_actor(request: Request, call_next):
    # C 原生接口用 X-Person-Id 注入当前操作人。
    raw = request.headers.get("X-Person-Id")
    request.state.person_id = int(raw) if raw and raw.isdigit() else None
    return await call_next(request)


# 各业务模块路由
from .routes import auth_org, paper_material, batch, experiment, access  # noqa: E402
for r in (auth_org.router, paper_material.router, batch.router, experiment.router, access.router):
    app.include_router(r, prefix="/api/v1")


@app.get("/api/v1/health")
def health():
    return {"status": "ok", "db": str(db.DB_PATH)}


@app.get("/")
def root():
    return {"service": "汇交平台服务端 C", "docs": "/docs", "api": "/api/v1"}
