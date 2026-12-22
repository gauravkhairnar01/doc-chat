import express from 'express';
import cookieParser from 'cookie-parser';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { config } from './config.js';
import { migrate } from './db.js';
import { authRouter } from './auth.js';
import { documentsRouter } from './documents.js';
import { chatRouter } from './chat.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // In production one container serves everything: the API here, the Next.js UI behind this proxy.
  if (config.webUrl) app.use(createProxyMiddleware({ target: config.webUrl, changeOrigin: false, ws: true }));

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File is larger than ${config.maxUploadMb} MB` });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  });
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  await migrate();
  createApp().listen(config.port, () => console.log(`API listening on :${config.port}`));
}
