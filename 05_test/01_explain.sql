-- MySQL 8.0.16+，在装载真实规模数据后由 E 保存实际输出，不能将此注释视为实测结果。
EXPLAIN FORMAT=JSON
SELECT ba.batch_id,ba.batch_author_id,ac.status
FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
WHERE ba.person_id=4;
-- 预期候选 idx_author_person(person_id,batch_id) 以 person_id 等值定位待办；
-- ac 主键等值连接通常 eq_ref。小表可能全扫，应解释成本选择而非编造提速。
EXPLAIN FORMAT=JSON
SELECT er.run_id,ri.input_role,ri.version_id
FROM experiment_result er JOIN experiment_run_input ri ON ri.run_id=er.run_id
WHERE er.result_version_id=206;
-- uk_result_version 唯一定位结果；ri 主键左前缀 run_id 支持 ref 连接，版本表再按 PK 追溯。
-- E 记录 possible_keys/key/access_type/rows/filtered，比较加索引前后，保留 MySQL 版本与数据量。
