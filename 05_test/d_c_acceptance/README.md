# D+C 联调验收脚本

本目录只新增测试脚本，不修改 C 的代码或数据库结构。针对分支本次导入的 **C 原始 FastAPI / SQLite 交付**，已在它的本机一次性实例验证。此处结果不代表 A/B/C/D 已完成共享 MySQL 联调。建议 Node.js 20+。只允许本机 HTTP 回环地址，不跟随重定向。不得把本地演示身份头当作生产认证。

## 启动

1. 用 C 的原版交付包启动一次性测试实例（使用测试库和合成数据，不使用原库）。
2. 在仓库根目录执行 `node 03_frontend/serve.cjs --python`，让测试同时经过 D 的本地转发层。
3. 本目录不负责把 D mock 或 B MySQL 夹具写入 C 的 SQLite；先可以用 [C 测试数据生成器](../d_dataset/README.md#3-用成员-c-原样代码跑丰富数据sqlite) 自动准备测试论文与批次，也可以用 C 原生接口手动准备。两套数据的主键、表结构和授权模型不能混用。

## 验收 3/4 拦截与 4/4 送审（会写入一次性测试批次）

在当前终端设置 `YANDANG_OWNER_USER`、`YANDANG_OWNER_PASSWORD`、`YANDANG_LAST_AUTHOR_USER`、`YANDANG_LAST_AUTHOR_PASSWORD`。使用两个不同的测试账号：论文负责人和唯一未确认的作者。

```powershell
node 05_test/d_c_acceptance/submit-boundary.cjs --batch-id 1 --confirm-test-write
```

替换实际批次编号。通过标准：3/4 的送审被服务端拒绝且状态不变；作者确认后为 4/4；负责人送审成功；两个账号重新读取同一批次都看到待审核。若中途出错，先查看状态，不能对同一批次直接重跑。该脚本不对 C 的审计表作猜测，审计记录须在实际测试库按其结构另行核对。

## 读压力测试（测试账号；无业务写入）

设置 `YANDANG_C_USER` 与 `YANDANG_C_PASSWORD`，填入该账号能访问的论文和批次编号。编号可省略；不填编号时只测论文列表、个人待办。

```powershell
node 05_test/d_c_acceptance/stress-read.cjs --paper-id 1 --batch-id 1 --concurrency 8 --requests 240
node 05_test/d_c_acceptance/stress-read.cjs --paper-id 1 --batch-id 1 --concurrency 32 --requests 5000
```

先小后大；压测前会预检各路由。结果包括样本数、失败分类、吞吐量及成功请求的 P50/P95/P99；错误不会被算作更快的成功响应。出现错误时退出码非零。用空库跑通只证明接口通，用大数据和正式评测环境重新测才有项目性能结论。此脚本不发并发写入；不同人员同时确认、重复提交等冲突应在一次性实例单独验收。

## 验证测试脚本本身

```powershell
node --test 05_test/d_c_acceptance/runner.test.cjs
```

这是本地接口替身的自校验，不代表对真实 C 的测试结果。

## 并发写：同一批次的送审与撤回确认

只在一次性测试库使用。批次开始时必须是「已全确认」，第二个测试账号必须是已确认的作者。功能夹具可从 `fixture-manifest.json` 的 `case.submit` 找到账号及批次；新生成夹具在 3/4 状态，先以最后一位作者正常确认，但不要送审。不要先跑本目录的边界脚本，因为它会真正送审。

```powershell
node 05_test/d_c_acceptance/race-submit.cjs --batch-id 2 --concurrency 32 --confirm-test-write
```

请求一半由负责人送审，一半由作者撤回自己的确认。恰有一个成功，其余应为已知的 HTTP 409 状态冲突，两个账号对最终状态的读回必须一致。送审胜出则为待审核；撤回胜出则为待确认并少一人。每次复测需用新生成的测试库或另一条已准备好的批次。

见 [C 第七节验收矩阵](C验收矩阵.md) 和 [实测结果](verified-results.json)。

实测时，功能样本 32 并发、5,000 次混合读取全部成功。极端数据（1,000 篇论文、7,992 批次、71,937 版本、511,488 条确认）64 并发、5,000 次混合读取全部成功，但整体 P95 约 7.48 秒，论文列表 P95 约 7.81 秒。慢不等于失败，也不能把这组结果当成上线标准。若组内继续优化，优先让 C 的论文列表支持服务端分页，避免一次返回所有论文。本次未改 C。64 个同批次写请求实测 1 成功、63 个预期 409 冲突，SQLite 操作日志只有 1 条胜出动作。
