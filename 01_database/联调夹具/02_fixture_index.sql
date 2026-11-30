-- 仅用于独立联调；正式索引归 A。合并时核对索引名与列前缀避免重复。
CREATE INDEX idx_paper_institute ON paper(institute_id,current_batch_id);
CREATE INDEX idx_author_person ON batch_author(person_id,batch_id);
CREATE INDEX idx_batch_status ON submission_batch(status,updated_at,paper_id);
CREATE INDEX idx_result_run ON experiment_result(run_id,result_version_id);
CREATE INDEX idx_log_object ON operation_log(object_type,object_id,action_type);
