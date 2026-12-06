# C 的架构、数据流向与对 A/B 的承接

> 成员 C = 服务端业务与数据访问，是项目主线。本文件说明 C 怎么分层、数据从哪来到哪去、
> 以什么形态流动、中间做了什么处理，以及 C 如何定义契约让 A/B 配合。
> 所有数字与字段均从 `app/` 代码实点导出（2026-11-26）：25 表、41 条接口、9 状态、12 条流转、19 错误码。

---

## 1. 一句话定位

C 是**业务规则的执行者与数据进出的唯一闸门**：所有状态流转、权限拦截、文件摘要、
批次冻结都在服务端完成；页面按钮和数据库约束都不能替代它。A 提供结构、B 提供数据库对象，
两者都按 C 定义的字段与调用方式配合。

---

## 2. 五层架构

```
┌─────────────────────────────────────────────────┐
│ ① HTTP 接入层   app/main.py                       │
│    FastAPI 中间件 attach_actor：X-Person-Id → 身份 │
│    统一异常处理器：ApiError → {error,message}      │
├─────────────────────────────────────────────────┤
│ ② 路由层   app/routes/  (41 条接口)                │
│    auth_org / paper_material / batch /            │
│    experiment / access                            │
│    职责：收参、调权限、调状态机、开事务、返回 DTO    │
├─────────────────────────────────────────────────┤
│ ③ 业务规则层                                       │
│    state.py  九状态 + 12 流转矩阵（唯一判定点）     │
│    auth.py   五角色权限 + 越权拦截 + 操作日志       │
├─────────────────────────────────────────────────┤
│ ④ 数据访问层   app/db.py                           │
│    每线程一连接；transaction() = BEGIN IMMEDIATE    │
│    并发先到先得；异常整体 ROLLBACK                  │
├─────────────────────────────────────────────────┤
│ ⑤ 存储层                                           │
│    data/mock.db（SQLite，25 表）                   │
│    storage/<材料id>/<版本号>/<文件名>（物理文件）    │
└─────────────────────────────────────────────────┘
```

**分层理由**：状态与权限集中在一处（③），路由只做编排（②），数据访问只做读写（④）。
这样"非法流转""越权"只有一条判定路径，不会出现某个接口漏校验。

---

## 3. C 具体做了什么（对照分工 C1–C10）

| 分工 | C 的实现 | 代码位置 |
|---|---|---|
| C1 接口清单与文档 | 41 条接口，FastAPI 自动生成 `/docs`，Postman 44 条 | `app/routes/`、`docs/postman_collection.json` |
| C2 认证与组织 | 登录校验、账号启停、角色授予/撤销、人员档案（离所保留历史） | `routes/auth_org.py`、`auth.py` |
| C3 论文与作者 | 论文维护、作者顺序/通讯标识、列表按负责人/作者/状态筛选 | `routes/paper_material.py` |
| C4 材料与版本 | 上传算 SHA-256 入库、新版本单独成行、历史不可覆盖 | `paper_material.py::upload_version`、`util.py::save_file` |
| C5 批次生命周期 | 发起时冻结五类快照；确认/撤回/异议/提交/受理/审核/撤回/归档 | `routes/batch.py` |
| C6 状态机与前置校验 | 九状态集中定义、非法流转统一拦截、外部作者只确认本人批次 | `state.py`、`auth.py` |
| C7 实验登记与追溯 | 运行引用确定版本、结果反查运行，不用最新版本替代 | `routes/experiment.py` |
| C8 访问控制 | 申请→审批→按"材料+版本"粒度下载，新版本不继承授权 | `routes/access.py` |
| C9 操作日志 | 关键变更写 `operation_log` | `auth.write_log()` |
| C10 源码与调用示例 | 启动说明、错误码、Postman 集合 | `README.md` |

---

## 4. 数据从哪里来，到哪里去

### 4.1 四个数据入口

