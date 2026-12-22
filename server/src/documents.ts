import { Router } from 'express';
import multer from 'multer';
import { pool } from './db.js';
import { config } from './config.js';
import { requireAuth, type AuthedRequest } from './auth.js';
import { extractText, SUPPORTED_EXTENSIONS } from './extract.js';
import { chunkPages } from './chunk.js';
import { ai } from './ai.js';

const upload = multer({
  storage: multer.memoryStorage(), // the original file is never written to disk
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
});

/** Same file name (ignoring case and spacing) = same document, so re-uploading creates a new version. */
export function docKeyFor(filename: string) {
  return filename.trim().toLowerCase().replace(/\s+/g, ' ');
}

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get('/', async (req: AuthedRequest, res) => {
  const { rows } = await pool.query(
    `SELECT id, doc_key, filename, version, is_latest, status, error, pages, chunk_count, created_at
       FROM documents WHERE user_id = $1 ORDER BY doc_key, version DESC`,
    [req.userId],
  );
  // group versions under each document
  const docs = new Map<string, any>();
  for (const r of rows) {
    if (!docs.has(r.doc_key)) docs.set(r.doc_key, { docKey: r.doc_key, versions: [] });
    docs.get(r.doc_key).versions.push(r);
  }
  const list = [...docs.values()].map((d) => {
    const active = d.versions.find((v: any) => v.is_latest) ?? null;
    const processing = d.versions.find((v: any) => v.status === 'processing') ?? null;
    return { ...d, active, processing, filename: (active ?? d.versions[0]).filename };
  });
  list.sort((a, b) => +new Date(b.versions[0].created_at) - +new Date(a.versions[0].created_at));
  res.json({ documents: list });
});

documentsRouter.post('/', upload.single('file'), async (req: AuthedRequest, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'No file uploaded' });
  const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    return res.status(400).json({ error: `Unsupported file type .${ext}. Use ${SUPPORTED_EXTENSIONS.join(', ')}.` });
  }
  // "replaces" lets a user upload v2 under a different file name
  const docKey = typeof req.body?.replaces === 'string' && req.body.replaces ? req.body.replaces : docKeyFor(filename);

  const { rows } = await pool.query(
    `INSERT INTO documents (user_id, doc_key, filename, version, is_latest, status)
     VALUES ($1, $2, $3,
       COALESCE((SELECT MAX(version) FROM documents WHERE user_id = $1 AND doc_key = $2), 0) + 1,
       false, 'processing')
     RETURNING id, version`,
    [req.userId, docKey, filename],
  );
  const doc = rows[0];
  res.status(202).json({ id: doc.id, docKey, version: doc.version, status: 'processing' });

  // Ingest after responding; the UI polls the list for status.
  ingest(req.userId!, doc.id, docKey, filename, file.buffer).catch(() => {});
});

async function ingest(userId: string, docId: string, docKey: string, filename: string, buf: Buffer) {
  try {
    const pages = await extractText(filename, buf);
    const chunks = chunkPages(pages);
    if (!chunks.length) throw new Error('No readable text found. Scanned/image-only PDFs are not supported yet.');
    const vectors = await ai().embed(chunks.map((c) => c.content), 'document');

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // the document may have been deleted while it was processing
      const still = await client.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [docId]);
      if (!still.rowCount) {
        await client.query('ROLLBACK');
        return;
      }
      for (let i = 0; i < chunks.length; i++) {
        await client.query(
          'INSERT INTO chunks (document_id, user_id, idx, page, content, embedding) VALUES ($1,$2,$3,$4,$5,$6)',
          [docId, userId, i, chunks[i].page, chunks[i].content, vectors[i]],
        );
      }
      // Switch versions atomically: answers move to the new version the moment it is ready,
      // and never come from the old one afterwards.
      await client.query('UPDATE documents SET is_latest = false WHERE user_id = $1 AND doc_key = $2', [userId, docKey]);
      await client.query(
        `UPDATE documents SET is_latest = true, status = 'ready', pages = $2, chunk_count = $3 WHERE id = $1`,
        [docId, pages.filter((p) => p.page !== null).length || null, chunks.length],
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e: any) {
    await pool.query(`UPDATE documents SET status = 'failed', error = $2 WHERE id = $1`, [docId, String(e?.message ?? e).slice(0, 300)]);
  }
}

/** Delete a whole document: every version, every chunk, and every answer that cited it. */
documentsRouter.delete('/:docKey', async (req: AuthedRequest, res) => {
  const docKey = String(req.params.docKey);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT id FROM documents WHERE user_id = $1 AND doc_key = $2', [req.userId, docKey]);
    const ids = rows.map((r) => r.id);
    if (!ids.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Document not found' });
    }
    await client.query('DELETE FROM turns WHERE user_id = $1 AND doc_ids && $2::uuid[]', [req.userId, ids]);
    await client.query('DELETE FROM documents WHERE user_id = $1 AND id = ANY($2::uuid[])', [req.userId, ids]); // chunks cascade
    await client.query('COMMIT');
    res.json({ deleted: ids.length });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

/** Delete a single old version. */
documentsRouter.delete('/version/:id', async (req: AuthedRequest, res) => {
  const { rows } = await pool.query('SELECT is_latest FROM documents WHERE id = $1 AND user_id = $2', [req.params.id, req.userId]);
  if (!rows[0]) return res.status(404).json({ error: 'Version not found' });
  if (rows[0].is_latest) return res.status(400).json({ error: 'Delete the whole document to remove the active version' });
  await pool.query('DELETE FROM turns WHERE user_id = $1 AND $2::uuid = ANY(doc_ids)', [req.userId, req.params.id]);
  await pool.query('DELETE FROM documents WHERE id = $1 AND user_id = $2', [req.params.id, req.userId]);
  res.json({ ok: true });
});
