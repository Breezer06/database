-- MySQL 8.0.16+。调用连接必须 autocommit=1，且不得有外层事务。
-- 过程自行开始、提交或回滚；C 必须使用已认证人员 ID，不能直接相信 HTTP 中的 operator_id。
-- 所有确认写入、提交、受理、撤回、名单冻结流程统一先锁 submission_batch 行。
SET NAMES utf8mb4;
DROP PROCEDURE IF EXISTS sp_submit_batch;
DROP PROCEDURE IF EXISTS sp_author_action;
DELIMITER $$
CREATE PROCEDURE sp_submit_batch(IN p_batch_id BIGINT,IN p_operator_id BIGINT,
                                OUT o_code VARCHAR(64),OUT o_message VARCHAR(255))
SQL SECURITY DEFINER
main: BEGIN
    DECLARE v_status VARCHAR(32);
    DECLARE v_owner BIGINT;
    DECLARE v_current BIGINT;
    DECLARE v_total INT DEFAULT 0;
    DECLARE v_confirmed INT DEFAULT 0;
    DECLARE v_found BOOLEAN DEFAULT TRUE;
    DECLARE v_errno INT;
    DECLARE v_detail TEXT;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_found=FALSE;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        GET DIAGNOSTICS CONDITION 1 v_errno=MYSQL_ERRNO,v_detail=MESSAGE_TEXT;
        ROLLBACK;
        SET o_code=CASE WHEN v_errno IN (1205,1213) THEN 'ERR_RETRY' ELSE 'ERR_DB' END;
        SET o_message=CONCAT('数据库错误 ',v_errno,': ',LEFT(v_detail,190));
    END;
    SET o_code='ERR_UNKNOWN',o_message='未完成';
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SELECT status,owner_person_id_snapshot INTO v_status,v_owner
    FROM submission_batch WHERE batch_id=p_batch_id FOR UPDATE;
    IF NOT v_found THEN
        ROLLBACK; SET o_code='ERR_BATCH_NOT_FOUND',o_message='批次不存在'; LEAVE main;
    END IF;
    -- 冻结时绑定负责人；项目负责人转交应先结束原轮次，不能悄悄改快照。
    IF p_operator_id IS NULL OR p_operator_id<>v_owner THEN
        ROLLBACK; SET o_code='ERR_FORBIDDEN',o_message='仅本批次负责人可提交'; LEAVE main;
    END IF;
    SELECT p.current_batch_id INTO v_current FROM paper p
    JOIN submission_batch b ON b.paper_id=p.paper_id WHERE b.batch_id=p_batch_id;
    IF v_current IS NULL OR v_current<>p_batch_id THEN
        ROLLBACK; SET o_code='ERR_NOT_CURRENT_BATCH',o_message='只能提交当前批次'; LEAVE main;
    END IF;
    IF v_status IN ('pending_review','reviewing','archived') THEN
        ROLLBACK; SET o_code='ERR_ALREADY_SUBMITTED',o_message='批次已经提交'; LEAVE main;
    END IF;
    IF v_status NOT IN ('pending_confirm','all_confirmed') THEN
        ROLLBACK; SET o_code='ERR_INVALID_STATE',o_message='当前状态不允许提交'; LEAVE main;
    END IF;
    SELECT COUNT(*),COALESCE(SUM(ac.status='confirmed'),0) INTO v_total,v_confirmed
    FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
    WHERE ba.batch_id=p_batch_id;
    IF v_total=0 OR v_total<>v_confirmed THEN
        ROLLBACK; SET o_code='ERR_NOT_ALL_CONFIRMED',o_message='名单为空或尚未全员确认'; LEAVE main;
    END IF;
    IF v_status<>'all_confirmed' THEN
        ROLLBACK; SET o_code='ERR_INVALID_STATE',o_message='确认人数与批次状态不一致'; LEAVE main;
    END IF;
    UPDATE submission_batch SET status='pending_review',submitted_at=CURRENT_TIMESTAMP(6),
        updated_at=CURRENT_TIMESTAMP(6) WHERE batch_id=p_batch_id;
    INSERT INTO operation_log(operator_id,object_type,object_id,action_type,operated_at,summary)
    VALUES(p_operator_id,'submission_batch',p_batch_id,'submit_review',CURRENT_TIMESTAMP(6),
           JSON_OBJECT('from',v_status,'to','pending_review','confirmed_count',v_confirmed,'author_total',v_total));
    COMMIT;
    SET o_code='OK',o_message='已提交审核';
END$$

-- 提供 C 可直接调用的确认/撤回/异议路径，落实与提交相同的锁协议。
CREATE PROCEDURE sp_author_action(IN p_batch_id BIGINT,IN p_operator_id BIGINT,
    IN p_action VARCHAR(16),IN p_opinion VARCHAR(1000),
    OUT o_code VARCHAR(64),OUT o_message VARCHAR(255))
