import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { config } from './config.js';
import { authenticate } from './middleware/auth.js';
import { correlation, csrfGuard, notFound, errorHandler } from './middleware/common.js';
import authRouter from './routes/auth.js';
import usersRouter from './routes/users.js';
import { examsRouter, subjectsRouter, studentsRouter, registrationsRouter } from './routes/master.js';
import barcodesRouter from './routes/barcodes.js';
import scansRouter from './routes/scans.js';
import papersRouter from './routes/papers.js';
import { assignmentsRouter, correctionsRouter, marksRouter, approvalsRouter } from './routes/workflow.js';
import { reportsRouter, auditRouter } from './routes/reports.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(correlation);
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'"], scriptSrc: ["'self'"], frameSrc: ["'self'"], objectSrc: ["'self'"],
    } },
  }));
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(csrfGuard);
  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.use('/auth', authRouter);
  api.use(authenticate); // everything below needs a signed-in user; each route also checks role
  api.use('/users', usersRouter);
  api.use('/examinations', examsRouter);
  api.use('/subjects', subjectsRouter);
  api.use('/students', studentsRouter);
  api.use('/registrations', registrationsRouter);
  api.use('/barcodes', barcodesRouter);
  api.use('/scans', scansRouter);
  api.use('/papers', papersRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/corrections', correctionsRouter);
  api.use('/marks', marksRouter);
  api.use('/approvals', approvalsRouter);
  api.use('/reports', reportsRouter);
  api.use('/audit-logs', auditRouter);
  app.use('/api/v1', api, notFound);

  // Serve the built React app in production
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (req, res, next) => (req.path.startsWith('/api') ? next() : res.sendFile(path.join(dist, 'index.html'))));
  }
  app.use(errorHandler);
  return app;
}
