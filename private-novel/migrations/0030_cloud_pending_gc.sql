-- Bounded pending reservation GC, fencing, reactivation & replacement prior tracking.
-- Every trigger body contains a single SQL statement so migration splitters work identically on SQLite and D1.

CREATE INDEX IF NOT EXISTS cloud_originals_pending_updated
  ON cloud_originals(updated_at, book_id, source_id)
  WHERE state = 'pending';

CREATE INDEX IF NOT EXISTS cloud_books_pending_updated
  ON cloud_books(updated_at, id)
  WHERE state = 'pending';

CREATE INDEX IF NOT EXISTS cloud_original_parts_locks_expiry
  ON cloud_original_parts_locks(expires_at);

ALTER TABLE cloud_snapshot_replacements
  ADD COLUMN prior_bytes INTEGER CHECK(prior_bytes IS NULL OR prior_bytes BETWEEN 1 AND 67108864);

CREATE TRIGGER IF NOT EXISTS cloud_snapshot_replacement_record_prior_bytes
AFTER INSERT ON cloud_snapshot_replacements
WHEN NEW.prior_bytes IS NULL
BEGIN
  UPDATE cloud_snapshot_replacements
  SET prior_bytes = (
    SELECT b.bytes FROM cloud_books b
    WHERE b.id = NEW.book_id AND b.sha256 = NEW.prior_sha256
  )
  WHERE book_id = NEW.book_id
    AND next_sha256 = NEW.next_sha256
    AND prior_bytes IS NULL;
END;

CREATE TABLE IF NOT EXISTS cloud_pending_fences (
  kind TEXT NOT NULL CHECK(kind IN ('book', 'original')),
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1 CHECK(generation >= 1),
  status TEXT NOT NULL CHECK(status IN ('active', 'fencing', 'reclaimed')),
  bytes INTEGER NOT NULL CHECK(bytes > 0),
  fenced_at INTEGER,
  reclaimed_at INTEGER,
  PRIMARY KEY (kind, book_id, source_id)
);

CREATE INDEX IF NOT EXISTS cloud_pending_fences_status
  ON cloud_pending_fences(status, fenced_at);

CREATE TABLE IF NOT EXISTS cloud_storage_budget_pending_reclaims (
  kind TEXT NOT NULL CHECK(kind IN ('book', 'original', 'replacement_prior')),
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK(generation >= 1),
  bytes INTEGER NOT NULL CHECK(bytes > 0),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (kind, book_id, source_id, generation)
);

CREATE TRIGGER IF NOT EXISTS cloud_pending_fences_insert_guard
BEFORE INSERT ON cloud_pending_fences
BEGIN
  SELECT (CASE
    WHEN NEW.generation != 1
      OR NEW.status != 'fencing'
      OR NEW.fenced_at IS NULL
      OR NEW.reclaimed_at IS NOT NULL
      THEN RAISE(ABORT, 'invalid_pending_fence')
    WHEN NEW.kind = 'book' AND (
      NEW.source_id <> ''
      OR EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = NEW.book_id)
      OR NOT EXISTS(
        SELECT 1 FROM cloud_books b
        WHERE b.id = NEW.book_id AND b.state = 'pending' AND b.bytes = NEW.bytes
      )
      OR EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = 'book' AND r.book_id = NEW.book_id
      )
    ) THEN RAISE(ABORT, 'invalid_pending_fence')
    WHEN NEW.kind = 'original' AND (
      EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = NEW.book_id)
      OR NOT EXISTS(
        SELECT 1 FROM cloud_originals o
        WHERE o.book_id = NEW.book_id AND o.source_id = NEW.source_id
          AND o.state = 'pending' AND o.bytes = NEW.bytes
      )
      OR EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = 'original' AND r.book_id = NEW.book_id AND r.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_original_budget_repairs br
        WHERE br.book_id = NEW.book_id AND br.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_epub_original_refs er
        WHERE er.owner_book_id = NEW.book_id AND er.owner_source_id = NEW.source_id
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = er.book_id)
      )
    ) THEN RAISE(ABORT, 'invalid_pending_fence')
  END);