| 来源 | 形态 | 进入 C 的位置 |
|---|---|---|
| 浏览器/接口调用方 | HTTP 请求：JSON body + `X-Person-Id` 头 + URL 路径参数 | `main.py::attach_actor` 注入身份，路由收参 |
| 上传的文件 | `multipart/form-data`（文件字节流 + material_id + notes） | `paper_material.py::upload_version` |
| SQLite 数据库 | `data/mock.db`，25 张表，运行时已灌演示数据 | `db.py::query/query_one/execute` |
| 本地文件系统 | `storage/<材料id>/<版本号>/<文件名>` | `util.py::save_file` 写入 / `FileResponse` 读出 |

### 4.2 三个数据出口

| 去向 | 形态 |
|---|---|
| 调用方 | HTTP JSON（`dict` 经 FastAPI 序列化）；下载接口返回二进制文件流 |
| SQLite 库 | INSERT/UPDATE 写入业务表与日志表 |
| 本地文件系统 | 上传文件的字节写到 storage 目录 |

---

## 5. 数据以什么形态流动、中间怎么处理

### 5.1 通用请求链路（每个写接口都走这条）

```
HTTP JSON + X-Person-Id
   ↓  attach_actor：头字符串 → int person_id，挂到 request.state
Pydantic 模型（如 ConfirmIn{action,opinion}）校验 → Python dict/对象
   ↓  路由提取 person_id + 路径参数(int) + body
auth.require_*：查库 → 权限判定（不满足抛 ERR_FORBIDDEN / ERR_NOT_BATCH_AUTHOR）
   ↓
state.target_state()：查 ALLOWED 矩阵 → 目标状态（非法抛 ERR_ILLEGAL_TRANSITION）
   ↓
db.transaction(): BEGIN IMMEDIATE（拿写锁，串行化并发）
   ├─ 业务处理：算摘要 / 冻结快照 / 重数确认人数 / 改状态
   ├─ 写 confirmations / logs / snapshots
   └─ COMMIT 成功 或 异常 ROLLBACK 整体回滚
   ↓
返回 Python dict → FastAPI 序列化 → HTTP JSON
异常 → ApiError(code,message,status) → {"error":"ERR_xxx","message":"中文原因"}
```

### 5.2 六条具体数据流

**① 发起确认（论文当前态 → 冻结批次）**
- 输入：`paper_id` + 当前 `paper`/`paper_author`/`material_version`/`experiment_run`
- 处理：在事务里查六类必需材料；`code/data` 版本取**运行实际引用的版本**（不取最新）；
  生成批次号；一次性写入 `batch`、`batch_paper_snapshot`、`batch_author_snapshot`、
  `batch_material_snapshot`、`batch_experiment_snapshot`；为每位作者（含负责人）初始化
  一条 `pending` 确认。
- 输出：`batch_id / batch_no / status=pending_confirm`。
- 关键点：**快照是复制值，不是引用当前表**——后续改论文/换材料不影响旧批次。

**② 作者确认（确认动作 → 人数与状态）**
- 输入：`batch_id` + `{action: confirm/withdraw_confirm/object, opinion}`
- 处理：查 `batch_author_snapshot` 确认本人是批次作者（越权拦截）→ 更新 `confirmation.state`
  → 追加 `confirmation_log` → 重新按批次聚合计数 → 决定 batch 新状态（4/4 则 all_confirmed，
  异议则 objection，撤回则回 pending_confirm）→ 写 `operation_log`。
- 输出：`{status, progress:{confirmed,total,all_confirmed}}`。

**③ 提交审核（全文确认 → 待管理员审核）**
- 输入：`batch_id` + 负责人身份
- 处理：事务内——校验负责人 → 重数确认（不是 4/4 抛 `ERR_NOT_ALL_CONFIRMED`）
  → `state.target_state` 校验合法流转 → 更新 `batch.status=pending_review` → 写日志。
- 输出：`{status: pending_review}`。**校验、改状态、写日志在同一事务**，不可部分成功。

**④ 文件上传（文件字节 → 元数据 + 物理文件，两条线并行）**
- 输入：`multipart` 文件字节 + `material_id`
- 处理：`sha256_bytes(data)` 算 64 位摘要；`save_file()` 按"材料id/版本号/文件名"
  写磁盘并返回 `storage_key`；版本号取 `MAX(version_no)+1`；INSERT `material_version`
  （含 sha256、storage_key、大小、格式、上传人、说明）。