SQL SECURITY DEFINER
main: BEGIN
    DECLARE v_status VARCHAR(32);
    DECLARE v_author BIGINT;
    DECLARE v_old VARCHAR(16);
    DECLARE v_new VARCHAR(16);
    DECLARE v_total INT;
    DECLARE v_confirmed INT;
    DECLARE v_found BOOLEAN DEFAULT TRUE;
    DECLARE v_errno INT;
    DECLARE v_detail TEXT;
    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_found=FALSE;
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        GET DIAGNOSTICS CONDITION 1 v_errno=MYSQL_ERRNO,v_detail=MESSAGE_TEXT;
        ROLLBACK;
        SET o_code=CASE WHEN v_errno IN (1205,1213) THEN 'ERR_RETRY' ELSE 'ERR_DB' END;
        SET o_message=CONCAT('数据库错误 ',v_errno,': ',LEFT(v_detail,190));
    END;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    START TRANSACTION;
    SELECT status INTO v_status FROM submission_batch WHERE batch_id=p_batch_id FOR UPDATE;
    IF NOT v_found THEN
        ROLLBACK; SET o_code='ERR_BATCH_NOT_FOUND',o_message='批次不存在'; LEAVE main;
    END IF;
    SELECT batch_author_id INTO v_author FROM batch_author
    WHERE batch_id=p_batch_id AND person_id=p_operator_id;
    IF NOT v_found THEN
        ROLLBACK; SET o_code='ERR_FORBIDDEN',o_message='操作人不属于本批次作者'; LEAVE main;
    END IF;
    IF v_status NOT IN ('pending_confirm','all_confirmed') THEN
        ROLLBACK; SET o_code='ERR_INVALID_STATE',o_message='已送审或结束批次不能改变确认'; LEAVE main;
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('confirm','withdraw','object') THEN
        ROLLBACK; SET o_code='ERR_INVALID_ACTION',o_message='动作不合法'; LEAVE main;
    END IF;
    IF p_action='object' AND (p_opinion IS NULL OR CHAR_LENGTH(TRIM(p_opinion))=0) THEN
        ROLLBACK; SET o_code='ERR_OPINION_REQUIRED',o_message='异议必须填写理由'; LEAVE main;
    END IF;
    SET v_found=TRUE;
    SELECT status INTO v_old FROM author_confirmation WHERE batch_author_id=v_author;
    IF NOT v_found THEN SET v_old='unconfirmed'; END IF;
    SET v_new=CASE p_action WHEN 'confirm' THEN 'confirmed' WHEN 'withdraw' THEN 'withdrawn' ELSE 'objection' END;
    IF v_new=v_old THEN
        ROLLBACK; SET o_code='OK_NO_CHANGE',o_message='相同状态不重复写入'; LEAVE main;
    END IF;
    IF p_action='withdraw' AND v_old<>'confirmed' THEN
        ROLLBACK; SET o_code='ERR_NOT_CONFIRMED',o_message='尚未确认不能撤回'; LEAVE main;
    END IF;
    INSERT INTO author_confirmation(batch_author_id,status,confirmed_at,operated_at,opinion,operator_id,updated_at)
    VALUES(v_author,v_new,IF(v_new='confirmed',CURRENT_TIMESTAMP(6),NULL),CURRENT_TIMESTAMP(6),p_opinion,p_operator_id,CURRENT_TIMESTAMP(6))
    ON DUPLICATE KEY UPDATE status=v_new,confirmed_at=IF(v_new='confirmed',CURRENT_TIMESTAMP(6),NULL),
        operated_at=CURRENT_TIMESTAMP(6),opinion=p_opinion,operator_id=p_operator_id,updated_at=CURRENT_TIMESTAMP(6);
    SELECT COUNT(*),COALESCE(SUM(ac.status='confirmed'),0) INTO v_total,v_confirmed
    FROM batch_author ba LEFT JOIN author_confirmation ac ON ac.batch_author_id=ba.batch_author_id
    WHERE ba.batch_id=p_batch_id;
    UPDATE submission_batch SET status=CASE WHEN v_new='objection' THEN 'objection'
        WHEN v_total>0 AND v_total=v_confirmed THEN 'all_confirmed' ELSE 'pending_confirm' END,
        updated_at=CURRENT_TIMESTAMP(6) WHERE batch_id=p_batch_id;
    COMMIT; SET o_code='OK',o_message='作者操作成功';
END$$
DELIMITER ;
-- 调用示例：CALL sp_submit_batch(101,1,@code,@message); SELECT @code,@message;
-- CALL sp_author_action(101,4,'confirm',NULL,@code,@message); SELECT @code,@message;
