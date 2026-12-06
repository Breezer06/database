# 服务端（成员 C：服务端业务与数据访问）

科研论文原始数据汇交管理平台后端。**C 是主线**，A/B/D 按 `docs/C对接契约.md` 配合本服务。
SQLite 自洽版，零外部服务依赖。

## 启动

```bash
cd 02_backend
pip install -r requirements.txt        # 依赖：fastapi / uvicorn / python-multipart / httpx
python -m uvicorn app.main:app --host 127.0.0.1 --port 8848
```

- 接口文档：http://127.0.0.1:8848/docs （逐条含入参出参）
- 健康检查：http://127.0.0.1:8848/api/v1/health
- 首次启动自动建库并灌入第七节演示数据（`data/mock.db`）。

## 身份注入（Mock 阶段）

业务请求带请求头 `X-Person-Id: <人员id>` 表明当前操作人（切真实认证时换 JWT/session，
middleware 在 `app/main.py::attach_actor`）。`POST /api/v1/auth/login` 可校验账号密码并返回角色。

演示账号（密码统一 `123456`）：

| 账号 | person_id | 角色 |
|---|---|---|
| admin | 1 | 研究所管理员 |
| owner | 2 | 论文负责人（兼第一作者） |
| author2 / author3 | 3 / 4 | 共同作者 |
| external | 5 | 外部共同作者 |
| datauser | 6 | 数据使用者（非作者） |
| other | 7 | 对照项目负责人 |

## 接口一览

统一前缀 `/api/v1`，错误码 `ERR_` 前缀，详见 `/docs` 和 `docs/postman_collection.json`（44 条请求）。

| 模块 | 文件 | 覆盖 |
|---|---|---|
| 认证与组织 | `routes/auth_org.py` | 登录/账号启停/角色分配/研究所人员 |
| 论文与材料 | `routes/paper_material.py` | 作者维护/SHA-256/版本不可覆盖 |
| 批次与审核 | `routes/batch.py` | 冻结快照/3-4 进度/全员确认/事务提交审核/并发写锁 |
| 实验追溯 | `routes/experiment.py` | 任务/运行/结果/反向追溯 |
| 共享访问 | `routes/access.py` | 申请审批/版本粒度下载鉴权 |

## 核心实现

| 要求 | 落点 |
|---|---|
| 九状态与允许操作集中定义、非法流转统一拦截 | `app/state.py` |
| 五类角色权限、维护权与作者身份分离、越权拦截 | `app/auth.py` |
| 冻结五类快照、事务内校验+改状态+写日志 | `app/routes/batch.py::start_confirm / submit` |
| 提交 vs 撤回并发先到先得 | `app/db.py::transaction`（BEGIN IMMEDIATE 写锁） |
| SHA-256 入库、历史版本不可覆盖 | `app/routes/paper_material.py::upload_version` |
| 版本粒度授权、新版本不继承 | `app/routes/access.py::can_download` |
| 结果反查运行与实际版本 | `app/routes/experiment.py::trace` |

## 测试

```bash
python tests/test_flow.py         # 主流程六步 + 异常场景，36 项
python tests/test_concurrency.py  # 提交vs撤回并发 + 事务回滚，9 项
```

测试用 SQL 删表重建做隔离，不删库文件。

## A/B/D 如何配合 C

见 **`docs/C对接契约.md`**：以 C 的表结构、接口清单、状态机、错误码为准，
A 按 C 的字段建库、B 按 C 的调用写数据库对象、D 按 C 的接口做页面。

## 目录

```
02_backend/
├── app/            # 路由、状态机、权限、数据层
├── tests/          # 主流程 + 并发测试
├── docs/           # C对接契约、Postman 集合、接口场景对照
├── data/           # SQLite 库
└── storage/        # 上传文件（材料编号/版本号）
```
