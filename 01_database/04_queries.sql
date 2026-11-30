-- MySQL 8.0.16+ / InnoDB / utf8mb4。依赖字段见联调夹具，不执行建库。
SET NAMES utf8mb4;

-- B1：先按批次聚合作者，再连接批次，避免材料×作者的连接扇出。
-- current_batch_id 是当前轮次指针，不能以最大状态或最近审核时间推断。
CREATE OR REPLACE VIEW v_batch_overview AS
SELECT p.paper_id, p.institute_id, p.title, b.batch_id AS current_batch_id,
       b.batch_no, COALESCE(s.confirmed_count,0) AS confirmed_count,
       COALESCE(s.author_total,0) AS author_total, b.status AS review_status,
       GREATEST(b.updated_at,COALESCE(s.confirmation_updated_at,b.updated_at)) AS last_updated_at
FROM paper p
JOIN submission_batch b ON b.batch_id=p.current_batch_id AND b.paper_id=p.paper_id
LEFT JOIN (
    SELECT ba.batch_id, COUNT(*) AS author_total,
           SUM(CASE WHEN ac.status='confirmed' THEN 1 ELSE 0 END) AS confirmed_count,
           MAX(ac.updated_at) AS confirmation_updated_at
    FROM batch_author ba
    LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
    GROUP BY ba.batch_id
) s ON s.batch_id=b.batch_id;

-- B2-1 作者确认明细：LEFT JOIN 保留尚无确认记录的作者，身份来自冻结名单。
SET @batch_id=101;
SELECT b.batch_id,b.batch_no,ba.person_id,ba.author_name,ba.author_order,
       COALESCE(ac.status,'unconfirmed') AS confirmation_status,
       ac.confirmed_at,ac.operated_at,ac.opinion
FROM submission_batch b JOIN batch_author ba ON ba.batch_id=b.batch_id
LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
WHERE b.batch_id=@batch_id ORDER BY ba.author_order;

-- B2-2 研究所未完成确认论文：仅计当前仍在确认阶段的批次；空名单也属于异常待处理。
-- EXISTS 使用快照名单判断，不以项目当前作者替代；已退回/归档等历史批次不混入待办。
SET @institute_id=1;
SELECT v.*, COUNT(*) OVER(PARTITION BY v.institute_id) AS incomplete_paper_count
FROM v_batch_overview v
WHERE v.institute_id=@institute_id
  AND v.review_status IN ('pending_confirm','all_confirmed')
  AND (v.author_total=0 OR EXISTS (
      SELECT 1 FROM batch_author ba
      LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
      WHERE ba.batch_id=v.current_batch_id
        AND (ac.status IS NULL OR ac.status<>'confirmed')
  )) ORDER BY v.last_updated_at DESC,v.paper_id;

-- B2-3 结果反向追溯：每行表示某结果运行的一项实际输入。多个数据/代码输入不会丢失。
-- 按不可变 version_id 连接，绝不使用 MAX(version_no)；参数环境存储在运行记录中并冻结。
SET @result_version_id=206;
SELECT er.result_id, er.figure_label,r.run_id,r.batch_id,r.parameters,r.environment,
       r.started_at,r.finished_at,r.run_status,ri.input_role,
       iv.version_id AS input_version_id,iv.version_no AS input_version_no,
       iv.file_name AS input_file,iv.sha256 AS input_sha256,iv.storage_key AS input_storage_key,
       lv.version_id AS log_version_id,lv.version_no AS log_version_no,lv.file_name AS log_file,
       cv.version_id AS config_version_id,cv.file_name AS config_file,
       rv.version_id AS result_version_id,rv.version_no AS result_version_no,rv.file_name AS result_file
FROM experiment_result er
JOIN experiment_run r ON r.run_id=er.run_id
JOIN experiment_run_input ri ON ri.run_id=r.run_id
JOIN material_version iv ON iv.version_id=ri.version_id
JOIN material_version lv ON lv.version_id=r.log_version_id
JOIN material_version cv ON cv.version_id=r.config_version_id
JOIN material_version rv ON rv.version_id=er.result_version_id
WHERE er.result_version_id=@result_version_id ORDER BY er.result_id,ri.input_role,iv.version_id;
