-- Only the database operator can approve an exact replacement. The public
-- upload API can consume this reservation, but cannot create or change it.
CREATE TABLE cloud_snapshot_replacements (
  book_id TEXT NOT NULL,
  prior_sha256 TEXT NOT NULL CHECK(length(prior_sha256)=64 AND prior_sha256 NOT GLOB '*[^0-9a-f]*'),
  next_sha256 TEXT NOT NULL CHECK(length(next_sha256)=64 AND next_sha256 NOT GLOB '*[^0-9a-f]*' AND prior_sha256<>next_sha256),
  next_bytes INTEGER NOT NULL CHECK(next_bytes BETWEEN 1 AND 67108864),
  expires_at INTEGER NOT NULL,
  published_at INTEGER,
  PRIMARY KEY(book_id,next_sha256)
);

CREATE TRIGGER cloud_snapshot_replacement_reserve BEFORE INSERT ON cloud_snapshot_replacements
BEGIN
  SELECT CASE WHEN NEW.published_at IS NOT NULL OR NEW.expires_at<=CAST(strftime('%s','now') AS INTEGER)*1000
    OR NOT EXISTS(SELECT 1 FROM cloud_books WHERE id=NEW.book_id AND sha256=NEW.prior_sha256 AND state='ready')
    OR EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=NEW.book_id)
    OR EXISTS(SELECT 1 FROM shared_state WHERE scope=NEW.book_id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)
    OR (SELECT COUNT(*) FROM cloud_snapshot_replacements WHERE book_id=NEW.book_id)>=100
    THEN RAISE(ABORT,'snapshot_replacement_unavailable') END;
  SELECT CASE WHEN (SELECT used_bytes FROM cloud_storage_budget WHERE id=1) IS NULL
    OR (SELECT used_bytes FROM cloud_storage_budget WHERE id=1)+NEW.next_bytes>9000000000
    THEN RAISE(ABORT,'cloud_storage_budget_exceeded') END;
END;
CREATE TRIGGER cloud_snapshot_replacement_charge AFTER INSERT ON cloud_snapshot_replacements
BEGIN UPDATE cloud_storage_budget SET used_bytes=used_bytes+NEW.next_bytes WHERE id=1; END;

DROP TRIGGER cloud_books_bytes_immutable;
CREATE TRIGGER cloud_books_bytes_immutable BEFORE UPDATE ON cloud_books
WHEN (NEW.bytes!=OLD.bytes OR NEW.id!=OLD.id OR NEW.sha256!=OLD.sha256 OR NEW.object_key!=OLD.object_key)
AND (
  NEW.id!=OLD.id OR OLD.state<>'ready' OR NEW.state<>'ready'
  OR NEW.object_key<>'books/v1/'||OLD.id||'/'||NEW.sha256||'.json'
  OR EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=OLD.id)
  OR EXISTS(SELECT 1 FROM shared_state WHERE scope=OLD.id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)
  OR NOT EXISTS(SELECT 1 FROM cloud_snapshot_replacements
    WHERE book_id=OLD.id AND prior_sha256=OLD.sha256 AND next_sha256=NEW.sha256
    AND next_bytes=NEW.bytes AND published_at IS NULL AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000)
)
BEGIN SELECT RAISE(ABORT,'immutable_storage_bytes'); END;
CREATE TRIGGER cloud_snapshot_replacement_publish AFTER UPDATE ON cloud_books
WHEN NEW.sha256<>OLD.sha256
BEGIN
  UPDATE cloud_snapshot_replacements SET published_at=NEW.updated_at
  WHERE book_id=OLD.id AND prior_sha256=OLD.sha256 AND next_sha256=NEW.sha256 AND published_at IS NULL;
END;
