-- Track cloud catalog revision for conditional 304/unchanged queries.
CREATE TABLE IF NOT EXISTS catalog_meta (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  revision INTEGER NOT NULL
);

INSERT OR IGNORE INTO catalog_meta (id, revision) VALUES (1, 1);

CREATE TRIGGER IF NOT EXISTS catalog_meta_cloud_books_insert
AFTER INSERT ON cloud_books
WHEN NEW.state = 'ready'
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_cloud_books_update
AFTER UPDATE ON cloud_books
WHEN (OLD.state = 'ready' OR NEW.state = 'ready')
  AND (OLD.state != NEW.state
    OR OLD.title != NEW.title
    OR OLD.album != NEW.album
    OR OLD.sha256 != NEW.sha256
    OR OLD.bytes != NEW.bytes
    OR OLD.updated_at != NEW.updated_at)
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_cloud_book_deletions_insert
AFTER INSERT ON cloud_book_deletions
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_cloud_book_deletions_delete
AFTER DELETE ON cloud_book_deletions
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_shared_state_insert
AFTER INSERT ON shared_state
WHEN NEW.kind = 'book'
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_shared_state_update
AFTER UPDATE ON shared_state
WHEN (OLD.kind = 'book' OR NEW.kind = 'book')
  AND (OLD.revision != NEW.revision
    OR OLD.deleted != NEW.deleted
    OR OLD.record != NEW.record)
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_meta_shared_state_delete
AFTER DELETE ON shared_state
WHEN OLD.kind = 'book'
BEGIN
  UPDATE catalog_meta SET revision = revision + 1 WHERE id = 1;
END;
