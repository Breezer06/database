# C 对接契约（A/B/D 配合 C 的唯一依据）

> 成员 C 负责服务端业务与数据访问，是本项目主线的**口径真相源**。
> A 的建表、B 的数据库对象、D 的页面都按本契约配合 C，不再让 C 去迁就其他成员。
> 本文件所有数字与字段均从 `02_backend/app/` 代码实际导出（2026-11-25），不是手写猜测。

---

## 0. 三条硬约定

1. **身份统一用 person_id**：所有接口的当前操作人由请求头 `X-Person-Id: <人员id>` 注入。
   A 若用 account_id 作外键，需在库层映射到 C 的 person_id；B 的存储过程入参用 person_id。
2. **表名/字段名以 C 为准**：25 张表的字段见 §2。A 建库时按此命名，B 的 SQL 按此写。
3. **错误码/状态机以 C 为准**：19 个错误码见 §5，九状态与 12 条流转见 §4。

---

## 1. 技术栈与启动

- FastAPI + SQLite（本地文件 `02_backend/data/mock.db`），Python 3.13。
- 启动：`cd 02_backend && python -m uvicorn app.main:app --host 127.0.0.1 --port 8848`
- 接口前缀 `/api/v1`；接口文档 `/docs`（自动生成，逐条含入参出参）。

---

## 2. C 的 25 张表（字段真相源）

完整 DDL 在 `02_backend/app/db.py::SCHEMA_SQL`。分组如下：

| 分组 | 表 | 关键字段 |
|---|---|---|
| 组织身份 | `institute` | id, name, intro, created_at |
| | `person` | id, institute_id, name, employee_no, category, is_external, active |
| | `account` | id, person_id, username, password_hash(sha256), enabled |
| | `role_grant` | account_id, role, scope_id, granted_at, revoked_at |
| | `permission_log` | target_account_id, action, detail, created_at |
| 论文作者 | `paper` | id, institute_id, owner_person_id, title, research_field, submission_status, visibility |
| | `paper_author` | paper_id, person_id, author_order, is_corresponding, affiliation（UNIQUE 作者+顺序）|
| 材料版本 | `material` | id, paper_id, name, material_type, visibility |
| | `material_version` | id, material_id, version_no, filename, sha256, storage_key, uploader_id, uploaded_at（UNIQUE 版本号）|
| 批次快照 | `batch` | id, paper_id, batch_no, initiator_id, status（UNIQUE 论文+批次号）|
| | `batch_paper_snapshot` | batch_id, title, abstract, visibility, paper_version_id, frozen_at |
| | `batch_author_snapshot` | batch_id, person_id, author_order, is_corresponding, is_external, affiliation |
| | `batch_material_snapshot` | batch_id, material_type, material_version_id |
| | `batch_experiment_snapshot` | batch_id, experiment_run_id, code/data/log_version_id, params, env |
| 确认 | `confirmation` | batch_id, batch_author_id, person_id, state, opinion（UNIQUE batch+作者）|
| | `confirmation_log` | batch_id, person_id, action, opinion, created_at |
| 实验 | `experiment_task` | id, paper_id, title, purpose, plan, metric |
| | `experiment_run` | id, task_id, code/data/config_version_id, params, env, log_version_id, state |
| | `experiment_result` | id, run_id, result_version_id, metric_values, figure_no |
| 审核 | `review` | id, batch_id, reviewer_id, decision, opinion |
| 共享 | `access_request` | id, applicant_id, material_version_id, reason, state |
| | `access_grant` | request_id, grantee_id, material_version_id, granted_by（**绑定具体版本**）|
| 辅助 | `operation_log` | operator_id, object_type, object_id, action, summary, created_at |
| | `auth_token` / `registration` | 认证令牌 / 注册申请（Mock 阶段预留）|

**关键约束**（A 建库必须体现）：
- `confirmation` 的 UNIQUE(batch_id, batch_author_id) —— 保证确认只对应本批次作者；
- `paper_author` 双 UNIQUE —— 作者不重复、顺序不重复；
- `material_version` UNIQUE(material_id, version_no) —— 版本不可覆盖；
- `batch` UNIQUE(paper_id, batch_no) —— 批次序号唯一。

---

## 3. C 的 41 条接口（D 按此做页面）

按模块列路径与方法，完整出入参见 `/docs` 或 `docs/postman_collection.json`。

| 模块 | 方法 + 路径 |
|---|---|
| 认证组织 | POST `/auth/login`；GET/POST `/institutes`；GET `/institutes/{iid}/persons`；POST `/persons`；POST `/accounts`；POST `/accounts/{id}/enabled`；POST `/roles/grant`；POST `/roles/revoke` |
| 论文作者 | GET/POST `/papers`；GET `/papers/{pid}`；POST `/papers/{pid}/authors`；DELETE `/papers/{pid}/authors/{person_id}` |
| 材料版本 | POST `/materials`；GET `/papers/{pid}/materials`；POST/GET `/materials/{mid}/versions`；GET `/materials/{mid}/sha256`；GET `/materials/versions/{vid}/download`；GET `/materials/versions/{vid}/permission` |
| 批次确认 | POST `/papers/{pid}/batches/start`；GET `/papers/{pid}/batches`；GET `/batches/{bid}`；GET `/batches/{bid}/progress`；POST `/batches/{bid}/confirm`；POST `/batches/{bid}/submit`；POST `/batches/{bid}/accept`；POST `/batches/{bid}/review`；POST `/batches/{bid}/withdraw`；GET `/todo/{person_id}`；GET `/institutes/{iid}/pending` |
| 实验追溯 | POST `/experiments/tasks`；GET `/papers/{pid}/experiments`；POST `/experiments/runs`；POST `/experiments/results`；GET `/results/{result_id}/trace`；GET `/papers/{pid}/trace` |
| 共享访问 | POST `/access/requests`；POST `/access/requests/{rid}/decide`；GET `/institutes/{iid}/access-requests`；GET `/persons/{who}/grants` |

