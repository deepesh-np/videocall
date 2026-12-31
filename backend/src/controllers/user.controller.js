/** @format */

import httpStatus from 'http-status';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { User } from '../models/user.model.js';
import { Meeting } from '../models/meeting.model.js';

// In-memory fallback repository used when MongoDB is unavailable (e.g., sandbox/offline dev)
const memoryUsers = new Map();
const memoryMeetings = [];

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;
const MEETING_CODE_REGEX = /^[a-zA-Z0-9_-]{3,64}$/;

const isDbConnected = () => mongoose.connection.readyState === 1;

const hashToken = (token) =>
  crypto.createHash('sha256').update(token).digest('hex');

const safeString = (value) => (typeof value === 'string' ? value.trim() : '');

const sanitizeUser = (user) => ({
  id: user._id ? String(user._id) : user.username,
  name: user.name,
  username: user.username,
});

const extractBearerToken = (req) => {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token.length >= 20 ? token : null;
};

const findUserByToken = async (rawToken) => {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  if (isDbConnected()) {
    return User.findOne({
      tokenHash,
      tokenExpiresAt: { $gt: now },
    });
  }

  for (const user of memoryUsers.values()) {
    if (
      user.tokenHash === tokenHash &&
      user.tokenExpiresAt &&
      user.tokenExpiresAt > now
    ) {
      return user;
    }
  }
  return null;
};

export const requireAuth = async (req, res, next) => {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res
        .status(httpStatus.UNAUTHORIZED)
        .json({ message: 'Authentication required' });
    }
    const user = await findUserByToken(token);
    if (!user) {
      return res
        .status(httpStatus.UNAUTHORIZED)
        .json({ message: 'Session expired or invalid. Please sign in again.' });
    }
    req.user = user;
    next();
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Authentication check failed' });
  }
};

const login = async (req, res) => {
  const rawUsername = safeString(req.body?.username).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!rawUsername || !password) {
    return res
      .status(httpStatus.BAD_REQUEST)
      .json({ message: 'Username and password are required' });
  }

  if (!USERNAME_REGEX.test(rawUsername) || password.length > 128) {
    return res
      .status(httpStatus.UNAUTHORIZED)
      .json({ message: 'Invalid username or password' });
  }

  try {
    const user = isDbConnected()
      ? await User.findOne({ username: rawUsername })
      : memoryUsers.get(rawUsername) ?? null;

    if (!user) {
      return res
        .status(httpStatus.UNAUTHORIZED)
        .json({ message: 'Invalid username or password' });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      return res
        .status(httpStatus.UNAUTHORIZED)
        .json({ message: 'Invalid username or password' });
    }

    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);
    const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    user.tokenHash = tokenHash;
    user.tokenExpiresAt = tokenExpiresAt;

    if (isDbConnected()) {
      await user.save();
    } else {
      memoryUsers.set(rawUsername, user);
    }

    return res.status(httpStatus.OK).json({
      token,
      expiresAt: tokenExpiresAt.toISOString(),
      user: sanitizeUser(user),
    });
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Unable to sign in right now' });
  }
};

