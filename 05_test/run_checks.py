"""MySQL 8.0 独立验收。python run_checks.py --host 127.0.0.1 --user root
仅创建带随机后缀的隔离测试库，不连接或清空现有业务库；密码交互输入。
依赖 PyMySQL；完成后保留隔离库及 JSON 证据供 E 复核。
"""
import argparse
import getpass
import json
import os
import secrets
import threading
import time
from pathlib import Path
import pymysql

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--host', default='127.0.0.1')
parser.add_argument('--port', type=int, default=3306)
parser.add_argument('--user', default='root')
args = parser.parse_args()
cfg = dict(host=args.host, port=args.port, user=args.user,
           password=os.environ.get('B_TEST_PASSWORD') or getpass.getpass('MySQL password: '),
           charset='utf8mb4', autocommit=True)
db = 'b_test_' + secrets.token_hex(6)
conn = pymysql.connect(**cfg)
with conn.cursor() as c:
    c.execute('SELECT VERSION()')
    version = c.fetchone()[0]
    if not version.startswith('8.0.'):
        raise RuntimeError('本脚本验收目标为 MySQL 8.0，实际为 ' + version)
    c.execute(f'CREATE DATABASE `{db}` CHARACTER SET utf8mb4')
conn.select_db(db)
cfg['database'] = db
evidence = {'mysql_version': version, 'database': db, 'checks': []}

def execute(sql, params=None, cx=conn):
    with cx.cursor() as c:
        c.execute(sql, params)
        rows = c.fetchall()
        while c.nextset():
            pass
        return rows

def source(path):
    delimiter, statement = ';', []
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        if line.strip().startswith('--') or not line.strip():
            continue
        if line.upper().startswith('DELIMITER '):
            delimiter = line.split()[1]
            continue
        statement.append(line)
        if line.rstrip().endswith(delimiter):
            sql = '\n'.join(statement).rstrip()[:-len(delimiter)]
            execute(sql)
            statement = []
    if statement:
        raise ValueError('语句未终止: ' + str(path))

def proc(name, *values, cx=conn):
    placeholders = ','.join(['%s'] * len(values))
    execute(f'CALL {name}({placeholders},@code,@message)', values, cx=cx)
    return execute('SELECT @code,@message', cx=cx)[0]

def check(name, actual, expected):
    evidence['checks'].append(dict(name=name, actual=actual, expected=expected, passed=actual == expected))
    if actual != expected:
        raise AssertionError(f'{name}: {actual!r} != {expected!r}')

def status():
    return execute('SELECT status FROM submission_batch WHERE batch_id=101')[0][0]

