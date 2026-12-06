# 研档前端交付：测试数据总览

## 两条入口，适合两类展示

在 Git 的 `d-c-integration` 分支项目根目录打开 PowerShell，Node.js 20 或以上：

```powershell
node 03_frontend/serve.cjs --dataset
```

打开 **http://127.0.0.1:4173/dataset**。它不是预先截图，也不是服务器端假造的几个列表：实际读取已提交的 `05_test/d_dataset/functional.json`。

- **只读总览**：11 类、300 条顶层记录均可访问。包含研究所、人员、账号和角色、论文及作者、材料、109 个材料版本、实验任务、运行与结果、九种批次和冻结快照、共享申请、注册申请。点击编号逐层展开作者确认、审核意见、历史和实际版本信息；支持筛选、查找和跳页。合成文件可下载，核对 SHA-256。凭据和口令字段不出现在总览中。
- **测试场景 / 实测报告**：51 项场景可检索，含不该写入业务表的负例和边界；6 份实测报告分别标注 Mock、C / SQLite 验收及压力结果。报告是过去实测，不代表现场已重跑。
- **交互业务演示**：点击「进入功能数据业务演示」，从同一份功能样本启动浏览器隔离的 Mock 工作台。可切换负责人、外部作者、管理员、数据使用者，按 D 原页面演示真实角色限制对应的模拟流程；如要恢复初始 3/4 进度，点「恢复原始测试数据」。不会覆盖普通演示的本地数据。只读总览始终显示原始样本，不会把刚才的模拟演示改动写回原始 JSON。
- **真实 C**：要展示实际服务端验证，按 [C 数据投影说明](../d_dataset/README.md#3-用成员-c-原样代码跑丰富数据sqlite) 初始化，再用 `--python` 从另一个端口启动 D。真实 C 不暴露的功能（例如注册审批）在总览和 Mock 中可展示，不能当作真实 C 已实现。

## 展示极端档

在另一个终端生成数据（文件约 289 MB，建议预留至少 4 GiB 可用内存），使用不同端口：

```powershell
node 05_test/d_dataset/build.cjs --profile extreme --out d-extreme.json
$env:PORT = "4174"
node 03_frontend/serve.cjs --dataset-file=d-extreme.json
```

打开 http://127.0.0.1:4174/dataset。可查看所有类别，按条件检索并跳到实际最后一页；每页最多 30 条、大样本只读，不把 289 MB 数据塞进浏览器 storage。仅供本机合成数据演示，不读取线上或组内共用库，不部署到 GitHub Pages。测试服务器进程结束后可删除生成的极端 JSON。

## 验收命令

```powershell
node 05_test/d_dataset_gallery/check.cjs
node 05_test/d_dataset_gallery/check.cjs --browser
node 05_test/d_dataset_gallery/check.cjs --browser --file=d-extreme.json
```

带 `--browser` 时需要 Playwright 和 Chromium（可用 `BROWSER_EXE` 指定已安装浏览器）；无浏览器时仍可跑接口、记录完整性和文件校验。功能档校验所有记录 ID 和每个合成文件 SHA-256；极端档校验各分类首尾页并在真实浏览器跳到材料版本最后一页。浏览器另覆盖 11 类入口、快照详情、场景检索、报告、窄屏与功能档进入工作台、恢复原始进度。
