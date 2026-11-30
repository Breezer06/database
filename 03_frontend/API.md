# 页面与接口映射及联调契约

本文件为 D 拟定的 V0.1 草案，供 C 会签。URL 统一以 /api/v1 开头。浏览器路由使用 hash，服务端只需托管入口和静态文件。字段为 snake_case，所有 ID 及引用 ID 在响应中用字符串，计数、版本和作者顺序用整数。

## 通用约定

- POST /login 接收 username、password，返回 {token,user:{id,name,username,roles}}，后续使用 Authorization: Bearer <token>。
- 普通成功响应为业务 JSON 或 {data:业务 JSON}。列表返回 {items,total}，total 为过滤后、分页前总数。查询接收 page 从 1 起及 page_size，页面分页为 8，选择器分批读取最多 100 条一页。列表使用稳定排序。
- 错误返回 HTTP 4xx 或 5xx 与 {code,message}。message 是可安全呈现给当前用户的中文原因与处理建议。建议 ERR_LOGIN 对应 401，ERR_FORBIDDEN 对应 403，ERR_NOT_FOUND 对应 404，ERR_INVALID_ACTION、ERR_NOT_ALL_CONFIRMED、ERR_ACTIVE_BATCH 和 ERR_DUPLICATE 对应 409，ERR_REASON_REQUIRED、ERR_INCOMPLETE_SNAPSHOT 与字段校验对应 422。已登录的请求返回 401 时前端清会话。
- 跨源请求需允许前端 Origin、Authorization、Content-Type 与 GET/POST/PATCH/OPTIONS，下载响应可暴露 Content-Disposition。下载成功返回二进制和 RFC 5987 filename*，失败仍是 JSON。
- 状态取任务书九态。draft、pending_confirm、all_confirmed、pending_review、reviewing、objection、returned、withdrawn、archived。分工文档 §4.2 示例的 confirming 未单列为任务书状态，拟并入 pending_confirm。审核通过同一次操作归档。角色枚举为 admin、owner、author、editor、user，负责人也可以在批次作者名单中，以服务端返回的资格操作。
- 修改接口应在相应事务提交后返回，页面随即回读。C 校验论文所属研究所、对象权限、关联版本、冻结内容、状态、审计和并发条件。批次写入以 token 身份操作。
- 返回时间采用含时区的 ISO 8601。运行开始、结束的表单入参为用户本地 datetime-local，部署联调应明确业务时区（本组演示为 Asia/Shanghai）。编辑运行时可返回对应业务时区的无秒本地时间。

## 页面映射

| 页面与路由 | 方法及路径 | 输入及展示字段 | 失败提示示例 |
| --- | --- | --- | --- |
| 登录 /login | POST /login | username、password → token、user | 账号、密码错误或账号已停用 |
| 工作台 / | GET /todos、GET /batches | 当前用户待确认和可见批次，见 Batch | 加载失败，提供重试 |
| 组织 /organization | GET/POST /institutes、/people、/accounts，PATCH /{resource}/{id} | Institute、Person、Account | 账号重复、日期非法 |
| 论文 /papers | GET/POST /papers；GET /people、/institutes 供负责人和管理员的选项 | q、owner_id、author_id、status；Paper + status | 创建必填、查询加载失败 |
| 论文详情 /paper/:id | GET/PATCH /papers/{id}；GET /batches?paper_id=；POST /batches | Paper + can_edit、can_manage，作者关系、editor_ids、版本和运行 ID 多选 | 同一作者重复、已有活动批次、缺少必需版本 |
| 材料与版本，合入论文详情 | GET/POST /materials；GET /versions?material_id=；POST /versions；GET /versions/{id}/download | Material、Version；上传 multipart material_id、file、notes | 文件为空、服务端拒绝下载 |
| 审核看板 /batches 与作者确认 /batch/:id | GET /batches、GET /batches/{id}、POST /batches/{id}/{action} | q、status、paper_id；Batch；动作体 {reason}，异议与退回必填 | 尚有作者未确认、状态已变化、无权操作 |
| 实验登记，合入论文详情 | GET/POST /tasks、/runs；PATCH /tasks/{id}、/runs/{id} | 列表筛选 paper_id；Task、Run | 起止时间非法、版本类别不符 |
| 实验追溯 /experiments、/trace/:id | GET /runs、/catalog、/trace/{result_version_id} | Run + versions:Version[]；归档结果按 type=result 展示 | 结果未关联运行或无权限 |
| 材料共享 /sharing | GET /catalog、/requests；POST /requests；PATCH /requests/{id}；GET /versions/{id}/download | q；Catalog、Request；申请 {version_id,reason}，审批 {status,reason} | 已有待审申请、审批已完成、下载无权 |

## DTO 字段

