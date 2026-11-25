-- Album format totals use ready originals and logical EPUB references.
CREATE TRIGGER IF NOT EXISTS catalog_original_ready_insert
AFTER INSERT ON cloud_originals WHEN NEW.state='ready'
BEGIN
  UPDATE catalog_meta SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_original_ready_update
AFTER UPDATE OF state ON cloud_originals WHEN NEW.state<>OLD.state
BEGIN
  UPDATE catalog_meta SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_original_ready_delete
AFTER DELETE ON cloud_originals WHEN OLD.state='ready'
BEGIN
  UPDATE catalog_meta SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_epub_ref_insert
AFTER INSERT ON cloud_epub_original_refs
BEGIN
  UPDATE catalog_meta SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER IF NOT EXISTS catalog_epub_ref_delete
AFTER DELETE ON cloud_epub_original_refs
BEGIN
  UPDATE catalog_meta SET revision=revision+1 WHERE id=1;
END;

