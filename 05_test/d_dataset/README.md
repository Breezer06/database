# 研档 · 成员 D 功能数据与压力测试包

所有记录均为合成数据，包含可重复生成器、可直接使用的功能样本、场景矩阵、校验/压测和隔离 MySQL 投影。此目录不修改 C 后端、A/B 数据库文件或 E 的截图；不会访问组内的线上库。覆盖依据是仓库的 `03_frontend/API.md`、`03_frontend/README.md` 和 B 的隔离夹具说明。**原始任务书未随仓库发布**。C 路径另使用用户补传的原始 C 压缩包；覆盖可见任务约定及九态，但不宣称题目未见条款、所有 C 接口或最终共享 MySQL 已全部通过。

## 1. 功能样本：开箱即用

从仓库根目录，Node.js 18+：

```powershell
node 05_test/d_dataset/verify.cjs 05_test/d_dataset/functional.json --mock --bench 5
```

- [functional.json](functional.json) 内有 `meta` 和 `state`。包含 3 个研究所、13 人/账号、12 篇论文、108 项材料、109 个材料版本、12 项任务/运行、11 个批次、4 条共享申请、3 条注册申请。材料正文和 SHA-256 一并保留（非空且可下载），文件为合成样例。
- [coverage.csv](coverage.csv) 是按需求拆出的场景、目标和预期。表中“Mock 自动”可直接复跑；“真实待验”需要正式数据模型或单独 C 实测，不能把 Mock 当作 C 的验收。按 C 实际源码复跑的检查另列在第 3 节。基线结果见 [functional-results.json](functional-results.json)。
- 九态：草稿、待确认、已全确认、待审核、审核中、异议、退回、撤回、归档。材料九类：论文、代码、数据、配置、日志、结果、字典、图表、说明。另含运行成功/失败/进行中、四档可见性、账号停用、多角色、三种注册状态和共享申请状态、归档 V2 授权不连带 V1、外部作者、无作者、长中文/Unicode 等。
- 常用账号 `owner`（负责人兼作者）、`external`（最后一位作者）、`admin`（管理员）、`reader`（已获 V2 权限）、`reader2`（申请待审）、`editor`（维护员）密码均为 `demo123`。注册情景的 `registered` 和待审申请 `pending.test` 测试密码是 `fixture2026!`，待审账号应在批准后才能登录。凭据只服务于合成 Mock。
- 展示起点：`p2-b1` 是 3/4 确认；`p9-b1` 已归档，数据 V2 已授权给 `reader`，V1 仍无权下载，V2 实验结果可追溯到数据、运行环境、参数等。带动作的负例在自动验证中产生，不污染结构有效的功能 JSON。

### 用浏览器查看和复验（可选）

项目根目录可用 Playwright 为前提：如没有，在隔离开发环境安装 `npm install --no-save --package-lock=false playwright`，再 `npx playwright install chromium`。不要把测试依赖或临时锁文件提交给组员。若浏览器已装在别处，可令 `BROWSER_EXE` 指向其可执行文件。

```powershell
node 05_test/d_dataset/browser.cjs
node 05_test/d_dataset/browser.cjs --show
```

第一条用仓库前端实际入口验证 3/4 无送审按钮、4/4、送审/退回、授权下载和结果追溯。第二条打开隔离页面供手工查看；用上表用户名、密码从「登录平台」进入，不用内置的「进入演示」快捷角色。脚本只在随机的本机端口启动 Mock 前端，将功能样本放进新浏览器上下文；不会改正常浏览器的本地数据。不要点「重置演示」，否则会改回仓库的内置示例；关闭窗口后重新运行即可恢复本夹具。

## 2. 批量和极端规模

```powershell
node 05_test/d_dataset/build.cjs --profile small --out d-small.json
node 05_test/d_dataset/verify.cjs d-small.json --bench 10
node 05_test/d_dataset/build.cjs --profile extreme --out d-extreme.json
node 05_test/d_dataset/verify.cjs d-extreme.json --bench 3
```

