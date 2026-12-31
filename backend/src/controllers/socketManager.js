/** @format */

import { Server } from 'socket.io';
import crypto from 'node:crypto';

const MAX_MESSAGES_PER_ROOM = 200;
const MAX_PRIVATE_MESSAGES_PER_ROOM = 200;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_NAME_LENGTH = 50;
const MAX_SNIPPET_LENGTH = 140;
const ROOM_CODE_REGEX = /^[a-zA-Z0-9_-]{3,64}$/;

// Server-authoritative room state
const rooms = new Map(); // roomCode -> Map<socketId, participant>
const roomMessages = new Map(); // roomCode -> Array<publicMessage>
const roomPrivateMessages = new Map(); // roomCode -> Array<privateMessage> (used strictly for reply validation & cleaned on room empty)
const socketToRoom = new Map(); // socketId -> roomCode

const sanitizeRoomCode = (raw) => {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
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

const extractMentions = (text, room) => {
  if (!text || !room) return [];
  const lower = text.toLowerCase();
  const mentionedIds = new Set();
  const results = [];

  if (/(^|\s)@everyone\b/i.test(text)) {
    results.push({ id: 'everyone', name: 'everyone' });
  }

  for (const participant of room.values()) {
    const cleanName = (participant.name || '').trim();
    if (!cleanName) continue;
    const token = `@${cleanName.toLowerCase()}`;
    const idx = lower.indexOf(token);
    if (idx === -1) continue;
    const beforeOk = idx === 0 || /\s|[([{,]/.test(lower[idx - 1]);
    const afterChar = lower[idx + token.length];
    const afterOk =
      afterChar === undefined || /[\s.,!?;:)\]}'"-]/.test(afterChar);
    if (beforeOk && afterOk && !mentionedIds.has(participant.id)) {
      mentionedIds.add(participant.id);
      results.push({ id: participant.id, name: cleanName });
    }
  }

  return results;
};

const buildReplyPreview = (msg) => {
  if (!msg) return null;
  return {
    id: msg.id,
    sender: msg.sender,
    socketIdSender: msg.socketIdSender,
    snippet: msg.data.length > MAX_SNIPPET_LENGTH
      ? `${msg.data.slice(0, MAX_SNIPPET_LENGTH).trimEnd()}…`
      : msg.data,
    isPrivate: Boolean(msg.isPrivate),
  };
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
    roomPrivateMessages.delete(roomCode);
    return;
  }

  // Prune private messages involving the departed socket only if both sides left
  const priv = roomPrivateMessages.get(roomCode);
  if (priv) {
    const filtered = priv.filter(
      (m) => room.has(m.socketIdSender) || room.has(m.recipientId)
    );
    if (filtered.length === 0) {
      roomPrivateMessages.delete(roomCode);
    } else {
      roomPrivateMessages.set(roomCode, filtered);
    }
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
      const roomInput =
        typeof payload === 'string' ? payload : payload?.roomCode || payload?.room;
      const roomCode = sanitizeRoomCode(roomInput);

      if (!roomCode) {
        socket.emit('room-error', { message: 'Invalid meeting room code' });
        return;
      }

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

      // Only replay PUBLIC room messages to newly joined participants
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

    socket.on('chat-message', (rawPayload, legacySender) => {
      const roomCode = socketToRoom.get(socket.id);
      if (!roomCode) return;
      const room = rooms.get(roomCode);
      if (!room) return;

      const isObjectPayload =
        rawPayload !== null && typeof rawPayload === 'object';

      const text = sanitizeText(
        isObjectPayload ? rawPayload.text : rawPayload,
        MAX_MESSAGE_LENGTH
      );
      if (!text) return;

      const participant = room.get(socket.id);
      const sender =
        sanitizeText(
          isObjectPayload ? rawPayload.sender : legacySender,
          MAX_NAME_LENGTH
        ) ||
        participant?.name ||
        'Guest';

      let recipientId =
        isObjectPayload && typeof rawPayload.recipientId === 'string'
          ? rawPayload.recipientId.trim()
          : '';
      const replyToId =
        isObjectPayload && typeof rawPayload.replyToId === 'string'
          ? rawPayload.replyToId.trim()
          : '';

      // Validate private recipient belongs to the exact same room and isn't the sender
      let recipient = null;
      if (recipientId) {
        if (recipientId === socket.id) {
          socket.emit('chat-error', {
            message: 'You cannot send a private message to yourself.',
          });
          return;
        }
        recipient = room.get(recipientId) || null;
        if (!recipient) {
          socket.emit('chat-error', {
            message: 'That participant is no longer in the room.',
          });
          return;
        }
      }

      // Resolve reply preview securely: prevent leaking private messages into public room
      let replyTo = null;
      if (replyToId) {
        const publicList = roomMessages.get(roomCode) || [];
        const publicMatch = publicList.find((m) => m.id === replyToId);

        if (publicMatch) {
          replyTo = buildReplyPreview(publicMatch);
        } else {
          const privList = roomPrivateMessages.get(roomCode) || [];
          const privMatch = privList.find(
            (m) =>
              m.id === replyToId &&
              (m.socketIdSender === socket.id || m.recipientId === socket.id)
          );
          if (privMatch) {
            const otherPartyId =
              privMatch.socketIdSender === socket.id
                ? privMatch.recipientId
                : privMatch.socketIdSender;

            // Keep replies to a private message strictly private to the same thread
            if (!recipient) {
              const otherParticipant = room.get(otherPartyId);
              if (!otherParticipant) {
                socket.emit('chat-error', {
                  message: 'That private recipient is no longer in the room.',
                });
                return;
              }
              recipient = otherParticipant;
              recipientId = otherParticipant.id;
            } else if (recipient.id !== otherPartyId) {
              socket.emit('chat-error', {
                message: 'You can only reply to a private message within the same conversation.',
              });
              return;
            }
            replyTo = buildReplyPreview(privMatch);
          }
        }
      }

      const isPrivate = Boolean(recipient);
      const mentions = isPrivate
        ? extractMentions(
            text,
            new Map([
              [socket.id, participant],
              [recipient.id, recipient],
            ])
          ).filter((m) => m.id !== 'everyone')
        : extractMentions(text, room);

      const msg = {
        id: crypto.randomUUID(),
        data: text,
        sender,
        socketIdSender: socket.id,
        timestamp: new Date().toISOString(),
        isPrivate,
        recipientId: isPrivate ? recipient.id : null,
        recipientName: isPrivate ? recipient.name : null,
        replyTo,
        mentions,
      };

      if (isPrivate) {
        if (!roomPrivateMessages.has(roomCode)) {
          roomPrivateMessages.set(roomCode, []);
        }
        const privList = roomPrivateMessages.get(roomCode);
        privList.push(msg);
        if (privList.length > MAX_PRIVATE_MESSAGES_PER_ROOM) {
          privList.shift();
        }
        // Emit strictly to sender and recipient
        io.to(socket.id).emit('chat-message', msg);
        io.to(recipient.id).emit('chat-message', msg);
      } else {
        if (!roomMessages.has(roomCode)) {
          roomMessages.set(roomCode, []);
        }
        const messages = roomMessages.get(roomCode);
        messages.push(msg);
        if (messages.length > MAX_MESSAGES_PER_ROOM) {
          messages.shift();
        }
        for (const peerId of room.keys()) {
          io.to(peerId).emit('chat-message', msg);
        }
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
