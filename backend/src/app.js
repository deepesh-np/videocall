/** @format */
import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import cors from 'cors';

import { connectToSocket } from './controllers/socketManager.js';
import userRoutes from './routes/users.routes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDistPath = path.resolve(__dirname, '../../frontend/dist');

const app = express();
const server = createServer(app);
const io = connectToSocket(server);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.set('port', PORT);

// Security headers (omits X-Frame-Options so embedded preview iframes render cleanly)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self)'
  );
  next();
});

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : null;

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || !allowedOrigins || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: false,
  })
);

app.use(express.json({ limit: '40kb' }));
app.use(express.urlencoded({ limit: '40kb', extended: true }));

// Health check for load balancers / readiness probes
app.get('/api/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    storage: mongoose.connection.readyState === 1 ? 'mongodb' : 'memory',
  });
});

app.use('/api/v1/users', userRoutes);

// Express error middleware to handle malformed JSON or offline DB queries gracefully
app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON request body' });
  }
  if (
    err?.name === 'MongooseError' ||
    err?.name === 'MongoNetworkError' ||
    err?.message?.includes('buffering timed out')
  ) {
    console.warn('[Apna Video Call] Database offline — returning fallback response');
    if (req.method === 'GET') {
      return res.json(req.path.endsWith('s') || req.path.endsWith('s/') ? [] : {});
    }
    return res
      .status(503)
      .json({ message: 'Service temporarily unavailable (database offline)' });
  }
  console.error('[Apna Video Call] Unhandled request error:', err?.message || err);
  return res.status(500).json({ message: 'Internal server error' });
});

// Serve built Vite frontend after API routes
if (fs.existsSync(frontendDistPath)) {
  app.use(
    express.static(frontendDistPath, {
      maxAge: '1h',
      index: false,
    })
  );
  app.use((req, res, next) => {
    if (
      req.method === 'GET' &&
      !req.path.startsWith('/api') &&
      !req.path.startsWith('/socket.io')
    ) {
      return res.sendFile(path.join(frontendDistPath, 'index.html'));
    }
    next();
  });
}

const shutdown = (signal) => {
  console.log(`Received ${signal}, shutting down gracefully...`);
  io.close();
  server.close(async () => {
    try {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.connection.close();
      }
    } catch {
      // Ignore close errors during shutdown
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

const start = async () => {
  mongoose.set('bufferCommands', false);
  const mongoUrl = process.env.MONGODB_URL || process.env.MONGODB_URI;
  if (mongoUrl) {
    try {
      await mongoose.connect(mongoUrl, { serverSelectionTimeoutMS: 3000 });
      console.log('MongoDB connected');
    } catch (err) {
      console.warn('MongoDB unavailable — using in-memory store:', err.message);
    }
  } else {
    console.warn('MONGODB_URL not set — using in-memory store');
  }

  server.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
};

start();