const register = async (req, res) => {
  const name = safeString(req.body?.name);
  const rawUsername = safeString(req.body?.username).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!name || !rawUsername || !password) {
    return res
      .status(httpStatus.BAD_REQUEST)
      .json({ message: 'Full name, username, and password are required' });
  }

  if (name.length < 2 || name.length > 80) {
    return res
      .status(httpStatus.BAD_REQUEST)
      .json({ message: 'Full name must be between 2 and 80 characters' });
  }

  if (!USERNAME_REGEX.test(rawUsername)) {
    return res.status(httpStatus.BAD_REQUEST).json({
      message:
        'Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens',
    });
  }

  if (password.length < 8 || password.length > 128) {
    return res
      .status(httpStatus.BAD_REQUEST)
      .json({ message: 'Password must be at least 8 characters long' });
  }

  try {
    const existingUser = isDbConnected()
      ? await User.findOne({ username: rawUsername })
      : memoryUsers.get(rawUsername) ?? null;

    if (existingUser) {
      return res
        .status(httpStatus.CONFLICT)
        .json({ message: 'That username is already taken' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    if (isDbConnected()) {
      const newUser = new User({
        name,
        username: rawUsername,
        password: hashedPassword,
      });
      await newUser.save();
    } else {
      memoryUsers.set(rawUsername, {
        name,
        username: rawUsername,
        password: hashedPassword,
        tokenHash: null,
        tokenExpiresAt: null,
        createdAt: new Date(),
      });
    }

    return res
      .status(httpStatus.CREATED)
      .json({ message: 'Account created. Please sign in.' });
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Unable to create account right now' });
  }
};

const getCurrentUser = async (req, res) => {
  return res.status(httpStatus.OK).json({
    user: sanitizeUser(req.user),
    storageMode: isDbConnected() ? 'mongodb' : 'memory',
  });
};

const logout = async (req, res) => {
  try {
    const user = req.user;
    user.tokenHash = null;
    user.tokenExpiresAt = null;
    if (isDbConnected()) {
      await user.save();
    } else {
      memoryUsers.set(user.username, user);
    }
    return res.status(httpStatus.OK).json({ message: 'Signed out' });
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Unable to sign out right now' });
  }
};

const addToHistory = async (req, res) => {
  const meetingCode = safeString(req.body?.meeting_code || req.body?.meetingCode);
  const title = safeString(req.body?.title).slice(0, 100);

  if (!meetingCode || !MEETING_CODE_REGEX.test(meetingCode)) {
    return res.status(httpStatus.BAD_REQUEST).json({
      message:
        'Meeting code must be 3–64 characters using letters, numbers, underscores, or hyphens',
    });
  }

  try {
    if (isDbConnected()) {
      const existing = await Meeting.findOne({
        user_id: req.user.username,
        meetingCode,
      });
      if (existing) {
        existing.date = new Date();
        if (title) existing.title = title;
        await existing.save();
        return res.status(httpStatus.OK).json({
          meeting: {
            id: String(existing._id),
            meetingCode: existing.meetingCode,
            title: existing.title || '',
            date: existing.date,
          },
        });
      }

      const newMeeting = new Meeting({
        user_id: req.user.username,
        meetingCode,
        title,
        date: new Date(),
      });
      await newMeeting.save();

      return res.status(httpStatus.CREATED).json({
        meeting: {
          id: String(newMeeting._id),
          meetingCode: newMeeting.meetingCode,
          title: newMeeting.title || '',
          date: newMeeting.date,
        },
      });
    }

    const existingIdx = memoryMeetings.findIndex(
      (m) => m.user_id === req.user.username && m.meetingCode === meetingCode
    );
    const now = new Date();
    if (existingIdx !== -1) {
      memoryMeetings[existingIdx].date = now;
      if (title) memoryMeetings[existingIdx].title = title;
      return res.status(httpStatus.OK).json({
        meeting: {
          id: memoryMeetings[existingIdx].id,
          meetingCode: memoryMeetings[existingIdx].meetingCode,
          title: memoryMeetings[existingIdx].title,
          date: memoryMeetings[existingIdx].date,
        },
      });
    }

    const record = {
      id: crypto.randomUUID(),
      user_id: req.user.username,
      meetingCode,
      title,
      date: now,
    };
    memoryMeetings.unshift(record);
    if (memoryMeetings.length > 500) {
      memoryMeetings.pop();
    }

    return res.status(httpStatus.CREATED).json({
      meeting: {
        id: record.id,
        meetingCode: record.meetingCode,
        title: record.title,
        date: record.date,
      },
    });
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Unable to save meeting history' });
  }
};

const getUserHistory = async (req, res) => {
  try {
    if (isDbConnected()) {
      const meetings = await Meeting.find({ user_id: req.user.username })
        .sort({ date: -1 })
        .limit(50)
        .lean();

      return res.status(httpStatus.OK).json(
        meetings.map((m) => ({
          id: String(m._id),
          meetingCode: m.meetingCode,
          title: m.title || '',
          date: m.date,
        }))
      );
    }

    const meetings = memoryMeetings
      .filter((m) => m.user_id === req.user.username)
      .sort((a, b) => b.date.getTime() - a.date.getTime())
      .slice(0, 50)
      .map((m) => ({
        id: m.id,
        meetingCode: m.meetingCode,
        title: m.title,
        date: m.date,
      }));

    return res.status(httpStatus.OK).json(meetings);
  } catch (e) {
    return res
      .status(httpStatus.INTERNAL_SERVER_ERROR)
      .json({ message: 'Unable to load meeting history' });
  }
};

export {
  login,
  register,
  getCurrentUser,
  logout,
  addToHistory,
  getUserHistory,
};
