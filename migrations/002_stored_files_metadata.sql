DO $$
BEGIN
  IF (SELECT count(*) FROM stored_files) > 0 THEN
    RAISE EXCEPTION 'stored_files is not empty; use a backfill migration instead';
  END IF;
END $$;

ALTER TABLE stored_files
  ADD COLUMN mime_type TEXT NOT NULL,
  ADD COLUMN byte_size INTEGER NOT NULL,
  ADD COLUMN sha256 TEXT NOT NULL,
  ADD CONSTRAINT stored_files_byte_size_matches CHECK (byte_size = octet_length(bytes)),
  ADD CONSTRAINT stored_files_sha256_matches CHECK (sha256 = encode(sha256(bytes), 'hex'));

CREATE INDEX stored_files_sha256_idx ON stored_files (sha256);
