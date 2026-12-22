import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: /sslmode=require|render\.com|neon\.tech/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
});

export async function migrate() {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- One row per uploaded file version. A "document" is all versions sharing doc_key.
    CREATE TABLE IF NOT EXISTS documents (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_key TEXT NOT NULL,              -- normalized filename, groups versions
      filename TEXT NOT NULL,
      version INT NOT NULL,
      is_latest BOOLEAN NOT NULL DEFAULT true,
      status TEXT NOT NULL DEFAULT 'processing', -- processing | ready | failed
      error TEXT,
      pages INT,
      chunk_count INT DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, doc_key, version)
    );
    CREATE INDEX IF NOT EXISTS documents_user_idx ON documents(user_id, is_latest);

    CREATE TABLE IF NOT EXISTS chunks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      idx INT NOT NULL,
      page INT,
      content TEXT NOT NULL,
      embedding REAL[] NOT NULL,
      tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
    );
    CREATE INDEX IF NOT EXISTS chunks_user_idx ON chunks(user_id);
    CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING GIN(tsv);

    -- A question + answer pair. doc_ids = documents the answer cited,
    -- so deleting a document also deletes answers built from it.
    CREATE TABLE IF NOT EXISTS turns (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      found BOOLEAN NOT NULL,
      sources JSONB NOT NULL DEFAULT '[]',
      doc_ids UUID[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS turns_user_idx ON turns(user_id, created_at);
  `);
}