END;

CREATE TRIGGER IF NOT EXISTS cloud_pending_fences_update_guard
BEFORE UPDATE ON cloud_pending_fences
BEGIN
  SELECT (CASE
    WHEN NEW.kind != OLD.kind
      OR NEW.book_id != OLD.book_id
      OR NEW.source_id != OLD.source_id
      OR NEW.bytes != OLD.bytes
      THEN RAISE(ABORT, 'invalid_pending_fence')
    WHEN OLD.status = 'fencing' AND NEW.status = 'reclaimed'
      AND NEW.generation = OLD.generation
      AND NEW.fenced_at IS OLD.fenced_at
      AND NEW.reclaimed_at IS NOT NULL
      AND EXISTS(
        SELECT 1 FROM cloud_storage_budget_pending_reclaims p
        WHERE p.kind = OLD.kind AND p.book_id = OLD.book_id
          AND p.source_id = OLD.source_id AND p.generation = OLD.generation
          AND p.bytes = OLD.bytes
      )
      THEN NULL
    WHEN OLD.status = 'reclaimed' AND NEW.status = 'active' AND (
      NEW.generation != OLD.generation + 1
      OR NEW.fenced_at IS NOT NULL
      OR NEW.reclaimed_at IS NOT NULL
      OR NOT EXISTS(
        SELECT 1 FROM cloud_storage_budget_pending_reclaims p
        WHERE p.kind = OLD.kind AND p.book_id = OLD.book_id
          AND p.source_id = OLD.source_id AND p.generation = OLD.generation
          AND p.bytes = OLD.bytes
      )
      OR EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = OLD.book_id)
      OR EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = OLD.kind AND r.book_id = OLD.book_id AND r.source_id = OLD.source_id
      )
      OR (OLD.kind = 'book' AND (
        OLD.source_id <> ''
        OR NOT EXISTS(
          SELECT 1 FROM cloud_books b
          WHERE b.id = OLD.book_id AND b.state = 'pending' AND b.bytes = OLD.bytes
        )
      ))
      OR (OLD.kind = 'original' AND (
        NOT EXISTS(
          SELECT 1 FROM cloud_originals o
          JOIN cloud_books b ON b.id = o.book_id
          WHERE o.book_id = OLD.book_id AND o.source_id = OLD.source_id
            AND o.state = 'pending' AND o.bytes = OLD.bytes
            AND b.state = 'ready'
        )
        OR EXISTS(
          SELECT 1 FROM cloud_original_budget_repairs br
          WHERE br.book_id = OLD.book_id AND br.source_id = OLD.source_id
        )
      ))
    ) THEN RAISE(ABORT, 'invalid_pending_fence')
    WHEN OLD.status = 'reclaimed' AND NEW.status = 'active' AND (
      (SELECT used_bytes FROM cloud_storage_budget WHERE id = 1) IS NULL
      OR (SELECT used_bytes FROM cloud_storage_budget WHERE id = 1) + NEW.bytes > 9000000000
    ) THEN RAISE(ABORT, 'cloud_storage_budget_exceeded')
    WHEN OLD.status = 'reclaimed' AND NEW.status = 'active'
      THEN NULL
    WHEN OLD.status = 'active' AND NEW.status = 'fencing'
      AND NEW.generation = OLD.generation
      AND NEW.fenced_at IS NOT NULL
      AND NEW.reclaimed_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = OLD.book_id)
      AND NOT EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = OLD.kind AND r.book_id = OLD.book_id AND r.source_id = OLD.source_id
      )
      AND (
        (OLD.kind = 'book' AND OLD.source_id = '' AND EXISTS(
          SELECT 1 FROM cloud_books b
          WHERE b.id = OLD.book_id AND b.state = 'pending' AND b.bytes = OLD.bytes
        ))
        OR (OLD.kind = 'original' AND EXISTS(
          SELECT 1 FROM cloud_originals o
          WHERE o.book_id = OLD.book_id AND o.source_id = OLD.source_id
            AND o.state = 'pending' AND o.bytes = OLD.bytes
        )
        AND NOT EXISTS(
          SELECT 1 FROM cloud_original_budget_repairs br
          WHERE br.book_id = OLD.book_id AND br.source_id = OLD.source_id
        )
        AND NOT EXISTS(
          SELECT 1 FROM cloud_epub_original_refs er
          WHERE er.owner_book_id = OLD.book_id AND er.owner_source_id = OLD.source_id
            AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = er.book_id)
        ))
      )
      THEN NULL
    ELSE RAISE(ABORT, 'invalid_pending_fence')
  END);