| 档位 | 论文 | 每批作者上限 | 每论文轮次上限 | 用途 |
| --- | ---: | ---: | ---: | --- |
| functional | 12 | 4 | 1 | 交互与分支验收 |
| small | 50 | 8 | 2 | 快速分页、筛选回归 |
| medium | 250 | 16 | 4 | 常规批量和历史轮次 |
| extreme | 1,000 | 64 | 8 | 7,992 批次、71,937 版本，宽作者名单和深分页 |

可用 `--seed`、`--papers`、`--authors`、`--rounds` 自订。生成器对同一参数产生相同 JSON，不覆盖已有文件。为了保留全部状态，论文至少 12，作者至少 4；批次数×作者数上限 600,000。始终保留一篇无作者、无批次论文；历史轮次均为终态。只有 `functional` 建议加载到浏览器。极端档约 289 MB，离线运行时峰值 RSS 实测约 2.4 GiB，建议预留至少 4 GiB 可用内存及数百 MB 文件空间；不要把极端档塞进浏览器的 localStorage。

`--bench` 在单个 Node 进程中复用真实 `mock.js`，运行首/末页、状态筛选、标题检索、结果追溯并检查响应；按组输出 p50、p95、最大耗时、失败以及内存峰值。它反映 Mock 反序列化、筛选与切页的开销，不是 C API 吞吐量、MySQL 事务并发，也不是上线 SLO。三次采样的极端报告见 [extreme-results.json](extreme-results.json)，仅用于发现量级，不是稳态分位数。功能验证包含 0 字节、2,000,000 字节、2,000,001 字节的运行时文件输入；2 MB 是当前 Mock 上限，不是 C 的上限。

## 3. 用成员 C 原样代码跑丰富数据（SQLite）

把 C 的原始压缩包解压，定位到含 `app/db.py` 的 `02_backend` 目录。Python 3.10+；这些命令用 Windows PowerShell 举例，路径按你实际解压位置改：

```powershell
python -m pip install -r "C:/路径/02_backend/requirements.txt"
python 05_test/d_dataset/c_seed.py --backend "C:/路径/02_backend" --out "./d-c-test-functional"
python 05_test/d_dataset/c_seed_smoke.py --backend "C:/路径/02_backend"
```

- `c_seed.py` 从原始 `app/db.py` 读取 SQLite 结构定义，**另建一个不存在的新目录**，复制 C 的应用代码和依赖清单，生成 `data/mock.db` 与 `storage/` 里的实际文件；不会写入 C 源目录、覆盖已有数据库、或把 C 源码纳入本提交。校验 SQLite 外键、行状态一致性和每个文件的原始 SHA-256。失败只清理本次新建的输出目录。
- 在新目录运行 `python -m uvicorn app.main:app --host 127.0.0.1 --port 8848`，再从仓库根运行 `node 03_frontend/serve.cjs --python`，按本机前端页面登录。C 原包的请求身份只用于本机验收，不能据此公开部署。数据库中的账号是合成账号；不要用于组内真实环境或线上服务。
- `fixture-manifest.json` 记录具体编号。功能默认例：论文 2 / 批次 2 为 3/4（`owner`、最后作者 `external`、本所管理员 `otheradmin`）；论文 9 / 批次 9 已归档（所 3，管理员 `dual`），`reader` 可下载 V2、V1 拒绝，`reader2` 对 V2 的申请待审批。所有常规账号用 `demo123`。
- [c-fixture-report.json](c-fixture-report.json) 是功能 SQLite 导入证据。[c-fixture-smoke.json](c-fixture-smoke.json) 是独立的 C 原样服务 HTTP 回归：12 项通过，包含 3/4 拒绝、4/4 送审、跨所审批 403、正确管理员退回、第二轮归档与第一轮快照保留、仅授权 V2 且 SHA 验证、共享审批、结果追溯及 SQLite 审计核对。**不等同于 C 的所有业务校验均已验证。** C 源码定义了注册表，但补传版本没有注册 HTTP 路由；注册三态的数据只可从该表和 Mock 查验。C 无独立的版本级 `project` 取值，投影在论文为项目范围时用 inherit，否则保守按指定授权处理，不扩大下载权限。
- 批量 C 样本复用第二节生成的 JSON：再加 `--fixture ./d-extreme.json --out ./d-c-test-extreme`。[c-extreme-report.json](c-extreme-report.json) 是实测 SQLite 导入报告：1,000 篇论文、7,992 批次、71,937 个版本文件、511,488 条确认记录，完整性和外键均通过。导入读写和 SQLite 完整性检查并非数据库并发结论；大量小文件的磁盘实际占用高于内容大小，请至少再预留约 1 GB 磁盘。
- 输出目录包含合成数据和 C 的代码副本，**不要提交 Git**。测试结束可关停本机服务，并只清理你指定的测试输出目录。