| 对象 | 字段 |
| --- | --- |
| Institute | id, name, description, director |
| Person | id, name, number, affiliation, category（内部/外部）, contact, rank, joined_at, left_at, active |
| Account | id, username, person_id, roles, active, history[{actor,time,roles,active}]。password 仅入参 |
| Paper | id, institute_id, owner_id, owner（姓名）, title, abstract, keywords, direction, venue, publication_status, doi, visibility, authors, editor_ids；列表含 status，详情含 can_edit、can_manage |
| Author | person_id, name, affiliation, order, corresponding。写入时按 person_id 校验并由服务端确定人员信息 |
| Material | id, paper_id, name, type, visibility。type 为 paper、code、data、config、log、result、dictionary、figure、description |
| Version | id, material_id, version, filename, format, size（字节）, sha256, storage_key（逻辑标识）, uploader（姓名）, created_at, notes |
| Task | id, paper_id, name, purpose, method, metrics |
| Run | id, paper_id, task_id, name, code_version_id, data_version_id, config_version_id, log_version_id, result_version_id, parameters, environment, started_at, ended_at, status（running/completed/failed）, figure |
| Batch | id, paper_id, title, round, status, updated_at, confirmed_count, author_count, allowed_actions[], snapshot, confirmations[], reviews[], history[]。列表最少含 snapshot.authors 用于待确认名单 |
| Snapshot | paper:Paper, authors:Author[], versions:Version[], runs:Run[]。全部为发起时的冻结值 |
| Confirmation | person_id, status（pending/confirmed/objection）, time, reason |
| Event | action, actor（姓名）, time, reason。reviews 和 history 都是 Event 数组。发起动作记作 start |
| Catalog | Version + name（材料名称）, type, visibility, can_download。仅返回当前用户可发现的归档材料 |
| Request | id, version_id, filename, version, applicant_id, applicant（姓名）, reason, status（pending/approved/rejected）, created_at, reviewer, decided_at, decision_reason |

公开级别枚举为 public、institute、project、restricted。Batch 动作包括 confirm、unconfirm、object、submit、withdraw、accept、approve、return、remind。remind 用于未提交阶段记录催办，Mock 只记录操作事件。创建批次体为 {paper_id,version_ids,run_ids}。POST /batches 及批次动作可返回最新 Batch。论文详情页会并行读相关集合，用户无法查看某类子资源时，对已可查看论文的集合返回过滤后的空列表。服务端在其他对象或动作请求上按权限返回 403。

## 交接顺序

1. C 与 D 先核对登录、ID 类型、统一响应、列表分页以及状态与角色枚举，再校验工作台和论文列表。
2. 接入论文与版本上传、运行关联、批次冻结和 allowed_actions。A 的数据字典/状态机最终值及 B 的视图与存储过程由 C 映射到这一层。
3. 接入审批、受控下载和结果追溯。结果版本授权范围与运行中其他文件独立计算，追溯可返回已获准透露的版本标识，文件下载逐一鉴权。
4. E 参照演示步骤初始化测试数据，切换为 api 并复跑真实链路。并发和回滚使用真实服务和数据库记录单独验收。

## 注册审核接口

| 页面 | 方法及路径 | 字段及行为 |
| --- | --- | --- |
| 申请注册 /register | POST /registrations（公开） | username、real_name、password。成功后申请状态为 pending，可返回 201 或 202。 |
| 注册审批 /registrations | GET /registrations（管理员） | 可按 status 筛选。条目含 id、username、real_name、status、created_at、reviewer、decided_at、reason。 |
| 注册审批 /registrations | PATCH /registrations/{id}（管理员） | status 为 approved 或 rejected。拒绝时 reason 必填。通过时在同一事务内关联实名人员档案、创建并启用 user 角色账号、更新申请并记录审核人及时间。 |

账号名限 3–32 位英文字母、数字、点、下划线或连字符，按不区分大小写判重。真实姓名去空白后必填，最长 60 字符。密码 8–128 字符，以服务端密码哈希存储，列表与响应禁止返回密码或哈希。未审批申请禁止登录，后端可返回 ERR_REGISTRATION_PENDING（403）。重名或已处理返回 409。真实模式由 C 实现接口与权限校验。

## 多角色兼任

登录 user、Account 及其 history 支持 roles 数组。前端读取 roles，旧响应只有 role 时仍可读取。管理员新增或修改账号时提交 roles，C 应校验角色集合并记录变更。角色权限取并集，审批还应按主管研究所及批次状态校验。

论文维护依据 owner_id 或项目授权，作者确认依据当前快照作者关系。论文负责人只有兼任主管研究所管理员时，才有管理员审批权限。当前任务书未规定回避本人论文，演示按管理员权限、主管范围与批次状态提供操作。若小组另定回避规则，由 C 通过 allowed_actions 和业务校验实现。新注册账号默认只授予 user。


## Python 后端适配状态

D 已新增 python-api.js，对当前 C 交付提供本地适配。启动命令为 node 03_frontend/serve.cjs --python。普通 mock 和原 API 草案模式仍可用。Python 模式使用 C 的登录与本机身份头、人员及论文接口、按论文读取批次、确认与审核动作、结果追溯和版本授权。具体启动及限制见前端 README 的「接成员 C 的 Python 后端」。A/B MySQL 的合并和 C 的公网认证应独立验收。
