-- The pieces of a file over 25 MB (handlers/blob-parts.ts). Each is AES-GCM ciphertext from ctx.seal, like files_blob.bytes.
CREATE TABLE IF NOT EXISTS files_blob_part (
  blob_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  hash TEXT NOT NULL,
  key_id TEXT NOT NULL,
  nonce TEXT NOT NULL,
  bytes TEXT NOT NULL,
  PRIMARY KEY (blob_id, n)
);