对照 C 附带的 `docs/接口与场景对照.md`：第七节 6 个主流程的录入准备有现成基础数据，批次进度、受理、退回、新轮归档、共享和追溯可直接复跑。7 个异常场景中的不足确认、名单冻结、非作者/重复确认及授权边界由上述 HTTP 回归覆盖；并发先后及中途失败回滚需要组包内 C 专项测试或另跑端到端压力脚本，不计入这 12 项。

## 4. MySQL：仅 B 的结构投影，非 A/C 生产种子

`b_fixture_sql.cjs` 接收任一已生成 JSON，把六类核心材料、批次、作者、确认、运行输入及结果投影到 `feat-b` 的隔离 Schema。以 MySQL 8.0.16+ 客户端执行；**不要在运营数据库或组内共用库运行**。沿用 B 的只读结构/索引，不改变组员文件。操作（示例库名请换成唯一后缀）：

1. 在自己的隔离 MySQL 实例创建**全新空库** `CREATE DATABASE d_fixture_course06 CHARACTER SET utf8mb4;`。使用命令行客户端时不使用 `--force`。
2. 从 `feat-b` 取 `01_database/联调夹具/01_fixture_schema.sql`、`02_fixture_index.sql` 安装到该库。如需验证 B 对象的触发器审计和查询，再按顺序安装同分支 `01_database/04_queries.sql`、`05_procedures.sql`、`06_triggers.sql`；**不要再执行 B 的 03 夹具数据脚本**，新数据替代它在本测试库中的种子用途。
3. 生成 `node 05_test/d_dataset/b_fixture_sql.cjs 05_test/d_dataset/functional.json d_fixture_course06 d-course06.sql`。用 MySQL 客户端仅在本地隔离实例导入生成文件；文件有事务及目标库声明，不包含删库、清表或关闭外键操作。Linux 可 `mysql -h 127.0.0.1 -u <测试账号> -p < d-course06.sql`；Windows PowerShell 可在 MySQL 客户端中用 `SOURCE C:/完整路径/d-course06.sql`。不要把极端档产生的大文件提交 Git。
4. 附带可直接使用的 [b-functional.sql](b-functional.sql) 固定目标库为 `d_fixture_dec06`；若要用其他库名，请按第 3 步生成，不要把这份 SQL 导入已有库。功能投影已在本机隔离 MySQL 8.0.46 上用 B 的原始 01/02 结构与索引实际导入并核对行数。功能样本预期 12 篇论文、11 批次、44 位批次作者（含重复出现的同一成员）、72 个核心材料、73 个核心版本、11 个结果。安装 B 触发器后可查询 `operation_log`；触发器从**本次成功导入**生成审计，时间不是历史业务重放。B Schema 不包含账号注册、共享授权、字典/图表/说明类型，仍由功能 JSON 与未来 C/A 正式验收覆盖。

真实库的极端验证还应记录：3/4 操作与最后确认并发、重复确认/撤回与管理员同时受理、同一受限版本审批竞态、长分页/大量关联下的 p95 与错误率、数据库锁等待/死锁和全事务回滚。先核对 C 的身份、权限、字段和版本快照约定，再在一次性的私有测试库中运行。**不要拿公开 GitHub Pages 或组内共享数据库做压测。**
