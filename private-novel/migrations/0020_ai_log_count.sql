CREATE TABLE ai_log_count (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  row_count INTEGER NOT NULL CHECK (row_count >= 0)
);

INSERT INTO ai_log_count (id, row_count)
SELECT 1, COUNT(*) FROM ai_log;

CREATE TRIGGER ai_log_count_insert AFTER INSERT ON ai_log
BEGIN
  UPDATE ai_log_count SET row_count = row_count + 1 WHERE id = 1;
END;

CREATE TRIGGER ai_log_count_delete AFTER DELETE ON ai_log
BEGIN
  UPDATE ai_log_count SET row_count = row_count - 1 WHERE id = 1;
END;

CREATE INDEX ai_log_retention_order ON ai_log(started_at DESC, id DESC);
DROP INDEX ai_log_started;