END;

CREATE TRIGGER IF NOT EXISTS cloud_pending_fences_reactivate_charge
AFTER UPDATE ON cloud_pending_fences
WHEN OLD.status = 'reclaimed' AND NEW.status = 'active'
BEGIN
  UPDATE cloud_storage_budget
  SET used_bytes = used_bytes + NEW.bytes
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cloud_pending_fences_retained
BEFORE DELETE ON cloud_pending_fences
BEGIN
  SELECT RAISE(ABORT, 'storage_reservation_retained');
END;

CREATE TRIGGER IF NOT EXISTS cloud_books_fence_publish_guard
BEFORE UPDATE OF state ON cloud_books
WHEN OLD.state = 'pending' AND NEW.state = 'ready'
  AND EXISTS(
    SELECT 1 FROM cloud_pending_fences f
    WHERE f.kind = 'book' AND f.book_id = OLD.id AND f.source_id = ''
      AND f.status IN ('fencing', 'reclaimed')
  )
BEGIN
  SELECT RAISE(ABORT, 'pending_reservation_fenced');
END;

CREATE TRIGGER IF NOT EXISTS cloud_originals_fence_publish_guard
BEFORE UPDATE OF state ON cloud_originals
WHEN OLD.state = 'pending' AND NEW.state = 'ready'
  AND EXISTS(
    SELECT 1 FROM cloud_pending_fences f
    WHERE f.kind = 'original' AND f.book_id = OLD.book_id AND f.source_id = OLD.source_id
      AND f.status IN ('fencing', 'reclaimed')
  )
BEGIN
  SELECT RAISE(ABORT, 'pending_reservation_fenced');
END;

CREATE TRIGGER IF NOT EXISTS cloud_original_parts_fence_guard
BEFORE INSERT ON cloud_original_parts
WHEN EXISTS(
  SELECT 1 FROM cloud_pending_fences f
  WHERE f.kind = 'original' AND f.book_id = NEW.book_id AND f.source_id = NEW.source_id
    AND f.status IN ('fencing', 'reclaimed')
)
BEGIN
  SELECT RAISE(ABORT, 'pending_reservation_fenced');
END;

CREATE TRIGGER IF NOT EXISTS cloud_original_multipart_fence_guard
BEFORE INSERT ON cloud_original_multipart
WHEN EXISTS(
  SELECT 1 FROM cloud_pending_fences f
  WHERE f.kind = 'original' AND f.book_id = NEW.book_id AND f.source_id = NEW.source_id
    AND f.status IN ('fencing', 'reclaimed')
)
BEGIN
  SELECT RAISE(ABORT, 'pending_reservation_fenced');
END;

