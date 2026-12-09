-- Store user scan history in skin_analyses instead of browser localStorage.
-- Adds the progress-tracker fields and the saved result details shown in History.
-- All new columns are nullable or defaulted, so existing rows are unaffected.

ALTER TABLE skinwise.skin_analyses
    ADD COLUMN is_tracked TINYINT(1) NOT NULL DEFAULT 0,
    ADD COLUMN parent_analysis_id BIGINT NULL,
    ADD COLUMN result_details JSON NULL;

ALTER TABLE skinwise.skin_analyses
    ADD CONSTRAINT fk_analyses_parent FOREIGN KEY (parent_analysis_id)
        REFERENCES skinwise.skin_analyses (analysis_id) ON DELETE SET NULL;

-- Roll back with:
-- ALTER TABLE skinwise.skin_analyses DROP FOREIGN KEY fk_analyses_parent;
-- ALTER TABLE skinwise.skin_analyses DROP COLUMN result_details, DROP COLUMN parent_analysis_id, DROP COLUMN is_tracked;
