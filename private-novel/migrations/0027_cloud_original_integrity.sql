ALTER TABLE cloud_original_multipart ADD COLUMN integrity_version TEXT;
ALTER TABLE cloud_original_multipart ADD COLUMN integrity_offset INTEGER NOT NULL DEFAULT 0 CHECK(integrity_offset>=0);
ALTER TABLE cloud_original_multipart ADD COLUMN integrity_state TEXT CHECK(integrity_state IS NULL OR length(integrity_state)=64);
