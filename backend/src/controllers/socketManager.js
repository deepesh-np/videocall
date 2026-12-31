/** @format */

import { Server } from 'socket.io';
import crypto from 'node:crypto';

const MAX_MESSAGES_PER_ROOM = 200;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_NAME_LENGTH = 50;
const ROOM_CODE_REGEX = /^[a-zA-Z0-9_-]{3,64}$/;

// Server-authoritative room state
const rooms = new Map(); // roomCode -> Map<socketId, participant>
const roomMessages = new Map(); // roomCode -> Array<message>
const socketToRoom = new Map(); // socketId -> roomCode

const sanitizeRoomCode = (raw) => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  // Support clients sending either a full URL or bare room code
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const url = new URL(trimmed);
      const lastSegment = url.pathname.split('/').filter(Boolean).pop() || '';
      return ROOM_CODE_REGEX.test(lastSegment) ? lastSegment : '';
    }
  } catch {
    // Fall through to plain room code check
  }
  const clean = trimmed.replace(/^\/+/, '');
  return ROOM_CODE_REGEX.test(clean) ? clean : '';
};

const sanitizeText = (value, maxLen) => {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
};

const getRoomDirectory = (roomCode) => {
  const room = rooms.get(roomCode);
  if (!room) return [];
  return Array.from(room.values());
};

const leaveCurrentRoom = (io, socketId) => {
  const roomCode = socketToRoom.get(socketId);
  if (!roomCode) return;

  socketToRoom.delete(socketId);
  const room = rooms.get(roomCode);
  if (!room) return;

  room.delete(socketId);

  if (room.size === 0) {
    rooms.delete(roomCode);
    roomMessages.delete(roomCode);
    return;
  }

  const participants = getRoomDirectory(roomCode);
  for (const peerId of room.keys()) {
    io.to(peerId).emit('user-left', socketId, participants);
  }
};

export const connectToSocket = (server) => {
  const allowedOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : null;

  const io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        // Allow same-origin / non-browser requests or explicitly configured origins
        if (!origin || !allowedOrigins || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed'));
      },
      methods: ['GET', 'POST'],
      credentials: false,
    },
    maxHttpBufferSize: 1e6,
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  io.on('connection', (socket) => {
    socket.on('join-call', (payload) => {
      // Support legacy string arg or structured object { roomCode, name, video, audio }
      const roomInput =
        typeof payload === 'string' ? payload : payload?.roomCode || payload?.room;
      const roomCode = sanitizeRoomCode(roomInput);

      if (!roomCode) {
        socket.emit('room-error', { message: 'Invalid meeting room code' });
        return;
      }

      // Idempotently remove from any prior room before joining the new one
      leaveCurrentRoom(io, socket.id);

      const displayName =
        sanitizeText(payload?.name, MAX_NAME_LENGTH) || 'Guest';
      const video = Boolean(payload?.video);
      const audio = Boolean(payload?.audio);

      if (!rooms.has(roomCode)) {
        rooms.set(roomCode, new Map());
      }
      const room = rooms.get(roomCode);

      const participant = {
        id: socket.id,
        name: displayName,
        video,
        audio,
        screen: false,
        joinedAt: new Date().toISOString(),
      };

      room.set(socket.id, participant);
      socketToRoom.set(socket.id, roomCode);

      const clientIds = Array.from(room.keys());
      const participants = getRoomDirectory(roomCode);

      for (const peerId of clientIds) {
        io.to(peerId).emit('user-joined', socket.id, clientIds, participants);
      }

      const history = roomMessages.get(roomCode);
      if (history && history.length > 0) {
        io.to(socket.id).emit('chat-history', history);
      }
    });

    socket.on('signal', (targetId, message) => {
      if (typeof targetId !== 'string' || typeof message !== 'string') return;
      if (message.length > 200000) return;

      const senderRoom = socketToRoom.get(socket.id);
      const targetRoom = socketToRoom.get(targetId);

      // Strictly scope WebRTC signaling to peers in the exact same room
      if (!senderRoom || senderRoom !== targetRoom) return;

      io.to(targetId).emit('signal', socket.id, message);
    });

    socket.on('media-state-changed', (state) => {
      const roomCode = socketToRoom.get(socket.id);
      if (!roomCode) return;
      const room = rooms.get(roomCode);
      const participant = room?.get(socket.id);
      if (!participant || !state || typeof state !== 'object') return;

      if (typeof state.video === 'boolean') participant.video = state.video;
      if (typeof state.audio === 'boolean') participant.audio = state.audio;
      if (typeof state.screen === 'boolean') participant.screen = state.screen;

      const participants = getRoomDirectory(roomCode);
      for (const peerId of room.keys()) {
        io.to(peerId).emit('participants-updated', participants);
      }
    });

    socket.on('chat-message', (rawData, rawSender) => {
      const roomCode = socketToRoom.get(socket.id);
      if (!roomCode) return;
      const room = rooms.get(roomCode);
      if (!room) return;

      const text = sanitizeText(rawData, MAX_MESSAGE_LENGTH);
      if (!text) return;

      const participant = room.get(socket.id);
      const sender =
        sanitizeText(rawSender, MAX_NAME_LENGTH) || participant?.name || 'Guest';

      const msg = {
        id: crypto.randomUUID(),
        data: text,
        sender,
        socketIdSender: socket.id,
        timestamp: new Date().toISOString(),
      };

      if (!roomMessages.has(roomCode)) {
        roomMessages.set(roomCode, []);
      }
      const messages = roomMessages.get(roomCode);
      messages.push(msg);
      if (messages.length > MAX_MESSAGES_PER_ROOM) {
        messages.shift();
      }

      for (const peerId of room.keys()) {
        io.to(peerId).emit(
          'chat-message',
          msg.data,
          msg.sender,
          msg.socketIdSender,
          msg.id,
          msg.timestamp
        );
      }
    });

    socket.on('leave-call', () => {
      leaveCurrentRoom(io, socket.id);
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(io, socket.id);
    });
  });

  return io;
};
