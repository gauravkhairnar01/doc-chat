# DocChat – chat with your documents

Sign up, upload your own documents (PDF, DOCX, TXT, MD, CSV) and ask questions in plain language.
Every answer links to the exact passage (file, version, page) it came from, and if the answer is not in
your documents the app says so instead of guessing.

**Live demo:** https://docchat-utzv.onrender.com · **Demo video (1 min):** [docs/demo.mp4](docs/demo.mp4) (free hosting: the first request after idle can take ~1 minute) · **Stack:** TypeScript · Next.js + Tailwind (UI) · Express (API) ·
PostgreSQL · Google Gemini (embeddings + answers)

---

## Run it

**One command (Docker):**
```bash
GEMINI_API_KEY=your-key docker compose up --build
# open http://localhost:8080
```
Get a free key at https://aistudio.google.com/apikey.

**Without Docker (dev mode):** needs Node 22 and a Postgres database.
```bash
cd server && npm install && DATABASE_URL=postgres://... GEMINI_API_KEY=... npm run dev   # API on :4000
cd web && npm install && npm run dev                                                    # UI on :3000
```

**Tests (no API key needed):**
```bash
cd server
AI_PROVIDER=fake DATABASE_URL=postgres://... npm run dev   # in one terminal
BASE=http://localhost:4000 DOCS=../testdocs npm test       # in another
```
The smoke test signs up two users and checks: answers with sources, refusal on unanswerable questions,
user isolation, table extraction (PDF and DOCX), versioning (v2 replaces v1) and deletion.

**Deploy:** the repo includes a Render Blueprint (`render.yaml`): one Docker web service + one Postgres
database. Only `GEMINI_API_KEY` has to be entered by hand.

---

## How it works

```
upload ─► extract text per page ─► chunk (per page, on line boundaries) ─► embed ─► Postgres
question ─► embed + keyword search (user's latest docs only) ─► top 8 excerpts ─► Gemini (JSON, must cite) ─► validate ─► answer + sources
```

1. **Extraction keeps tables readable.** PDFs are read with pdf.js and lines are rebuilt from text
   positions; a wide horizontal gap becomes ` | `, so a table row reads `North | 12.4 | 13.1 | 14.2`
   instead of loose numbers. DOCX tables are converted the same way.
2. **Chunks never cross pages**, so every citation has an exact page number.
3. **Hybrid retrieval.** Vector similarity finds paraphrases; Postgres full-text search finds exact
   names, codes and numbers, which embeddings are weak at and which tables are full of. The two
   rankings are merged with reciprocal rank fusion.
4. **Two gates before an answer is shown:**
   - if nothing relevant is retrieved, the model is not called at all;
   - the model must return `found: true` **and** cite excerpts that were actually provided. Anything
     else (no citations, invented citation numbers, unparseable output) becomes "I couldn't find this
     in your documents".
5. **Answers show their sources**: click a `[1]` badge to see the excerpt, file name, version and page.

## Decisions and trade-offs (mapped to what users told us)

| User said | Decision |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where it came from." | Citations are mandatory and validated server-side; no citation = no answer. Temperature 0. Clear "not found" state in amber so it is never mistaken for an answer. |
| "My documents are private." | Every DB query filters by the user id from a signed, httpOnly session cookie. Original files are processed in memory and never stored; only extracted text chunks are kept. |
| "I upload newer versions; answers must not come from the old one." | Same file name = same document, new version. The switch is atomic: the new version becomes active only when fully processed, and from then on only it is searched. Old versions stay listed (and deletable) but are never used. |
| "My files are long PDFs full of tables." | Position-aware PDF extraction that keeps rows and columns, plus keyword search for exact figures. |
| "Half my documents were written by other people." | Document text is treated as untrusted data: the prompt tells the model to ignore instructions inside excerpts, and the answer must still be backed by cited excerpts. |
| "When I delete something, I expect it to be gone." | Hard delete in one transaction: all versions, all chunks, and every chat answer that cited the document. |

**The decision I'd defend hardest:** refusing to answer unless the answer is backed by validated
citations. It makes the app say "I couldn't find this" more often, but users told us a wrong answer is
worse than none, and every answer they do get can be checked in one click.

