import { Router } from 'express';
import { z } from 'zod';
import { pool } from './db.js';
import { config } from './config.js';
import { requireAuth, type AuthedRequest } from './auth.js';
import { ai, type SourceForPrompt } from './ai.js';

export const NOT_FOUND = "I couldn't find this in your documents, so I won't guess. Try rephrasing, or upload the document that covers it.";

interface Candidate {
  id: string;
  document_id: string;
  filename: string;
  version: number;
  page: number | null;
  content: string;
  embedding: number[];
}

function cosine(a: number[], b: number[]) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]; // vectors are stored normalized
  return s;
}

/**
 * Hybrid retrieval over the user's own, latest, ready documents only.
 * Vector similarity finds paraphrases; Postgres full-text finds exact terms, codes and numbers
 * (which embeddings are weak at, and which tables are full of). Results are merged with
 * reciprocal rank fusion.
 */
export async function retrieve(userId: string, question: string) {
  const [qVec] = await ai().embed([question], 'query');

  const { rows } = await pool.query<Candidate>(
    `SELECT c.id, c.document_id, d.filename, d.version, c.page, c.content, c.embedding
       FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE c.user_id = $1 AND d.user_id = $1 AND d.is_latest AND d.status = 'ready'`,
    [userId],
  );
  if (!rows.length) return { sources: [] as (Candidate & { score: number })[], bestSimilarity: 0, keywordHits: 0 };

  const byVector = rows
    .map((r) => ({ ...r, sim: cosine(qVec, r.embedding) }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 20);

  // OR the question's terms together (AND would miss natural questions like "how many days do I get"),
  // then keep only chunks that match at least two distinct terms (or the only term, for 1-word queries).
  const kw = await pool.query<{ id: string; content: string }>(
    `WITH q AS (
       SELECT NULLIF(replace(plainto_tsquery('english', $2)::text, '&', '|'), '')::tsquery AS query
     )
     SELECT c.id, c.content FROM chunks c JOIN documents d ON d.id = c.document_id, q
      WHERE q.query IS NOT NULL AND c.user_id = $1 AND d.is_latest AND d.status = 'ready'
        AND c.tsv @@ q.query
      ORDER BY ts_rank_cd(c.tsv, q.query) DESC LIMIT 20`,
    [userId, question],
  );
  const terms = await queryTerms(question);
  const kwRows = kw.rows.filter((r) => {
    const tsv = r.content.toLowerCase();
    const hits = terms.filter((t) => tsv.includes(t)).length;
    return hits >= Math.min(2, terms.length);
  });

  const score = new Map<string, number>();
  byVector.forEach((r, i) => score.set(r.id, (score.get(r.id) ?? 0) + 1 / (60 + i)));
  kwRows.forEach((r, i) => score.set(r.id, (score.get(r.id) ?? 0) + 1 / (60 + i)));

  const byId = new Map(rows.map((r) => [r.id, r]));
  const sources = [...score.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, config.topK)
    .map(([id, s]) => ({ ...byId.get(id)!, score: s }));

  return { sources, bestSimilarity: byVector[0]?.sim ?? 0, keywordHits: kwRows.length };
}

/** Stemmed query terms (as Postgres sees them), used to require a real keyword overlap. */
async function queryTerms(question: string): Promise<string[]> {
  const { rows } = await pool.query(`SELECT array_to_string(tsvector_to_array(to_tsvector('english', $1)), ' ') AS t`, [question]);
  return String(rows[0]?.t ?? '').split(' ').filter((t) => t.length > 2);
}

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.post('/', async (req: AuthedRequest, res) => {
  const parsed = z.object({ question: z.string().trim().min(2).max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please type a question' });
  const question = parsed.data.question;

  const ready = await pool.query(`SELECT 1 FROM documents WHERE user_id = $1 AND is_latest AND status = 'ready' LIMIT 1`, [req.userId]);
  if (!ready.rowCount) return res.status(400).json({ error: 'Upload a document first, then ask questions about it.' });

  let retrieved;
  try {
    retrieved = await retrieve(req.userId!, question);
  } catch (e) {
    console.error('retrieval failed', e);
    return res.status(503).json({ error: 'The AI service is busy right now. Please try again in a minute.' });
  }
  const { sources, bestSimilarity, keywordHits } = retrieved;

  let found = false;
  let answer = NOT_FOUND;
  let cited: typeof sources = [];

  // Gate 1: nothing relevant retrieved, so don't even ask the model (it would be tempted to guess).
  const relevant = sources.length && (bestSimilarity >= config.minSimilarity || keywordHits > 0);
  if (relevant) {
    const promptSources: SourceForPrompt[] = sources.map((s, i) => ({ n: i + 1, filename: s.filename, page: s.page, content: s.content }));
    let result;
    try {
      result = await ai().answer(question, promptSources);
    } catch (e) {
      console.error('answer failed', e);
      return res.status(503).json({ error: 'The AI service is busy right now. Please try again in a minute.' });
    }
    // Gate 2: the model must say it found the answer AND cite real excerpts.
    const valid = [...new Set(result.citations.filter((n) => n >= 1 && n <= sources.length))];
    if (result.found && valid.length && result.answer.trim()) {
      found = true;
      // renumber citations to 1..k in the order they are shown
      const map = new Map(valid.map((n, i) => [n, i + 1]));
      answer = result.answer.replace(/\[(\d+)\]/g, (m, n) => (map.has(Number(n)) ? `[${map.get(Number(n))}]` : ''));
      cited = valid.map((n) => sources[n - 1]);
      // some models list citations but forget the inline markers; add them so every answer shows its sources
      if (!/\[\d+\]/.test(answer)) answer = `${answer.trim()} ${cited.map((_, i) => `[${i + 1}]`).join('')}`;
    }
  }

  const out = cited.map((s, i) => ({
    n: i + 1,
    documentId: s.document_id,
    filename: s.filename,
    version: s.version,
    page: s.page,
    excerpt: s.content,
  }));
  const docIds = [...new Set(cited.map((s) => s.document_id))];
  const { rows } = await pool.query(
    `INSERT INTO turns (user_id, question, answer, found, sources, doc_ids) VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, created_at`,
    [req.userId, question, answer, found, JSON.stringify(out), docIds],
  );
  res.json({ id: rows[0].id, question, answer, found, sources: out, created_at: rows[0].created_at });
});

chatRouter.get('/history', async (req: AuthedRequest, res) => {
  const { rows } = await pool.query(
    'SELECT id, question, answer, found, sources, created_at FROM turns WHERE user_id = $1 ORDER BY created_at ASC LIMIT 200',
    [req.userId],
  );
  res.json({ turns: rows });
});

chatRouter.delete('/history', async (req: AuthedRequest, res) => {
  await pool.query('DELETE FROM turns WHERE user_id = $1', [req.userId]);
  res.json({ ok: true });
});