**D 页面要用的关键响应字段**：
- 批次详情 `/batches/{bid}`：`status, progress:{confirmed,total,all_confirmed}, status_label, author_snapshot[], material_snapshot[], confirmations[], reviews[]`
- 待办 `/todo/{pid}`：`batch_id, status, title, my_state`
- 鉴权 `/materials/versions/{vid}/permission`：`allowed, explicit_grant, visibility`

---

## 4. 九状态与状态机（B 的存储过程、D 的按钮都按此）

九状态（`app/state.py::STATES`）：
`draft` 草稿 / `pending_confirm` 待共同作者确认 / `all_confirmed` 确认完成待提交 /
`pending_review` 待管理员审核 / `reviewing` 审核中 / `objection` 存在异议 /
`returned` 退回修改 / `withdrawn` 已撤回 / `archived` 已归档

12 条允许流转（未列出一律拒绝，返回 `ERR_ILLEGAL_TRANSITION`）：

| 当前状态 | 动作 → 目标 |
|---|---|
| draft | start_confirm → pending_confirm |
| pending_confirm | confirm/withdraw_confirm → 视人数；object → objection |
| all_confirmed | confirm → 保持；withdraw_confirm → pending_confirm；object → objection；submit → pending_review |
| pending_review | accept_review → reviewing；withdraw → withdrawn |
| reviewing | pass → archived；return → returned |
| objection / returned / withdrawn / archived | 终态，不可再流转（须新建批次）|

**B 的存储过程要求**：
- `sp_submit_batch` 与 `sp_author_action` 的校验顺序、锁协议与状态机一致；
- 提交条件：`总数>0 且 确认数==总数`，否则失败；
- 提交时状态更新 + 日志写入必须在同一事务；异常整体回滚。

---

## 5. 19 个错误码（`app/errors.py`，统一 `ERR_` 前缀）

| 码 | HTTP | 含义 |
|---|---|---|
| ERR_AUTH_REQUIRED / ERR_BAD_CREDENTIALS | 401 | 未登录 / 账号密码错误 |
| ERR_ACCOUNT_DISABLED / ERR_FORBIDDEN / ERR_NOT_BATCH_AUTHOR / ERR_CROSS_BATCH / ERR_NO_PERMISSION / ERR_VERSION_SCOPE | 403 | 账号停用 / 越权 / 非本批次作者 / 跨批次 / 无下载权 / 授权不覆盖版本 |
| ERR_NOT_FOUND | 404 | 对象不存在 |
| ERR_VALIDATION | 422 | 参数不合法 |
| ERR_ILLEGAL_TRANSITION / ERR_NOT_ALL_CONFIRMED / ERR_EMPTY_AUTHORS / ERR_MISSING_MATERIAL / ERR_DUPLICATE_CONFIRM / ERR_ALREADY_CONFIRMED / ERR_NO_PENDING_CONFIRM / ERR_DUPLICATE / ERR_CONCURRENT_LOST | 409 | 非法流转 / 未全员确认 / 空作者 / 缺材料 / 重复 / 并发冲突 |

响应格式：`{"error": "ERR_xxx", "message": "中文原因", "detail": ...}`

---

## 6. 各成员具体要改什么

### A（建表）
- 按 §2 的 25 表字段与约束建库，不要另起一套 `submission_batch`/`account_id` 命名；
- 若已建成 28 表版本，需提供视图或改表映射到 C 的字段名，以本契约为准。

### B（数据库对象）
- 视图/查询/存储过程/触发器按 §2 字段写；
- 确认写入走与 C 一致的状态机（§4），不要引入 C 没有的状态或字段；
- 过程入参用 person_id，不用 account_id。

### D（前端）
- 按 §3 接口做页面，不自定义接口路径；
- 按钮可用性由批次详情的 `status` 与 C 的状态机推导，不做前端独立判断；
- 当前 `03_frontend/config.js` 已还原为 mock 独立演示；接 C 时改为 `mode:"api", apiBase:"/api/v1"`，
  并按 §3 的字段（非 API.md 草案字段）映射。

---

## 7. 验收自测（C 已通过，作为基线）

```bash
cd 02_backend
python tests/test_flow.py         # 36 项：主流程六步 + 异常场景
python tests/test_concurrency.py  # 9 项：提交vs撤回并发 + 事务回滚
```

A/B/D 改完后，用同一套测试 + D 页面跑第七节主流程，结果应与 C 基线一致。
