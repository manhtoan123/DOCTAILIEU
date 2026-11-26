-- Roll back migration 0024 catalog invalidation.
DROP TRIGGER IF EXISTS catalog_meta_cloud_books_insert;
DROP TRIGGER IF EXISTS catalog_meta_cloud_books_update;
DROP TRIGGER IF EXISTS catalog_meta_cloud_book_deletions_insert;
DROP TRIGGER IF EXISTS catalog_meta_cloud_book_deletions_delete;
DROP TRIGGER IF EXISTS catalog_meta_shared_state_insert;
DROP TRIGGER IF EXISTS catalog_meta_shared_state_update;
DROP TRIGGER IF EXISTS catalog_meta_shared_state_delete;
DROP TABLE IF EXISTS catalog_meta;