CREATE TRIGGER IF NOT EXISTS cloud_original_multipart_receipts_fence_guard
BEFORE INSERT ON cloud_original_multipart_receipts
WHEN EXISTS(
  SELECT 1 FROM cloud_pending_fences f
  WHERE f.kind = 'original' AND f.book_id = NEW.book_id AND f.source_id = NEW.source_id
    AND f.status IN ('fencing', 'reclaimed')
)
BEGIN
  SELECT RAISE(ABORT, 'pending_reservation_fenced');
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_pending_reclaims_guard
BEFORE INSERT ON cloud_storage_budget_pending_reclaims
WHEN NOT EXISTS(
  SELECT 1 FROM cloud_storage_budget_pending_reclaims p
  WHERE p.kind = NEW.kind AND p.book_id = NEW.book_id
    AND p.source_id = NEW.source_id AND p.generation = NEW.generation
)
BEGIN
  SELECT (CASE
    WHEN NEW.kind = 'book' AND (
      NEW.source_id <> ''
      OR NOT EXISTS(
        SELECT 1 FROM cloud_books b
        WHERE b.id = NEW.book_id AND b.state = 'pending' AND b.bytes = NEW.bytes
      )
      OR NOT EXISTS(
        SELECT 1 FROM cloud_pending_fences f
        WHERE f.kind = 'book' AND f.book_id = NEW.book_id AND f.source_id = ''
          AND f.generation = NEW.generation AND f.status = 'fencing' AND f.bytes = NEW.bytes
      )
      OR EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = 'book' AND r.book_id = NEW.book_id
      )
    ) THEN RAISE(ABORT, 'invalid_pending_reclaim')
    WHEN NEW.kind = 'original' AND (
      NOT EXISTS(
        SELECT 1 FROM cloud_originals o
        WHERE o.book_id = NEW.book_id AND o.source_id = NEW.source_id
          AND o.state = 'pending' AND o.bytes = NEW.bytes
      )
      OR NOT EXISTS(
        SELECT 1 FROM cloud_pending_fences f
        WHERE f.kind = 'original' AND f.book_id = NEW.book_id AND f.source_id = NEW.source_id
          AND f.generation = NEW.generation AND f.status = 'fencing' AND f.bytes = NEW.bytes
      )
      OR EXISTS(
        SELECT 1 FROM cloud_storage_budget_reclaims r
        WHERE r.kind = 'original' AND r.book_id = NEW.book_id AND r.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_original_budget_repairs br
        WHERE br.book_id = NEW.book_id AND br.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_original_parts p
        WHERE p.book_id = NEW.book_id AND p.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_original_multipart m
        WHERE m.book_id = NEW.book_id AND m.source_id = NEW.source_id
      )
      OR EXISTS(
        SELECT 1 FROM cloud_epub_original_refs er
        WHERE er.owner_book_id = NEW.book_id AND er.owner_source_id = NEW.source_id
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = er.book_id)
      )
    ) THEN RAISE(ABORT, 'invalid_pending_reclaim')
    WHEN NEW.kind = 'replacement_prior' AND (
      NEW.generation != 1
      OR length(NEW.source_id) != 64
      OR NEW.source_id GLOB '*[^0-9a-f]*'
      OR EXISTS(
        SELECT 1 FROM cloud_books b
        WHERE b.id = NEW.book_id AND b.sha256 = NEW.source_id
      )
      OR NOT EXISTS(
        SELECT 1 FROM cloud_snapshot_replacements r
        WHERE r.book_id = NEW.book_id AND r.prior_sha256 = NEW.source_id
          AND r.published_at IS NOT NULL
          AND (
            (r.prior_bytes IS NOT NULL AND r.prior_bytes = NEW.bytes)
            OR (r.prior_bytes IS NULL AND NEW.bytes BETWEEN 1 AND r.next_bytes)
          )
      )
    ) THEN RAISE(ABORT, 'invalid_pending_reclaim')
  END);
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_pending_reclaims_apply
AFTER INSERT ON cloud_storage_budget_pending_reclaims
BEGIN
  UPDATE cloud_storage_budget
  SET used_bytes = CASE WHEN used_bytes >= NEW.bytes THEN used_bytes - NEW.bytes ELSE 0 END,
      reclaimed_bytes = reclaimed_bytes + CASE WHEN used_bytes >= NEW.bytes THEN NEW.bytes ELSE used_bytes END
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_pending_reclaims_immutable
BEFORE UPDATE ON cloud_storage_budget_pending_reclaims
BEGIN
  SELECT RAISE(ABORT, 'storage_reservation_retained');
