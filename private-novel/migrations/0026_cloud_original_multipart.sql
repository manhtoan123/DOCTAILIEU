CREATE TABLE cloud_original_multipart (
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  upload_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  recovering_legacy INTEGER NOT NULL DEFAULT 0 CHECK(recovering_legacy IN (0,1)),
  verified_version TEXT,
  PRIMARY KEY(book_id,source_id),
  FOREIGN KEY(book_id,source_id) REFERENCES cloud_originals(book_id,source_id)
);

CREATE TABLE cloud_original_multipart_receipts (
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  part INTEGER NOT NULL CHECK(part BETWEEN 1 AND 256),
  bytes INTEGER NOT NULL CHECK(bytes BETWEEN 1 AND 16777216),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  etag TEXT NOT NULL,
  PRIMARY KEY(book_id,source_id,part),
  FOREIGN KEY(book_id,source_id) REFERENCES cloud_original_multipart(book_id,source_id) ON DELETE CASCADE
);

CREATE TRIGGER cloud_original_multipart_exclusive BEFORE INSERT ON cloud_original_multipart
WHEN NEW.recovering_legacy=0 AND EXISTS(SELECT 1 FROM cloud_original_parts p WHERE p.book_id=NEW.book_id AND p.source_id=NEW.source_id)
BEGIN SELECT RAISE(ABORT,'legacy_original_has_parts'); END;

CREATE TRIGGER cloud_original_parts_exclude_multipart BEFORE INSERT ON cloud_original_parts
WHEN EXISTS(SELECT 1 FROM cloud_original_multipart m WHERE m.book_id=NEW.book_id AND m.source_id=NEW.source_id)
BEGIN SELECT RAISE(ABORT,'original_uses_multipart'); END;
