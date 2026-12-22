export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/docchat',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  isProd: process.env.NODE_ENV === 'production',
  // AI provider: "gemini" in real use, "fake" for offline tests (deterministic, no network)
  aiProvider: (process.env.AI_PROVIDER || 'gemini') as 'gemini' | 'fake',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  chatModel: process.env.GEMINI_CHAT_MODEL || 'gemini-flash-latest',
  embedModel: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-2',
  embedDims: Number(process.env.EMBED_DIMS || 768),
  // Where the Next.js server listens when both run in one container
  webUrl: process.env.WEB_INTERNAL_URL || '',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 20),
  // Retrieval tuning
  topK: 8,
  minSimilarity: Number(process.env.MIN_SIMILARITY || 0.45),
};