END;

CREATE TRIGGER IF NOT EXISTS cloud_storage_budget_pending_reclaims_retained
BEFORE DELETE ON cloud_storage_budget_pending_reclaims
BEGIN
  SELECT RAISE(ABORT, 'storage_reservation_retained');
END;

DROP TRIGGER IF EXISTS cloud_storage_budget_monotonic;

CREATE TRIGGER cloud_storage_budget_monotonic
BEFORE UPDATE ON cloud_storage_budget
WHEN NEW.id != OLD.id
  OR NEW.reclaimed_bytes < OLD.reclaimed_bytes
  OR (NEW.used_bytes + NEW.reclaimed_bytes) < (OLD.used_bytes + OLD.reclaimed_bytes)
  OR NEW.reclaimed_bytes > (
    (SELECT COALESCE(SUM(bytes), 0) FROM cloud_storage_budget_reclaims)
    + (SELECT COALESCE(SUM(bytes), 0) FROM cloud_storage_budget_pending_reclaims)
  )
BEGIN
  SELECT RAISE(ABORT, 'storage_budget_decrease_forbidden');
END;

DROP TRIGGER IF EXISTS cloud_storage_budget_reclaims_guard;

CREATE TRIGGER cloud_storage_budget_reclaims_guard
BEFORE INSERT ON cloud_storage_budget_reclaims
WHEN NOT EXISTS(
  SELECT 1 FROM cloud_storage_budget_reclaims
  WHERE kind = NEW.kind AND book_id = NEW.book_id AND source_id = NEW.source_id
)
BEGIN
  SELECT (CASE
    WHEN EXISTS(
      SELECT 1 FROM cloud_pending_fences f
      WHERE f.kind = NEW.kind AND f.book_id = NEW.book_id AND f.source_id = NEW.source_id
        AND (
          f.status IN ('fencing', 'reclaimed')
          OR (
            SELECT COUNT(*) FROM cloud_storage_budget_pending_reclaims p
            WHERE p.kind = NEW.kind AND p.book_id = NEW.book_id AND p.source_id = NEW.source_id
          ) >= f.generation
        )
    ) THEN RAISE(ABORT, 'invalid_budget_reclaim')
    WHEN NEW.kind = 'book' AND (
      NEW.source_id <> ''
      OR NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id = NEW.book_id)
      OR NOT EXISTS(SELECT 1 FROM cloud_books WHERE id = NEW.book_id AND bytes = NEW.bytes)
    ) THEN RAISE(ABORT, 'invalid_budget_reclaim')
    WHEN NEW.kind = 'original' AND (
      NOT EXISTS(SELECT 1 FROM cloud_book_deletions WHERE id = NEW.book_id)
      OR NOT EXISTS(SELECT 1 FROM cloud_originals WHERE book_id = NEW.book_id AND source_id = NEW.source_id AND bytes = NEW.bytes)
      OR EXISTS(SELECT 1 FROM cloud_original_budget_repairs WHERE book_id = NEW.book_id AND source_id = NEW.source_id)
      OR EXISTS(
        SELECT 1 FROM cloud_epub_original_refs r
        WHERE r.owner_book_id = NEW.book_id AND r.owner_source_id = NEW.source_id
          AND NOT EXISTS(SELECT 1 FROM cloud_book_deletions d WHERE d.id = r.book_id)
      )
      OR EXISTS(SELECT 1 FROM cloud_original_parts p WHERE p.book_id = NEW.book_id AND p.source_id = NEW.source_id)
    ) THEN RAISE(ABORT, 'invalid_budget_reclaim')
  END);
END;
