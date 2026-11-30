-- 仅供 B 模块独立联调，不代替 A 的正式结构。MySQL 8.0.16+。
-- 由运行器创建隔离空库后执行；不删除已有库或表。
SET NAMES utf8mb4;
CREATE TABLE institute(
 institute_id BIGINT PRIMARY KEY,name VARCHAR(100) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE person(
 person_id BIGINT PRIMARY KEY,name VARCHAR(100) NOT NULL,is_external BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE paper(
 paper_id BIGINT PRIMARY KEY,institute_id BIGINT NOT NULL,title VARCHAR(255) NOT NULL,current_batch_id BIGINT NULL,
 FOREIGN KEY(institute_id) REFERENCES institute(institute_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE submission_batch(
 batch_id BIGINT PRIMARY KEY,paper_id BIGINT NOT NULL,batch_no INT NOT NULL,
 owner_person_id_snapshot BIGINT NOT NULL,status VARCHAR(32) NOT NULL,
 submitted_at DATETIME(6),updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE KEY uk_batch_no(paper_id,batch_no), UNIQUE KEY uk_batch_paper(batch_id,paper_id),
 FOREIGN KEY(paper_id) REFERENCES paper(paper_id),FOREIGN KEY(owner_person_id_snapshot) REFERENCES person(person_id),
 CHECK(status IN ('draft','pending_confirm','all_confirmed','pending_review','reviewing','objection','returned','withdrawn','archived'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE batch_author(
 batch_author_id BIGINT PRIMARY KEY,batch_id BIGINT NOT NULL,person_id BIGINT NOT NULL,
 author_name VARCHAR(100) NOT NULL,author_order INT NOT NULL,
 UNIQUE KEY uk_batch_person(batch_id,person_id),UNIQUE KEY uk_batch_order(batch_id,author_order),
 FOREIGN KEY(batch_id) REFERENCES submission_batch(batch_id),FOREIGN KEY(person_id) REFERENCES person(person_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE author_confirmation(
 batch_author_id BIGINT PRIMARY KEY,status VARCHAR(16) NOT NULL,
 confirmed_at DATETIME(6),operated_at DATETIME(6) NOT NULL,opinion VARCHAR(1000),operator_id BIGINT NOT NULL,
 updated_at DATETIME(6) NOT NULL,
 FOREIGN KEY(batch_author_id) REFERENCES batch_author(batch_author_id),FOREIGN KEY(operator_id) REFERENCES person(person_id),
 CHECK(status IN ('confirmed','withdrawn','objection')),CHECK(status<>'objection' OR CHAR_LENGTH(TRIM(opinion))>0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE material(
 material_id BIGINT PRIMARY KEY,paper_id BIGINT NOT NULL,material_type VARCHAR(16) NOT NULL,
 FOREIGN KEY(paper_id) REFERENCES paper(paper_id),
 CHECK(material_type IN ('paper','code','data','config','log','result'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE material_version(
 version_id BIGINT PRIMARY KEY,material_id BIGINT NOT NULL,version_no INT NOT NULL,
 file_name VARCHAR(255) NOT NULL,sha256 CHAR(64) NOT NULL,storage_key VARCHAR(255) NOT NULL,
 uploaded_by BIGINT NOT NULL,uploaded_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE KEY uk_material_version(material_id,version_no),
 FOREIGN KEY(material_id) REFERENCES material(material_id),FOREIGN KEY(uploaded_by) REFERENCES person(person_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE batch_material(
 batch_id BIGINT NOT NULL,version_id BIGINT NOT NULL,PRIMARY KEY(batch_id,version_id),
 FOREIGN KEY(batch_id) REFERENCES submission_batch(batch_id),FOREIGN KEY(version_id) REFERENCES material_version(version_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE experiment_run(
 run_id BIGINT PRIMARY KEY,batch_id BIGINT NOT NULL,parameters JSON NOT NULL,environment JSON NOT NULL,
 log_version_id BIGINT NOT NULL,config_version_id BIGINT NOT NULL,started_at DATETIME(6),finished_at DATETIME(6),run_status VARCHAR(16) NOT NULL,
 UNIQUE KEY uk_run_batch(run_id,batch_id),FOREIGN KEY(batch_id) REFERENCES submission_batch(batch_id),
 FOREIGN KEY(batch_id,log_version_id) REFERENCES batch_material(batch_id,version_id),
 FOREIGN KEY(batch_id,config_version_id) REFERENCES batch_material(batch_id,version_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE experiment_run_input(
 run_id BIGINT NOT NULL,batch_id BIGINT NOT NULL,input_role VARCHAR(16) NOT NULL,version_id BIGINT NOT NULL,
 PRIMARY KEY(run_id,input_role,version_id),FOREIGN KEY(run_id,batch_id) REFERENCES experiment_run(run_id,batch_id),
 FOREIGN KEY(batch_id,version_id) REFERENCES batch_material(batch_id,version_id),CHECK(input_role IN ('code','data'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE experiment_result(
 result_id BIGINT PRIMARY KEY,run_id BIGINT NOT NULL,batch_id BIGINT NOT NULL,result_version_id BIGINT NOT NULL,
 figure_label VARCHAR(100),UNIQUE KEY uk_result_version(result_version_id),
 FOREIGN KEY(run_id,batch_id) REFERENCES experiment_run(run_id,batch_id),
 FOREIGN KEY(batch_id,result_version_id) REFERENCES batch_material(batch_id,version_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE admin_review(
 review_id BIGINT PRIMARY KEY AUTO_INCREMENT,batch_id BIGINT NOT NULL,reviewer_id BIGINT NOT NULL,
 decision VARCHAR(16) NOT NULL,opinion VARCHAR(1000),reviewed_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 FOREIGN KEY(batch_id) REFERENCES submission_batch(batch_id),FOREIGN KEY(reviewer_id) REFERENCES person(person_id),
 CHECK(decision IN ('approved','returned'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE operation_log(
 log_id BIGINT PRIMARY KEY AUTO_INCREMENT,operator_id BIGINT NOT NULL,object_type VARCHAR(32) NOT NULL,
 object_id BIGINT NOT NULL,action_type VARCHAR(40) NOT NULL,operated_at DATETIME(6) NOT NULL,summary JSON NOT NULL,
 FOREIGN KEY(operator_id) REFERENCES person(person_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
ALTER TABLE paper ADD CONSTRAINT fk_current_batch FOREIGN KEY(current_batch_id,paper_id) REFERENCES submission_batch(batch_id,paper_id);
