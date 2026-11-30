# database
database system work
大家可以自己把自己的部分传上来就行，然后我们看看（应该是跑不通的吧QAQ）


## B 数据库编程交付

- [交付说明与 A/C 对接约定](01_database/B角色交付说明.txt)
- [汇交总览视图与三类查询](01_database/04_queries.sql)、[提交审核及作者操作过程](01_database/05_procedures.sql)、[三类关键变更审计](01_database/06_triggers.sql)
- [报告第 5 章](06_report/第5章_数据库编程_B.docx)
- [自动验收](05_test/run_checks.py)、[实际检查记录](05_test/本次检查记录.txt)、[执行计划与分析](05_test/实际执行计划与分析.txt)

SQL 目标为 MySQL 8.0.16+，需与 A 的正式结构对齐后按 01—06 顺序安装。
独立测试夹具位于 `01_database/联调夹具/`，不替代正式建表脚本。

```powershell
python -m pip install PyMySQL
python 05_test/run_checks.py --host 127.0.0.1 --port 3306 --user root
```

2026 年 11 月 24 日在隔离 MySQL 8.0.46 实例中完成 31 项断言；本次提交只调整文件位置，保留原始执行证据。全组服务端、前端和正式结构的集成回归另行开展。
