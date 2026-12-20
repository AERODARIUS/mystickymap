import express from 'express';
import http from 'node:http';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import { verifyFraudDefenseAssessment } from './server/fraudDefenseVerify';

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT ?? 3000);
  const httpServer = http.createServer(app);

  app.use(express.json());

  // Gemini API proxy
  app.post('/api/gemini', async (req, res) => {
    try {
      const { prompt } = req.body;
      const apiKey = process.env.GEMINI_API_KEY;

      if (!apiKey) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not set' });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents: prompt
      });

      res.json({ text: response.text });
    } catch (error) {
      console.error('Gemini API error:', error);
      res.status(500).json({ error: 'Failed to generate content' });
    }
  });

  // API routes
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', serverTimeMs: Date.now() });
  });

  app.post('/api/fraud-defense/verify', async (req, res) => {
    const result = await verifyFraudDefenseAssessment(req.body ?? {});
    res.status(result.statusCode).json(result.body);
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });

    vitePromise.catch((err) => {
      console.error('Failed to initialize Vite dev server:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.get('/version.json', (_req, res) => {
      res.set('Cache-Control', 'no-store, max-age=0').sendFile(path.join(distPath, 'version.json'));
    });
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