## What I chose not to build (yet) and why

- **OCR for scanned PDFs.** Image-only PDFs fail with a clear message. OCR adds cost and a new failure mode; worth it once users actually upload scans.
- **Streaming answers.** Answers arrive in one piece (a few seconds). Streaming makes it harder to validate citations before the user sees the text.
- **Multi-turn memory.** Each question is answered on its own, so an answer can never lean on an earlier, unchecked answer.
- **Sharing documents between users, teams, SSO, password reset.** Out of scope for a first version.
- **Vector index (pgvector).** Similarity is computed in the API over the user's own chunks. That is fine for personal document sets (thousands of chunks) and works on any Postgres; at larger scale I'd move to pgvector + HNSW.
- **Background job queue.** Ingestion runs in the API process after responding. A restart mid-upload leaves a "processing" version; a queue (e.g. BullMQ) is the next step.

## Biggest risks

1. **Extraction quality on unusual PDFs** (multi-column layouts, merged table cells, scanned pages). This is where wrong answers start. Mitigation: show the exact excerpt so users can verify; add OCR and layout-aware parsing next.
2. **Prompt injection from documents** written by others. Mitigated (untrusted-data prompt + mandatory citations) but not eliminated.
3. **Model availability and limits.** The free Gemini tier has rate limits; large uploads are embedded in batches with retry and backoff.
4. **Ingestion is in-process.** See above; a queue removes the risk of half-processed uploads after restarts.
5. **Free hosting** sleeps when idle, so the first request can take ~1 minute.

## AI setup

Built with **Claude (Claude Code style workflow)** as a pair programmer. The working rules the assistant followed are in
[`CLAUDE.md`](CLAUDE.md): the five non-negotiables from the user research, privacy filtering on every query, and
"keep the smoke test green".

**Where the AI was wrong and how it was caught:**
- **Table extraction.** The first version of the PDF line rebuilder only inserted a column separator for gaps wider
  than 12 units, so table rows came out as `North | 12.4 13.1 14.2 15.0`, with the quarters glued together. A test PDF with a
  revenue table showed it immediately; the threshold now scales with character width and every cell is separated.
- **Keyword search too strict.** Postgres `websearch_to_tsquery` ANDs every word, so a natural question like "How many
  days of paid leave does each employee get?" matched nothing (the doc never says "get"). The smoke test failed; the
  query now ORs the terms and requires at least two to match.
- **UI crash on navigation.** An effect written as `useEffect(() => el.scrollIntoView(...))` implicitly returned the
  value of `scrollIntoView()`, which newer Chrome returns as a Promise; React then tried to call it as a cleanup function
  ("h is not a function"). Found with a Playwright end-to-end run and fixed by using a block body.

- **Gemini model names and latency.** The first deploy used a model alias the API rejected (404), then the next
  choice was overloaded (503) and its long "thinking" hit the API deadline (504). Production logs showed each step. The
  provider now reads the available models from ListModels, starts with fast models, caps thinking, times out after 40s and
  falls through to the next model, and the UI shows a clear "service busy" message instead of a generic error.

- **Batch embeddings collapsed into one.** The code sent all chunks of a document in one embedding request. With the
  multimodal `gemini-embedding-2`, multiple items in one request produce a single combined embedding, so any document
  with more than one chunk failed with "Embedding count mismatch". A one-chunk text file had passed; a 2-page PDF in the
  final run-through exposed it. Chunks are now embedded one per request, five at a time.

## Project structure

```
server/src
  index.ts      Express app; proxies non-API routes to the Next.js server in production
  auth.ts       signup / login / logout, signed httpOnly session cookie
  documents.ts  upload, versioning, background ingestion, delete
  extract.ts    PDF / DOCX / text extraction that keeps table rows
  chunk.ts      page-aware chunking
  chat.ts       hybrid retrieval, answer gates, chat history
  ai.ts         Gemini provider (+ offline fake provider for tests)
  smoke.ts      end-to-end test
web/
  app/          pages: / (app), /login, /signup
  components/   DocumentsPanel, Chat, AuthForm
testdocs/       sample files used by the smoke test
```