- 输出：`{version_id, version_no, sha256}`。**元数据进库、大文件外置**，历史版本另起一行不覆盖。

**⑤ 下载鉴权（version_id → 二进制或 403）**
- 输入：`version_id` + 身份
- 处理：`can_download()` 依次判断——显式 `access_grant`（按具体版本）→ 版本级
  `visibility=specified` 直接拒 → public 放行 → 论文作者放行 → institute 本所放行。
  通过后用 `storage_key` 拼路径读磁盘。
- 输出：`FileResponse`（二进制 + `Content-Disposition`），或 `ERR_NO_PERMISSION`。

**⑥ 结果追溯（result_version_id → 运行链）**
- 输入：结果材料版本 id
- 处理：`experiment_result` → `experiment_run` → 取**运行时实际引用**的 code/data/log/config
  版本 id → 逐个查 `material_version` 的当时版本。
- 输出：运行 + 五类版本清单（明确标注"未以最新版本替代"）。

---

## 6. C 怎么承接 A 和 B

用户定调：**C 是主线，A/B/D 配合 C**。承接方式 = C 定契约，A/B 按契约填实现。

### 6.1 C 给 A 的契约（结构层）

- C 的 `app/db.py::SCHEMA_SQL` 是 25 张表的字段真相源，见 `C对接契约.md` §2。
- A 建表按 C 的字段名（`person_id` 而非 `account_id` 作身份；`batch` 而非 `submission_batch`）；
  关键唯一约束见契约 §2。
- 当前状态：C 用自建 SQLite 自洽运行；A 的 28 表交付与 C 字段名不一致，
  **尚未接进来**。要接时以 C 的表为准改 A，不是反过来。

### 6.2 C 给 B 的契约（数据库对象层）

C 已经在路由里实现了 B 那些数据库对象的**等价逻辑**，B 的对象要按 C 的调用位置和字段写：

| B 交付对象 | C 里的等价逻辑（现状） | B 要提供的对象（按 C 口径） |
|---|---|---|
| 汇交总览视图 `v_batch_overview` | `batch.py::confirm_progress` + 批次列表聚合 | 视图输出字段名与 C 的 `progress` 一致 |
| 提交审核存储过程 | `batch.py::submit`（校验+改状态+日志同事务） | `sp_submit_batch`：入参 batch_id/person_id，失败返回失败码，不改任何状态 |
| 作者确认过程 | `batch.py::do_confirmation` | `sp_author_action`：动作 confirm/withdraw/object，与状态机一致 |
| 三类查询 | `get_batch`、`institute_pending`、`trace` | SQL 字段用 C 的表名 |
| 审计触发器 | `auth.write_log()` 写 operation_log | 触发器字段对齐 C 的 `operation_log`（operator_id/object_type/action/summary） |

**承接原则**：B 的过程不能改变 C 的状态机语义（九状态 12 流转），不能引入 C 没有的字段；
C 的路由是"业务是否成立"的最终判定点，B 的对象是被 C 调用的执行手段。

### 6.3 承接的诚实边界

- C 现在是**自洽可跑**的（45 项测试全绿），不依赖 A/B 也能演示主流程。
- A/B 的交付已归位在 `01_database/`，但字段与 C 契约不一致，**本次未做物理集成**。
- 要真正集成时：按 `C对接契约.md` 改 A 的表/B 的对象，而不是改 C；
  改完用同一套 `tests/` 验证，结果须与 C 基线一致。

---

## 7. 答辩三句话

1. **架构**：五层，状态机和权限集中判定，路由只编排，事务保证原子性。
2. **数据流**：请求带身份进来 → 权限+状态机校验 → 事务里冻结快照/改状态/写日志 → JSON 或文件出去；
   文件走"摘要入库、字节外置"两条线，追溯按运行实际版本而非最新版本。
3. **承接**：C 定 25 表、41 接口、9 状态、19 错误码的契约；A 按字段建表、B 按调用写对象，
   不一致改他们那边，C 保持主线不变。