try:
    source(ROOT/'01_database/联调夹具/01_fixture_schema.sql')
    source(ROOT/'01_database/联调夹具/02_fixture_index.sql')
    for _ in range(2):
        for file in ['04_queries.sql','05_procedures.sql','06_triggers.sql']:
            source(ROOT/'01_database'/file)
    source(ROOT/'01_database/联调夹具/03_fixture_data.sql')
    check('视图 3/4 且不受六份材料影响', execute('SELECT confirmed_count,author_total FROM v_batch_overview')[0], (3,4))
    check('确认明细保留全部四位作者', execute('SELECT COUNT(*) FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id WHERE ba.batch_id=101')[0][0], 4)
    check('未完成确认论文非空', execute("SELECT COUNT(*) FROM v_batch_overview v WHERE v.institute_id=1 AND v.review_status IN ('pending_confirm','all_confirmed') AND (v.author_total=0 OR EXISTS(SELECT 1 FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id WHERE ba.batch_id=v.current_batch_id AND (ac.status IS NULL OR ac.status<>'confirmed')))")[0][0], 1)
    check('实验追溯代码与数据非空', execute('SELECT ri.input_role,iv.version_id FROM experiment_result er JOIN experiment_run r ON r.run_id=er.run_id JOIN experiment_run_input ri ON ri.run_id=r.run_id JOIN material_version iv ON iv.version_id=ri.version_id JOIN material_version lv ON lv.version_id=r.log_version_id JOIN material_version cv ON cv.version_id=r.config_version_id WHERE er.result_version_id=206 ORDER BY ri.input_role'), (('code',202),('data',203)))
    check('初始确认触发器三条审计', execute("SELECT COUNT(*) FROM operation_log WHERE action_type='author_confirmation'")[0][0], 3)
    check('三人确认不能提交', proc('sp_submit_batch',101,1)[0], 'ERR_NOT_ALL_CONFIRMED')
    check('失败不改变状态', status(), 'pending_confirm')
    check('非作者不能确认', proc('sp_author_action',101,6,'confirm',None)[0], 'ERR_FORBIDDEN')
    check('非负责人不能提交', proc('sp_submit_batch',101,2)[0], 'ERR_FORBIDDEN')
    check('异议不能为空', proc('sp_author_action',101,4,'object',' ')[0], 'ERR_OPINION_REQUIRED')
    check('第四人确认', proc('sp_author_action',101,4,'confirm',None)[0], 'OK')
    check('全员确认状态', status(), 'all_confirmed')
    log_count = execute('SELECT COUNT(*) FROM operation_log')[0][0]
    check('重复确认幂等', proc('sp_author_action',101,4,'confirm',None)[0], 'OK_NO_CHANGE')
    check('重复确认不增加审计', execute('SELECT COUNT(*) FROM operation_log')[0][0], log_count)
    # 临时故障注入仅在此随机测试库创建；阻断提交日志，检查状态原子回滚。
    execute("""CREATE TRIGGER test_reject_submit BEFORE INSERT ON operation_log FOR EACH ROW
        BEGIN IF NEW.action_type='submit_review' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected audit failure'; END IF; END""")
    check('日志失败返回数据库错误', proc('sp_submit_batch',101,1)[0], 'ERR_DB')
    check('日志失败回滚状态', status(), 'all_confirmed')
    check('日志失败无提交残留', execute("SELECT COUNT(*) FROM operation_log WHERE action_type='submit_review'")[0][0], 0)
    execute('DROP TRIGGER test_reject_submit')
    # 空作者名单单独批次，临时挂为当前；最后恢复。
    execute("INSERT INTO submission_batch(batch_id,paper_id,batch_no,owner_person_id_snapshot,status) VALUES(102,1,2,1,'all_confirmed')")
    execute('UPDATE paper SET current_batch_id=102 WHERE paper_id=1')
    check('空名单不能通过', proc('sp_submit_batch',102,1)[0], 'ERR_NOT_ALL_CONFIRMED')
    execute('UPDATE paper SET current_batch_id=101 WHERE paper_id=1')
    # 确定性并发：赢家先锁批次，输家在独立连接内进入真实过程并等待。
    # 赢家的 DML 与过程一致，故障窗口通过 Event 控制；两种顺序都验证。
    def race(winner):
        a, b = pymysql.connect(**cfg), pymysql.connect(**cfg)
        result, entered = {}, threading.Event()
        a.begin()
        execute('SELECT status FROM submission_batch WHERE batch_id=101 FOR UPDATE', cx=a)
        def loser():
            try:
                entered.set()
                if winner == 'submit':
                    result['response'] = proc('sp_author_action',101,4,'withdraw',None,cx=b)[0]
                else:
                    result['response'] = proc('sp_submit_batch',101,1,cx=b)[0]
            except Exception as exc:
                result['exception'] = repr(exc)
        t = threading.Thread(target=loser)
        t.start()
        try:
            entered.wait(5)
            time.sleep(0.5)
            check(winner+' 输家等待行锁', t.is_alive(), True)
            if winner == 'submit':
                execute("UPDATE submission_batch SET status='pending_review',submitted_at=NOW(6),updated_at=NOW(6) WHERE batch_id=101", cx=a)
                execute("INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary) VALUES(1,'submission_batch',101,'submit_review',NOW(6),JSON_OBJECT('test','concurrent winner'))", cx=a)
            else:
                execute("UPDATE author_confirmation SET status='withdrawn',confirmed_at=NULL,operator_id=4,operated_at=NOW(6),updated_at=NOW(6) WHERE batch_author_id=1004", cx=a)
                execute("UPDATE submission_batch SET status='pending_confirm',updated_at=NOW(6) WHERE batch_id=101", cx=a)
            a.commit()
            t.join(15)
            check(winner+' 输家结束', t.is_alive(), False)
            check(winner+' 输家返回', result.get('response'), 'ERR_INVALID_STATE' if winner=='submit' else 'ERR_NOT_ALL_CONFIRMED')
        finally:
            a.rollback(); t.join(15); a.close(); b.close()
    race('withdraw')
    check('撤回优先后确认', proc('sp_author_action',101,4,'confirm',None)[0], 'OK')
    race('submit')
    check('提交优先最终状态', status(), 'pending_review')
    check('重复提交被拒绝', proc('sp_submit_batch',101,1)[0], 'ERR_ALREADY_SUBMITTED')
    check('提交日志唯一', execute("SELECT COUNT(*) FROM operation_log WHERE action_type='submit_review' AND object_id=101")[0][0], 1)
    # 版本新增审计和旧版本追溯。
    execute("INSERT INTO material_version(version_id,material_id,version_no,file_name,sha256,storage_key,uploaded_by) VALUES(207,2,2,'code_v2.txt',REPEAT('7',64),'1/2/v2',1)")
    check('新版审计一次',execute("SELECT COUNT(*) FROM operation_log WHERE object_type='material_version' AND object_id=207")[0][0],1)
    check('实验仍引用旧代码',execute("SELECT version_id FROM experiment_run_input WHERE run_id=301 AND input_role='code'")[0][0],202)
    # 模拟 C 在管理员认证成功后锁批次、受理、写结论与归档；B 验证结论审计。
    conn.begin()
    execute('SELECT status FROM submission_batch WHERE batch_id=101 FOR UPDATE')
    execute("UPDATE submission_batch SET status='reviewing' WHERE batch_id=101")
    execute("INSERT INTO admin_review(batch_id,reviewer_id,decision,opinion) VALUES(101,5,'approved','材料齐全')")
    execute("UPDATE submission_batch SET status='archived',updated_at=NOW(6) WHERE batch_id=101")
    conn.commit()
    check('审核审计一次', execute("SELECT COUNT(*) FROM operation_log WHERE action_type='review_decision'")[0][0], 1)
    # 保存真实执行计划，不对优化器选择预先作通过断言。
    evidence['explain'] = execute('EXPLAIN FORMAT=JSON SELECT ba.batch_id,ac.status FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id WHERE ba.person_id=4')[0][0]
    evidence['explain_trace'] = execute('EXPLAIN FORMAT=JSON SELECT er.run_id,ri.input_role,ri.version_id FROM experiment_result er JOIN experiment_run_input ri ON ri.run_id=er.run_id WHERE er.result_version_id=206')[0][0]
    evidence['result'] = 'PASS'
except Exception as exc:
    conn.rollback()
    evidence['result'] = 'FAIL'
    evidence['error'] = repr(exc)
    raise
finally:
    target = Path(__file__).with_name('execution_'+db+'.json')
    target.write_text(json.dumps(evidence, ensure_ascii=False, indent=2, default=str), encoding='utf-8')
    print('Evidence:',target,'Database:',db)
    conn.close()
