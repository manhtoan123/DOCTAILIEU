-- Recover exact operator-approved replacements of stalled reservations.
DROP TRIGGER cloud_snapshot_replacement_reserve;
CREATE TRIGGER cloud_snapshot_replacement_reserve BEFORE INSERT ON cloud_snapshot_replacements
BEGIN
  SELECT CASE WHEN NEW.published_at IS NOT NULL OR NEW.expires_at<=CAST(strftime('%s','now') AS INTEGER)*1000
    OR NOT EXISTS(SELECT 1 FROM cloud_books WHERE id=NEW.book_id AND sha256=NEW.prior_sha256)
    OR EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=NEW.book_id)
    OR EXISTS(SELECT 1 FROM shared_state WHERE scope=NEW.book_id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)
    OR (SELECT COUNT(*) FROM cloud_snapshot_replacements WHERE book_id=NEW.book_id)>=100
    THEN RAISE(ABORT,'snapshot_replacement_unavailable') END;
  SELECT CASE WHEN (SELECT used_bytes FROM cloud_storage_budget WHERE id=1) IS NULL
    OR (SELECT used_bytes FROM cloud_storage_budget WHERE id=1)+NEW.next_bytes>9000000000
    THEN RAISE(ABORT,'cloud_storage_budget_exceeded') END;
END;
DROP TRIGGER cloud_books_bytes_immutable;
CREATE TRIGGER cloud_books_bytes_immutable BEFORE UPDATE ON cloud_books
WHEN (NEW.bytes!=OLD.bytes OR NEW.id!=OLD.id OR NEW.sha256!=OLD.sha256 OR NEW.object_key!=OLD.object_key)
AND (
  NEW.id!=OLD.id OR NEW.state<>'ready'
  OR NEW.object_key<>'books/v1/'||OLD.id||'/'||NEW.sha256||'.json'
  OR EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=OLD.id)
  OR EXISTS(SELECT 1 FROM shared_state WHERE scope=OLD.id AND kind IN ('chapter','chapter-append','chapter-append-packet','chapter-state') AND deleted=0)
  OR NOT EXISTS(SELECT 1 FROM cloud_snapshot_replacements
    WHERE book_id=OLD.id AND prior_sha256=OLD.sha256 AND next_sha256=NEW.sha256
    AND next_bytes=NEW.bytes AND published_at IS NULL AND expires_at>CAST(strftime('%s','now') AS INTEGER)*1000)
)
BEGIN SELECT RAISE(ABORT,'immutable_storage_bytes'); END;
