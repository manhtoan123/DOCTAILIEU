CREATE TABLE IF NOT EXISTS cloud_original_budget_repairs (
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes > 0),
  before_bytes INTEGER NOT NULL CHECK(before_bytes >= bytes),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (book_id, source_id)
);

CREATE TABLE IF NOT EXISTS cloud_storage_budget_reclaims (
  kind TEXT NOT NULL CHECK(kind IN ('book', 'original')),
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK(bytes > 0),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (kind, book_id, source_id)
);

ALTER TABLE cloud_storage_budget ADD COLUMN reclaimed_bytes INTEGER NOT NULL DEFAULT 0 CHECK(reclaimed_bytes >= 0);

DROP TRIGGER IF EXISTS cloud_storage_budget_monotonic;

CREATE TRIGGER cloud_storage_budget_monotonic BEFORE UPDATE ON cloud_storage_budget
WHEN NEW.id!=OLD.id
  OR NEW.reclaimed_bytes<OLD.reclaimed_bytes
  OR (NEW.used_bytes+NEW.reclaimed_bytes)<(OLD.used_bytes+OLD.reclaimed_bytes)
  OR NEW.reclaimed_bytes>(SELECT COALESCE(SUM(bytes),0) FROM cloud_storage_budget_reclaims)
BEGIN SELECT RAISE(ABORT,'storage_budget_decrease_forbidden'); END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_reclaims_guard
BEFORE INSERT ON cloud_storage_budget_reclaims
WHEN NOT EXISTS(
  SELECT 1 FROM cloud_storage_budget_reclaims
  WHERE kind=NEW.kind AND book_id=NEW.book_id AND source_id=NEW.source_id
)
BEGIN
  SELECT (CASE
    WHEN NEW.kind='book' AND (
      NEW.source_id<>''
      OR NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=NEW.book_id)
      OR NOT EXISTS(SELECT 1 FROM cloud_books WHERE id=NEW.book_id AND bytes=NEW.bytes)
    ) THEN RAISE(ABORT,'invalid_budget_reclaim')
    WHEN NEW.kind='original' AND (
      NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id=NEW.book_id)
      OR NOT EXISTS(SELECT 1 FROM cloud_originals WHERE book_id=NEW.book_id AND source_id=NEW.source_id AND bytes=NEW.bytes)
      OR EXISTS(SELECT 1 FROM cloud_original_budget_repairs WHERE book_id=NEW.book_id AND source_id=NEW.source_id)
      OR EXISTS(
        SELECT 1 FROM cloud_epub_original_refs r
        WHERE r.owner_book_id=NEW.book_id AND r.owner_source_id=NEW.source_id
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id=r.book_id)
      )
      OR EXISTS(SELECT 1 FROM cloud_original_parts p WHERE p.book_id=NEW.book_id AND p.source_id=NEW.source_id)
    ) THEN RAISE(ABORT,'invalid_budget_reclaim')
  END);
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_reclaims_apply
AFTER INSERT ON cloud_storage_budget_reclaims
BEGIN
  UPDATE cloud_storage_budget
  SET used_bytes=CASE WHEN used_bytes>=NEW.bytes THEN used_bytes-NEW.bytes ELSE 0 END,
      reclaimed_bytes=reclaimed_bytes+CASE WHEN used_bytes>=NEW.bytes THEN NEW.bytes ELSE used_bytes END
  WHERE id=1;
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_reclaims_immutable
BEFORE UPDATE ON cloud_storage_budget_reclaims
BEGIN SELECT RAISE(ABORT,'storage_reservation_retained'); END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_reclaims_retained
BEFORE DELETE ON cloud_storage_budget_reclaims
BEGIN SELECT RAISE(ABORT,'storage_reservation_retained'); END;
