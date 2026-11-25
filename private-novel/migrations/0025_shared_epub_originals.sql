-- One physical original has any number of logical, book-scoped references.
CREATE TABLE cloud_epub_original_refs (
  book_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  owner_book_id TEXT NOT NULL,
  owner_source_id TEXT NOT NULL,
  descriptor_json TEXT NOT NULL CHECK(length(descriptor_json)<=16384),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(book_id,source_id),
  FOREIGN KEY(owner_book_id,owner_source_id) REFERENCES cloud_originals(book_id,source_id)
);
CREATE INDEX cloud_epub_original_refs_owner ON cloud_epub_original_refs(owner_book_id,owner_source_id,book_id);
CREATE INDEX cloud_epub_originals_hash ON cloud_originals(sha256,bytes)
  WHERE json_extract(descriptor_json,'$.sharedEpub')=1;

CREATE TRIGGER cloud_epub_original_refs_original_insert BEFORE INSERT ON cloud_originals
WHEN EXISTS(SELECT 1 FROM cloud_epub_original_refs WHERE book_id=NEW.book_id AND source_id=NEW.source_id)
BEGIN SELECT RAISE(ABORT,'immutable_original_descriptor'); END;

CREATE TRIGGER cloud_epub_originals_total_count BEFORE INSERT ON cloud_originals
WHEN NOT EXISTS(SELECT 1 FROM cloud_originals WHERE book_id=NEW.book_id AND source_id=NEW.source_id)
 AND (SELECT COUNT(*) FROM cloud_originals WHERE book_id=NEW.book_id)
     +(SELECT COUNT(*) FROM cloud_epub_original_refs WHERE book_id=NEW.book_id)>=100
BEGIN SELECT RAISE(ABORT,'original_count_exceeded'); END;
