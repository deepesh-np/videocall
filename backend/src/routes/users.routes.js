/** @format */

import { Router } from 'express';
import {
  addToHistory,
  getCurrentUser,
  getUserHistory,
  login,
  logout,
  register,
  requireAuth,
} from '../controllers/user.controller.js';

const router = Router();

// Simple in-memory rate limiter for auth routes (window: 15 min)
const authAttempts = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_REQUESTS = 40;

const authRateLimiter = (req, res, next) => {
  const key = req.ip || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = authAttempts.get(key);

  if (!entry || now > entry.resetAt) {
    authAttempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return next();
  }

  if (entry.count >= RATE_MAX_REQUESTS) {
    return res.status(429).json({
      message: 'Too many attempts. Please wait a few minutes and try again.',
    });
  }

  entry.count += 1;
  return next();
};

// Periodically prune expired rate-limit entries to prevent unbounded memory growth
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of authAttempts.entries()) {
    if (now > entry.resetAt) {
      authAttempts.delete(key);
    }
  }
}, RATE_WINDOW_MS).unref();

router.post('/login', authRateLimiter, login);
router.post('/register', authRateLimiter, register);
router.get('/me', requireAuth, getCurrentUser);
router.post('/logout', requireAuth, logout);
router.post('/add_to_activity', requireAuth, addToHistory);
router.get('/get_all_activity', requireAuth, getUserHistory);

export default router;
