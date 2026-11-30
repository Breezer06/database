-- MySQL 8.0.16+。审计表必须为 InnoDB；触发器失败时业务语句一起失败。
-- 操作人取业务行中的人员 ID，不取 CURRENT_USER()（该值只是数据库服务账号）。
SET NAMES utf8mb4;
DROP TRIGGER IF EXISTS trg_confirmation_insert_audit;
DROP TRIGGER IF EXISTS trg_confirmation_update_audit;
DROP TRIGGER IF EXISTS trg_version_insert_audit;
DROP TRIGGER IF EXISTS trg_review_insert_audit;
DELIMITER $$
CREATE TRIGGER trg_confirmation_insert_audit AFTER INSERT ON author_confirmation FOR EACH ROW
BEGIN
    INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary)
    VALUES(NEW.operator_id,'batch_author',NEW.batch_author_id,'author_confirmation',CURRENT_TIMESTAMP(6),
        JSON_OBJECT('old_status',NULL,'new_status',NEW.status,'confirmed_at',NEW.confirmed_at,
                    'opinion',NEW.opinion,'operated_at',NEW.operated_at));
END$$
CREATE TRIGGER trg_confirmation_update_audit AFTER UPDATE ON author_confirmation FOR EACH ROW
BEGIN
    IF NOT (OLD.status <=> NEW.status) OR NOT (OLD.opinion <=> NEW.opinion)
       OR NOT (OLD.confirmed_at <=> NEW.confirmed_at) THEN
        INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary)
        VALUES(NEW.operator_id,'batch_author',NEW.batch_author_id,'author_confirmation',CURRENT_TIMESTAMP(6),
            JSON_OBJECT('old_status',OLD.status,'new_status',NEW.status,'old_opinion',OLD.opinion,
                        'opinion',NEW.opinion,'confirmed_at',NEW.confirmed_at,'operated_at',NEW.operated_at));
    END IF;
END$$
CREATE TRIGGER trg_version_insert_audit AFTER INSERT ON material_version FOR EACH ROW
BEGIN
    INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary)
    VALUES(NEW.uploaded_by,'material_version',NEW.version_id,'material_version_created',CURRENT_TIMESTAMP(6),
        JSON_OBJECT('material_id',NEW.material_id,'version_no',NEW.version_no,'file_name',NEW.file_name,
                    'sha256',NEW.sha256,'storage_key',NEW.storage_key));
END$$
-- 审核采用追加记录，受理不是正式结论；通过和退回各产生一条结论记录。
CREATE TRIGGER trg_review_insert_audit AFTER INSERT ON admin_review FOR EACH ROW
BEGIN
    INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary)
    VALUES(NEW.reviewer_id,'admin_review',NEW.review_id,'review_decision',CURRENT_TIMESTAMP(6),
        JSON_OBJECT('batch_id',NEW.batch_id,'decision',NEW.decision,'opinion',NEW.opinion,'reviewed_at',NEW.reviewed_at));
END$$
DELIMITER ;
