/** @format */

import React, { useContext, useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import VideocamIcon from '@mui/icons-material/Videocam';
import VideocamOffIcon from '@mui/icons-material/VideocamOff';
import MicIcon from '@mui/icons-material/Mic';
import MicOffIcon from '@mui/icons-material/MicOff';
import ScreenShareIcon from '@mui/icons-material/ScreenShare';
import StopScreenShareIcon from '@mui/icons-material/StopScreenShare';
import CallEndIcon from '@mui/icons-material/CallEnd';
import ChatOutlinedIcon from '@mui/icons-material/ChatOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/Send';
import ReplyIcon from '@mui/icons-material/Reply';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PictureInPictureAltIcon from '@mui/icons-material/PictureInPictureAlt';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import { AuthContext } from '../contexts/AuthContext';
import BrandLogo from '../components/BrandLogo';
import '../VideoMeet.css';

const peerConfig = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const formatDuration = (seconds) => {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
};

const formatTime = (isoString) => {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoString));
  } catch {
    return '';
  }
};

const getInitial = (name) => {
  const clean = (name || 'G').trim();
  return clean ? clean[0].toUpperCase() : 'G';
};

const safePlay = (videoEl) => {
  if (!videoEl) return;
  const p = videoEl.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => {});
  }
};

// Renders text with safe React JSX @mention highlighting (zero HTML injection)
const renderMessageWithMentions = (text, participants, myName) => {
  if (!text) return null;
  const names = Array.from(
    new Set([
      'everyone',
      ...participants.map((p) => (p.name || '').trim()).filter(Boolean),
    ])
  ).sort((a, b) => b.length - a.length);

  if (names.length === 0) return text;

  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(^|[\\s([{,])(@(?:${escaped.join('|')}))(?=[\\s.,!?;:)\\]}'"-]|$)`, 'gi');

  const parts = [];
  let lastIndex = 0;
  let match;
  let keyCounter = 0;

  while ((match = pattern.exec(text)) !== null) {
    const prefix = match[1];
    const mention = match[2];
    const start = match.index + prefix.length;

    if (start > lastIndex) {
      parts.push(text.slice(lastIndex, start));
    }

    const mentionLabel = mention.slice(1).toLowerCase();
    const isSelf =
      mentionLabel === 'everyone' ||
      (myName && mentionLabel === myName.trim().toLowerCase());

    parts.push(
      <span
        key={`m-${keyCounter++}`}
        className={`mention-token ${isSelf ? 'is-self' : ''}`}
      >
        {mention}
      </span>
    );
    lastIndex = start + mention.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
};

const RemoteVideoTile = React.forwardRef(function RemoteVideoTile(
  { stream, participant, isScreen },
  forwardedRef
) {
  const internalRef = useRef(null);

  const setRefs = useCallback(
    (node) => {
      internalRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  useEffect(() => {
    if (internalRef.current && stream) {
      internalRef.current.srcObject = stream;
      safePlay(internalRef.current);
    }
  }, [stream]);

  const displayName = participant?.name || 'Participant';
  const hasActiveVideo = participant?.video || participant?.screen;

  return (
    <div className={`video-tile ${isScreen ? 'is-screen' : ''}`}>
      <video
        ref={setRefs}
        autoPlay
        playsInline
        style={{ display: hasActiveVideo ? 'block' : 'none' }}
      />
      {!hasActiveVideo && (
        <div className="tile-avatar-fallback">
          <div className="lobby-avatar-circle">{getInitial(displayName)}</div>
          <span>Camera is off</span>
        </div>
      )}
      <div className="tile-overlay">
        <span className="tile-name">
          {displayName}
          {isScreen ? ' · Presenting' : ''}
        </span>
        <div className="tile-status-icons">
          {!participant?.audio && (
            <MicOffIcon sx={{ fontSize: 16, color: '#f87171' }} aria-label="Muted" />
          )}
        </div>
      </div>
    </div>
  );
});

export default function VideoMeetComponent() {
  const { url: roomCodeParam } = useParams();
  const navigate = useNavigate();
  const { user, isAuthenticated, addToUserHistory } = useContext(AuthContext);

  const roomCode = (roomCodeParam || 'lobby').trim();

  const socketRef = useRef(null);
  const socketIdRef = useRef('');
  const connectionsRef = useRef({});
  const pendingIceRef = useRef({}); // peerId -> Array<RTCIceCandidateInit>
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const localVideoRef = useRef(null);
  const lobbyVideoRef = useRef(null);
  const primaryRemoteVideoRef = useRef(null);
  const videoAreaRef = useRef(null);
  const pipRef = useRef(null);
  const chatInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const messageNodesRef = useRef({});
  const seenMessageIdsRef = useRef(new Set());

  const [inLobby, setInLobby] = useState(true);
  const [displayName, setDisplayName] = useState(user?.name || '');
  const [nameError, setNameError] = useState('');

  const [videoAvailable, setVideoAvailable] = useState(false);
  const [audioAvailable, setAudioAvailable] = useState(false);
  const [screenAvailable, setScreenAvailable] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState('');

  const [videoEnabled, setVideoEnabled] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [screenEnabled, setScreenEnabled] = useState(false);

  const videoEnabledRef = useRef(videoEnabled);
  const audioEnabledRef = useRef(audioEnabled);
  const screenEnabledRef = useRef(screenEnabled);
  videoEnabledRef.current = videoEnabled;
  audioEnabledRef.current = audioEnabled;
  screenEnabledRef.current = screenEnabled;

  const [remoteVideos, setRemoteVideos] = useState([]);
  const [participants, setParticipants] = useState([]);

  // Picture-in-Picture states
  const [browserPipSupported, setBrowserPipSupported] = useState(false);
  const [isBrowserPipActive, setIsBrowserPipActive] = useState(false);
  const [pipDocked, setPipDocked] = useState(false); // false = floating draggable corner PiP when >=1 remote peer
  const [pipOffset, setPipOffset] = useState({ x: 0, y: 0 });
  const [isDraggingPip, setIsDraggingPip] = useState(false);
  const dragStateRef = useRef({ active: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  // Drawer & Rich Chat states
  const [drawerTab, setDrawerTab] = useState(null); // null | 'chat' | 'participants'
  const [chatFilter, setChatFilter] = useState('all'); // 'all' | 'private'
  const [messages, setMessages] = useState([]);
  const [messageInput, setMessageInput] = useState('');
  const [recipientId, setRecipientId] = useState(''); // '' = Everyone
  const [replyingTo, setReplyingTo] = useState(null); // message object
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const [chatError, setChatError] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [hasUnreadMention, setHasUnreadMention] = useState(false);

  // @mention autocomplete states
  const [mentionQuery, setMentionQuery] = useState(null); // null when hidden, string when active
  const [mentionAnchor, setMentionAnchor] = useState(-1);
  const [mentionIndex, setMentionIndex] = useState(0);

  const [copiedLink, setCopiedLink] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [roomError, setRoomError] = useState('');

  const drawerTabRef = useRef(drawerTab);
  drawerTabRef.current = drawerTab;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;

  const stopStreamTracks = (stream) => {
    if (!stream) return;
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore stop errors
      }
    });
  };

  const cleanupCall = useCallback(() => {
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    }
    stopStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;
    stopStreamTracks(localStreamRef.current);
    localStreamRef.current = null;

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    Object.values(connectionsRef.current).forEach((pc) => {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    });
    connectionsRef.current = {};
    pendingIceRef.current = {};

    if (socketRef.current) {
      try {
        socketRef.current.emit('leave-call');
        socketRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      socketRef.current = null;
    }
  }, []);

  const createSilentBlackStream = useCallback(() => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    const oscillator = ctx.createOscillator();
    const dst = oscillator.connect(ctx.createMediaStreamDestination());
    oscillator.start();
    const audioTrack = Object.assign(dst.stream.getAudioTracks()[0], {
      enabled: false,
    });

    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const c = canvas.getContext('2d');
    c.fillStyle = '#0b0f17';
    c.fillRect(0, 0, canvas.width, canvas.height);
    const videoTrack = Object.assign(canvas.captureStream().getVideoTracks()[0], {
      enabled: false,
    });

    return new MediaStream([videoTrack, audioTrack]);
  }, []);

  // Initialize hardware permissions & browser PiP capability
  useEffect(() => {
    let cancelled = false;
    setBrowserPipSupported(
      typeof document !== 'undefined' &&
        'pictureInPictureEnabled' in document &&
        Boolean(document.pictureInPictureEnabled)
    );

    const initDevices = async () => {
      setScreenAvailable(Boolean(navigator.mediaDevices?.getDisplayMedia));

      if (!navigator.mediaDevices?.getUserMedia) {
        setPermissionMessage(
          'Your browser does not support camera or microphone access. You can still join to watch and chat.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: true,
        });
        if (cancelled) {
          stopStreamTracks(stream);
          return;
        }
        localStreamRef.current = stream;
        const hasVideo = stream.getVideoTracks().length > 0;
        const hasAudio = stream.getAudioTracks().length > 0;
        setVideoAvailable(hasVideo);
        setAudioAvailable(hasAudio);
        setVideoEnabled(hasVideo);
        setAudioEnabled(hasAudio);
        if (lobbyVideoRef.current) {
          lobbyVideoRef.current.srcObject = stream;
          safePlay(lobbyVideoRef.current);
        }
      } catch {
        try {
          const audioStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          if (cancelled) {
            stopStreamTracks(audioStream);
            return;
          }
          localStreamRef.current = audioStream;
          setVideoAvailable(false);
          setAudioAvailable(true);
          setVideoEnabled(false);
          setAudioEnabled(true);
          setPermissionMessage(
            'Camera unavailable or blocked. Joining with microphone only.'
          );
        } catch {
          if (!cancelled) {
            setVideoAvailable(false);
            setAudioAvailable(false);
            setVideoEnabled(false);
            setAudioEnabled(false);
            setPermissionMessage(
              'Camera and microphone are unavailable or blocked. You can still join the call and chat.'
            );
          }
        }
      }
    };

    initDevices();

    const onEnterPip = () => setIsBrowserPipActive(true);
    const onLeavePip = () => setIsBrowserPipActive(false);
    document.addEventListener('enterpictureinpicture', onEnterPip, true);
    document.addEventListener('leavepictureinpicture', onLeavePip, true);

    return () => {
      cancelled = true;
      document.removeEventListener('enterpictureinpicture', onEnterPip, true);
      document.removeEventListener('leavepictureinpicture', onLeavePip, true);
      cleanupCall();
    };
  }, [cleanupCall]);

  const useFloatingPip = !inLobby && remoteVideos.length > 0 && !pipDocked;

  // Keep local stream attached whenever layout transitions (lobby <-> stage <-> floating PiP)
  useEffect(() => {
    const activeStream =
      screenEnabled && screenStreamRef.current
        ? screenStreamRef.current
        : localStreamRef.current;

    if (!inLobby && localVideoRef.current && activeStream) {
      if (localVideoRef.current.srcObject !== activeStream) {
        localVideoRef.current.srcObject = activeStream;
      }
      safePlay(localVideoRef.current);
    }
    if (inLobby && lobbyVideoRef.current && localStreamRef.current) {
      if (lobbyVideoRef.current.srcObject !== localStreamRef.current) {
        lobbyVideoRef.current.srcObject = localStreamRef.current;
      }
      safePlay(lobbyVideoRef.current);
    }
  }, [inLobby, screenEnabled, videoEnabled, useFloatingPip, remoteVideos.length]);

  // Reset PiP offset when stage toggles or peer leaves
  useEffect(() => {
    if (!useFloatingPip) {
      setPipOffset({ x: 0, y: 0 });
    }
  }, [useFloatingPip]);

  // Clear selected private recipient if they leave the room
  useEffect(() => {
    if (
      recipientId &&
      !participants.some((p) => p.id === recipientId && p.id !== socketIdRef.current)
    ) {
      setRecipientId('');
    }
  }, [participants, recipientId]);

  // Live call duration timer
  useEffect(() => {
    if (inLobby) {
      setCallSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [inLobby]);

  // Scroll chat to newest message
  useEffect(() => {
    if (drawerTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, drawerTab]);

  const appendMessage = useCallback((msg, { isHistory = false } = {}) => {
    if (!msg?.id || seenMessageIdsRef.current.has(msg.id)) return;
    seenMessageIdsRef.current.add(msg.id);
    setMessages((prev) => [...prev, msg]);

    if (!isHistory && msg.socketIdSender !== socketIdRef.current) {
      const mentionsMe =
        Array.isArray(msg.mentions) &&
        msg.mentions.some(
          (m) =>
            m.id === 'everyone' ||
            m.id === socketIdRef.current ||
            (m.name && m.name.toLowerCase() === displayNameRef.current.trim().toLowerCase())
        );
      if (drawerTabRef.current !== 'chat') {
        setUnreadCount((c) => c + 1);
        if (mentionsMe) {
          setHasUnreadMention(true);
        }
      }
    }
  }, []);

  const emitMediaState = useCallback((nextState) => {
    if (socketRef.current?.connected) {
      socketRef.current.emit('media-state-changed', nextState);
    }
  }, []);

  const ensureOutgoingStream = useCallback(() => {
    if (!localStreamRef.current) {
      try {
        localStreamRef.current = createSilentBlackStream();
      } catch {
        return null;
      }
    }
    return localStreamRef.current;
  }, [createSilentBlackStream]);

  const flushPendingIce = useCallback(async (peerId, pc) => {
    const queue = pendingIceRef.current[peerId];
    if (!queue || queue.length === 0) return;
    pendingIceRef.current[peerId] = [];
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate errors
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (peerId) => {
      if (connectionsRef.current[peerId]) {
        return connectionsRef.current[peerId];
      }

      const pc = new RTCPeerConnection(peerConfig);
      connectionsRef.current[peerId] = pc;

      pc.onicecandidate = (event) => {
        if (event.candidate && socketRef.current) {
          socketRef.current.emit(
            'signal',
            peerId,
            JSON.stringify({ ice: event.candidate })
          );
        }
      };

      pc.ontrack = (event) => {
        const [remoteStream] = event.streams;
        if (!remoteStream) return;
        setRemoteVideos((prev) => {
          const exists = prev.some((v) => v.socketId === peerId);
          if (exists) {
            return prev.map((v) =>
              v.socketId === peerId ? { ...v, stream: remoteStream } : v
            );
          }
          return [...prev, { socketId: peerId, stream: remoteStream }];
        });
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          setRemoteVideos((prev) => prev.filter((v) => v.socketId !== peerId));
        }
      };

      const outgoing = ensureOutgoingStream();
      if (outgoing) {
        const screenTrack =
          screenEnabledRef.current &&
          screenStreamRef.current?.getVideoTracks()?.[0];

        outgoing.getTracks().forEach((track) => {
          if (track.kind === 'video' && screenTrack) {
            pc.addTrack(screenTrack, outgoing);
          } else {
            pc.addTrack(track, outgoing);
          }
        });
      }

      return pc;
    },
    [ensureOutgoingStream]
  );

  const handleSignalFromServer = useCallback(
    async (fromId, rawMessage) => {
      if (fromId === socketIdRef.current) return;
      let signal;
      try {
        signal = JSON.parse(rawMessage);
      } catch {
        return;
      }

      const pc = createPeerConnection(fromId);

      try {
        if (signal.sdp) {
          const isOffer = signal.sdp.type === 'offer';
          const offerCollision = isOffer && pc.signalingState !== 'stable';
          const isPolite = socketIdRef.current < fromId;

          if (offerCollision && !isPolite) {
            return;
          }
          if (offerCollision && isPolite) {
            await pc.setLocalDescription({ type: 'rollback' });
          }

          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await flushPendingIce(fromId, pc);

          if (isOffer) {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            socketRef.current?.emit(
              'signal',
              fromId,
              JSON.stringify({ sdp: pc.localDescription })
            );
          }
        }

        if (signal.ice) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.ice));
          } else {
            if (!pendingIceRef.current[fromId]) {
              pendingIceRef.current[fromId] = [];
            }
            pendingIceRef.current[fromId].push(signal.ice);
          }
        }
      } catch (err) {
        console.warn('WebRTC signaling error:', err?.message || err);
      }
    },
    [createPeerConnection, flushPendingIce]
  );

  const connectToRoom = useCallback(() => {
    const cleanName = displayNameRef.current.trim();
    const socket = io(window.location.origin, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      // Clear stale connections if socket received a new ID after reconnecting
      if (socketIdRef.current && socketIdRef.current !== socket.id) {
        Object.values(connectionsRef.current).forEach((pc) => {
          try {
            pc.close();
          } catch {
            // Ignore close errors
          }
        });
        connectionsRef.current = {};
        pendingIceRef.current = {};
        setRemoteVideos([]);
      }

      socketIdRef.current = socket.id;
      socket.emit('join-call', {
        roomCode,
        name: cleanName,
        video: videoEnabledRef.current,
        audio: audioEnabledRef.current,
      });
    });

    socket.on('room-error', (payload) => {
      setRoomError(payload?.message || 'Unable to join this room.');
    });

    socket.on('chat-error', (payload) => {
      setChatError(payload?.message || 'Message could not be delivered.');
    });

    socket.on('signal', handleSignalFromServer);

    socket.on('chat-history', (history) => {
      if (Array.isArray(history)) {
        history.forEach((msg) => appendMessage(msg, { isHistory: true }));
      }
    });

    socket.on('chat-message', (payload, legacySender, legacySocketId, legacyId, legacyTs) => {
      if (payload && typeof payload === 'object') {
        appendMessage(payload);
      } else {
        appendMessage({
          id: legacyId || `${legacySocketId}-${Date.now()}-${Math.random()}`,
          data: payload,
          sender: legacySender,
          socketIdSender: legacySocketId,
          timestamp: legacyTs || new Date().toISOString(),
          isPrivate: false,
        });
      }
    });

    socket.on('participants-updated', (directory) => {
      if (Array.isArray(directory)) {
        setParticipants(directory);
      }
    });

    socket.on('user-left', (leftId, directory) => {
      const pc = connectionsRef.current[leftId];
      if (pc) {
        try {
          pc.close();
        } catch {
          // Ignore close errors
        }
        delete connectionsRef.current[leftId];
      }
      delete pendingIceRef.current[leftId];
      setRemoteVideos((prev) => prev.filter((v) => v.socketId !== leftId));
      if (Array.isArray(directory)) {
        setParticipants(directory);
      }
    });

    socket.on('user-joined', (joinedId, clientIds, directory) => {
      if (Array.isArray(directory)) {
        setParticipants(directory);
      }

      if (Array.isArray(clientIds)) {
        clientIds.forEach((peerId) => {
          if (peerId !== socketIdRef.current) {
            createPeerConnection(peerId);
          }
        });
      }

      if (joinedId === socketIdRef.current) {
        Object.entries(connectionsRef.current).forEach(async ([peerId, pc]) => {
          if (peerId === socketIdRef.current) return;
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            socket.emit(
              'signal',
              peerId,
              JSON.stringify({ sdp: pc.localDescription })
            );
          } catch (err) {
            console.warn('Offer creation failed:', err?.message || err);
          }
        });
      }
    });
  }, [roomCode, handleSignalFromServer, appendMessage, createPeerConnection]);

  const handleJoinClick = async (e) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean) {
      setNameError('Enter a display name to join the room.');
      return;
    }
    setNameError('');
    setRoomError('');
    ensureOutgoingStream();
    if (isAuthenticated) {
      try {
        await addToUserHistory(roomCode, '');
      } catch {
        // Non-blocking history logging
      }
    }
    setInLobby(false);
    connectToRoom();
  };

  const toggleVideo = () => {
    const stream = localStreamRef.current;
    if (!stream || !videoAvailable) return;
    const next = !videoEnabled;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setVideoEnabled(next);
    emitMediaState({ video: next, audio: audioEnabled, screen: screenEnabled });
  };

  const toggleAudio = () => {
    const stream = localStreamRef.current;
    if (!stream || !audioAvailable) return;
    const next = !audioEnabled;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = next;
    });
    setAudioEnabled(next);
    emitMediaState({ video: videoEnabled, audio: next, screen: screenEnabled });
  };

  const stopScreenShare = useCallback(() => {
    stopStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;
    setScreenEnabled(false);

    const camTrack = localStreamRef.current?.getVideoTracks()?.[0] || null;
    if (camTrack) {
      Object.values(connectionsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(camTrack).catch(() => {});
        }
      });
    }
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      safePlay(localVideoRef.current);
    }
    emitMediaState({
      video: videoEnabledRef.current,
      audio: audioEnabledRef.current,
      screen: false,
    });
  }, [emitMediaState]);

  const toggleScreenShare = async () => {
    if (screenEnabled) {
      stopScreenShare();
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) return;

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;

      screenStreamRef.current = displayStream;
      setScreenEnabled(true);

      Object.values(connectionsRef.current).forEach((pc) => {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          sender.replaceTrack(screenTrack).catch(() => {});
        }
      });

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
        safePlay(localVideoRef.current);
      }

      screenTrack.onended = () => {
        stopScreenShare();
      };

      emitMediaState({
        video: videoEnabledRef.current,
        audio: audioEnabledRef.current,
        screen: true,
      });
    } catch {
      // User cancelled screen picker
    }
  };

  // Toggle OS-level Browser Picture-in-Picture smoothly
  const toggleBrowserPip = async () => {
    if (!browserPipSupported) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return;
      }
      const targetEl =
        remoteVideos.length > 0 && primaryRemoteVideoRef.current?.readyState >= 2
          ? primaryRemoteVideoRef.current
          : localVideoRef.current;
      if (targetEl && targetEl.readyState >= 2 && targetEl.style.display !== 'none') {
        await targetEl.requestPictureInPicture();
      } else if (remoteVideos.length > 0) {
        setPipDocked((d) => !d);
      }
    } catch {
      // Fallback: toggle in-app floating PiP gracefully
      if (remoteVideos.length > 0) {
        setPipDocked((d) => !d);
      }
    }
  };

  // Smooth pointer-based dragging for the in-app floating self-view PiP tile
  const handlePipPointerDown = (e) => {
    if (e.target.closest('button')) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      originX: pipOffset.x,
      originY: pipOffset.y,
      lastX: pipOffset.x,
    };
    setIsDraggingPip(true);
  };

  const handlePipPointerMove = (e) => {
    if (!dragStateRef.current.active || !videoAreaRef.current || !pipRef.current) return;
    const areaRect = videoAreaRef.current.getBoundingClientRect();
    const pipRect = pipRef.current.getBoundingClientRect();

    const maxLeftShift = -(areaRect.width - pipRect.width - 32);
    const maxUpShift = -(areaRect.height - pipRect.height - 32);

    const nextX = Math.min(
      0,
      Math.max(maxLeftShift, dragStateRef.current.originX + (e.clientX - dragStateRef.current.startX))
    );
    const nextY = Math.min(
      0,
      Math.max(maxUpShift, dragStateRef.current.originY + (e.clientY - dragStateRef.current.startY))
    );
    dragStateRef.current.lastX = nextX;
    setPipOffset({ x: nextX, y: nextY });
  };

  const handlePipPointerUp = () => {
    if (!dragStateRef.current.active) return;
    dragStateRef.current.active = false;
    setIsDraggingPip(false);

    // Smooth snap to nearest horizontal edge for clean uncluttered layout
    if (videoAreaRef.current && pipRef.current) {
      const areaRect = videoAreaRef.current.getBoundingClientRect();
      const pipRect = pipRef.current.getBoundingClientRect();
      const maxLeftShift = -(areaRect.width - pipRect.width - 32);
      const snapX = dragStateRef.current.lastX < maxLeftShift / 2 ? maxLeftShift : 0;
      setPipOffset((prev) => ({ x: snapX, y: prev.y }));
    }
  };

  // @mention candidates
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const others = participants
      .filter((p) => p.id !== socketIdRef.current)
      .map((p) => ({ id: p.id, name: p.name || 'Guest', hint: 'Participant' }));

    const list = [
      ...(recipientId ? [] : [{ id: 'everyone', name: 'everyone', hint: 'Notify all' }]),
      ...others,
    ];
    if (!q) return list;
    return list.filter((item) => item.name.toLowerCase().includes(q));
  }, [mentionQuery, participants, recipientId]);

  const updateMentionTrigger = (value, cursorPos) => {
    const upToCursor = value.slice(0, cursorPos);
    const match = upToCursor.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionAnchor(cursorPos - match[1].length - 1);
      setMentionIndex(0);
    } else {
      setMentionQuery(null);
      setMentionAnchor(-1);
    }
  };

  const handleChatInputChange = (e) => {
    const val = e.target.value;
    setMessageInput(val);
    if (chatError) setChatError('');
    updateMentionTrigger(val, e.target.selectionStart ?? val.length);
  };

  const insertMention = (candidate) => {
    if (mentionAnchor < 0) return;
    const cursorPos = chatInputRef.current?.selectionStart ?? messageInput.length;
    const before = messageInput.slice(0, mentionAnchor);
    const after = messageInput.slice(cursorPos);
    const inserted = `@${candidate.name} `;
    const nextValue = `${before}${inserted}${after}`;
    setMessageInput(nextValue);
    setMentionQuery(null);
    setMentionAnchor(-1);
    requestAnimationFrame(() => {
      const nextPos = before.length + inserted.length;
      chatInputRef.current?.focus();
      chatInputRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleChatKeyDown = (e) => {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionCandidates.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertMention(mentionCandidates[mentionIndex] || mentionCandidates[0]);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
      }
    }
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text || !socketRef.current) return;

    socketRef.current.emit('chat-message', {
      text,
      sender: displayName.trim() || 'Guest',
      recipientId: recipientId || '',
      replyToId: replyingTo?.id || '',
    });

    setMessageInput('');
    setReplyingTo(null);
    setMentionQuery(null);
    setChatError('');
  };

  const startReply = (msg) => {
    setReplyingTo(msg);
    if (msg.isPrivate) {
      const targetId =
        msg.socketIdSender === socketIdRef.current
          ? msg.recipientId
          : msg.socketIdSender;
      if (targetId) {
        setRecipientId(targetId);
      }
    }
    chatInputRef.current?.focus();
  };

  const startDirectMessage = (peerId) => {
    setRecipientId(peerId);
    setDrawerTab('chat');
    setUnreadCount(0);
    setHasUnreadMention(false);
    setTimeout(() => chatInputRef.current?.focus(), 60);
  };

  const jumpToMessage = (messageId) => {
    const node = messageNodesRef.current[messageId];
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(messageId);
    setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === messageId ? null : cur));
    }, 1600);
  };

  const handleCopyLink = async () => {
    const link = `${window.location.origin}/${roomCode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleLeaveCall = () => {
    cleanupCall();
    navigate(isAuthenticated ? '/home' : '/');
  };

  // Bottom dock toggles drawer; header tabs always switch without closing
  const toggleDrawerFromDock = (tab) => {
    if (drawerTab === tab) {
      setDrawerTab(null);
      return;
    }
    setDrawerTab(tab);
    if (tab === 'chat') {
      setUnreadCount(0);
      setHasUnreadMention(false);
    }
  };

  const selectDrawerTab = (tab) => {
    setDrawerTab(tab);
    if (tab === 'chat') {
      setUnreadCount(0);
      setHasUnreadMention(false);
    }
  };

  const participantMap = new Map(participants.map((p) => [p.id, p]));
  const otherParticipants = participants.filter((p) => p.id !== socketIdRef.current);
  const privateMessageCount = messages.filter((m) => m.isPrivate).length;
  const visibleMessages =
    chatFilter === 'private' ? messages.filter((m) => m.isPrivate) : messages;

  const gridTileCount = useFloatingPip ? remoteVideos.length : 1 + remoteVideos.length;
  const totalParticipantsCount = 1 + remoteVideos.length;
  const gridClass =
    gridTileCount === 1
      ? 'count-1'
      : gridTileCount === 2
        ? 'count-2'
        : gridTileCount <= 4
          ? 'count-4'
          : 'count-many';

  if (inLobby) {
    return (
      <div className="lobby-page">
        <header className="site-header">
          <div className="site-header-inner">
            <Link to={isAuthenticated ? '/home' : '/'} className="brand-wordmark" aria-label="meet.me home">
              <BrandLogo size={26} />
            </Link>
            <div className="header-action">
              <Link to={isAuthenticated ? '/home' : '/'} className="btn-ghost">
                {isAuthenticated ? 'Back to dashboard' : 'Back home'}
              </Link>
            </div>
          </div>
        </header>

        <main className="lobby-main">
          <div className="lobby-preview-card">
            <video
              ref={lobbyVideoRef}
              className="lobby-preview-video"
              autoPlay
              muted
              playsInline
              style={{ display: videoEnabled ? 'block' : 'none' }}
            />
            {!videoEnabled && (
              <div className="lobby-preview-fallback">
                <div className="lobby-avatar-circle">
                  {getInitial(displayName || user?.name)}
                </div>
                <span>
                  {videoAvailable ? 'Camera is turned off' : 'No camera active'}
                </span>
              </div>
            )}

            <div className="lobby-preview-controls">
              <button
                type="button"
                className={`lobby-icon-btn ${!audioEnabled ? 'is-off' : ''}`}
                onClick={toggleAudio}
                disabled={!audioAvailable}
                aria-label={audioEnabled ? 'Mute microphone' : 'Unmute microphone'}
              >
                {audioEnabled ? <MicIcon sx={{ fontSize: 20 }} /> : <MicOffIcon sx={{ fontSize: 20 }} />}
              </button>
              <button
                type="button"
                className={`lobby-icon-btn ${!videoEnabled ? 'is-off' : ''}`}
                onClick={toggleVideo}
                disabled={!videoAvailable}
                aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
              >
                {videoEnabled ? <VideocamIcon sx={{ fontSize: 20 }} /> : <VideocamOffIcon sx={{ fontSize: 20 }} />}
              </button>
            </div>
          </div>

          <form className="lobby-form-card" onSubmit={handleJoinClick} noValidate>
            <div>
              <h1>Ready to join?</h1>
              <p style={{ color: 'var(--text-secondary)', marginTop: 6, fontSize: '0.925rem' }}>
                Check your audio and video before entering the room.
              </p>
            </div>

            <div className="lobby-room-row">
              <span className="mono" style={{ color: 'var(--text-primary)' }}>
                {roomCode}
              </span>
              <button type="button" className="lobby-copy-btn" onClick={handleCopyLink}>
                {copiedLink ? (
                  <>
                    <CheckIcon sx={{ fontSize: 15 }} /> Copied link
                  </>
                ) : (
                  <>
                    <ContentCopyIcon sx={{ fontSize: 15 }} /> Copy invite
                  </>
                )}
              </button>
            </div>

            <div className="field-group">
              <label htmlFor="lobby-display-name" className="field-label">
                Display name
              </label>
              <input
                id="lobby-display-name"
                type="text"
                className="text-input"
                placeholder="Enter your name"
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  if (nameError) setNameError('');
                }}
                maxLength={50}
                autoFocus
              />
            </div>

            {nameError && <p className="inline-error">{nameError}</p>}
            {permissionMessage && (
              <p className="lobby-permission-note">{permissionMessage}</p>
            )}

            <button type="submit" className="btn-primary" style={{ width: '100%' }}>
              Join Room
            </button>
          </form>
        </main>
      </div>
    );
  }

  const localTileContent = (
    <>
      <video
        ref={localVideoRef}
        autoPlay
        muted
        playsInline
        style={{ display: videoEnabled || screenEnabled ? 'block' : 'none' }}
      />
      {!videoEnabled && !screenEnabled && (
        <div className="tile-avatar-fallback">
          <div className="lobby-avatar-circle">{getInitial(displayName)}</div>
          {!useFloatingPip && <span>Camera is off</span>}
        </div>
      )}
      {useFloatingPip && (
        <button
          type="button"
          className="pip-dock-toggle"
          onClick={() => setPipDocked(true)}
          aria-label="Expand self view into grid"
          title="Dock into grid"
        >
          <OpenInFullIcon sx={{ fontSize: 14 }} />
        </button>
      )}
      <div className="tile-overlay">
        <span className="tile-name">
          {displayName} (You){screenEnabled ? ' · Presenting' : ''}
        </span>
        <div className="tile-status-icons">
          {!audioEnabled && (
            <MicOffIcon sx={{ fontSize: 15, color: '#f87171' }} aria-label="Muted" />
          )}
        </div>
      </div>
    </>
  );

  return (
    <div className="call-stage">
      <header className="call-topbar">
        <div className="call-topbar-left">
          <span className="call-brand">
            <BrandLogo variant="dark" size={22} />
          </span>
          <span className="call-meta-sep" aria-hidden="true">·</span>
          <button
            type="button"
            className="call-room-copy"
            onClick={handleCopyLink}
            title="Copy invite link"
          >
            <span>{roomCode}</span>
            {copiedLink ? (
              <CheckIcon sx={{ fontSize: 14, color: '#4ade80' }} />
            ) : (
              <ContentCopyIcon sx={{ fontSize: 14 }} />
            )}
          </button>
        </div>

        <div className="call-topbar-right">
          <span className="tabular-nums">
            {totalParticipantsCount} {totalParticipantsCount === 1 ? 'person' : 'people'}
          </span>
          <span className="call-meta-sep" aria-hidden="true">·</span>
          <span className="mono">{formatDuration(callSeconds)}</span>
        </div>
      </header>

      {roomError && (
        <div
          style={{
            padding: '10px 16px',
            background: '#7f1d1d',
            color: '#fecaca',
            fontSize: '0.85rem',
            textAlign: 'center',
          }}
          role="alert"
        >
          {roomError}
        </div>
      )}

      <div className="call-body">
        <main className="video-grid-area" ref={videoAreaRef}>
          <div className={`video-grid ${gridClass}`}>
            {!useFloatingPip && (
              <div className={`video-tile is-local ${screenEnabled ? 'is-screen' : ''}`}>
                {localTileContent}
              </div>
            )}

            {remoteVideos.map((peer, idx) => {
              const info = participantMap.get(peer.socketId);
              return (
                <RemoteVideoTile
                  key={peer.socketId}
                  ref={idx === 0 ? primaryRemoteVideoRef : undefined}
                  stream={peer.stream}
                  participant={info}
                  isScreen={Boolean(info?.screen)}
                />
              );
            })}
          </div>

          {useFloatingPip && (
            <div
              ref={pipRef}
              className={`pip-floating-tile is-local ${screenEnabled ? 'is-screen' : ''} ${
                isDraggingPip ? 'is-dragging' : ''
              }`}
              style={{
                transform: `translate3d(${pipOffset.x}px, ${pipOffset.y}px, 0)`,
              }}
              onPointerDown={handlePipPointerDown}
              onPointerMove={handlePipPointerMove}
              onPointerUp={handlePipPointerUp}
              onPointerCancel={handlePipPointerUp}
              aria-label="Draggable self view picture-in-picture"
            >
              {localTileContent}
            </div>
          )}
        </main>

        {drawerTab && (
          <aside className="call-drawer" aria-label="Meeting panel">
            <div className="drawer-header">
              <div className="drawer-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'chat'}
                  className={`drawer-tab ${drawerTab === 'chat' ? 'active' : ''}`}
                  onClick={() => selectDrawerTab('chat')}
                >
                  Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'participants'}
                  className={`drawer-tab ${drawerTab === 'participants' ? 'active' : ''}`}
                  onClick={() => selectDrawerTab('participants')}
                >
                  People ({Math.max(participants.length, totalParticipantsCount)})
                </button>
              </div>
              <button
                type="button"
                className="drawer-close-btn"
                onClick={() => setDrawerTab(null)}
                aria-label="Close panel"
              >
                <CloseIcon sx={{ fontSize: 18 }} />
              </button>
            </div>

            {drawerTab === 'chat' ? (
              <>
                {privateMessageCount > 0 && (
                  <div className="chat-filter-bar">
                    <div className="chat-filter-tabs">
                      <button
                        type="button"
                        className={`chat-filter-btn ${chatFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setChatFilter('all')}
                      >
                        All ({messages.length})
                      </button>
                      <button
                        type="button"
                        className={`chat-filter-btn ${chatFilter === 'private' ? 'active' : ''}`}
                        onClick={() => setChatFilter('private')}
                      >
                        Private ({privateMessageCount})
                      </button>
                    </div>
                  </div>
                )}

                <div className="drawer-content">
                  {visibleMessages.length === 0 ? (
                    <div className="chat-empty">
                      {chatFilter === 'private'
                        ? 'No private messages yet.'
                        : 'No messages yet. Type @ to mention someone or pick a recipient below for a private message.'}
                    </div>
                  ) : (
                    visibleMessages.map((msg) => {
                      const isMine = msg.socketIdSender === socketIdRef.current;
                      const mentionsMe =
                        !isMine &&
                        Array.isArray(msg.mentions) &&
                        msg.mentions.some(
                          (m) =>
                            m.id === 'everyone' ||
                            m.id === socketIdRef.current ||
                            (m.name &&
                              m.name.toLowerCase() === displayName.trim().toLowerCase())
                        );

                      return (
                        <div
                          key={msg.id}
                          ref={(node) => {
                            if (node) messageNodesRef.current[msg.id] = node;
                          }}
                          className={`chat-msg ${isMine ? 'is-mine' : ''} ${
                            msg.isPrivate ? 'is-private' : ''
                          } ${mentionsMe ? 'mentions-me' : ''} ${
                            highlightedMsgId === msg.id ? 'is-highlighted' : ''
                          }`}
                        >
                          <div className="chat-msg-head">
                            <div className="chat-msg-meta">
                              <span className="chat-msg-sender">
                                {isMine ? 'You' : msg.sender}
                              </span>
                              {msg.isPrivate && (
                                <span className="chat-private-note">
                                  <LockOutlinedIcon sx={{ fontSize: 11, verticalAlign: '-1px', mr: 0.3 }} />
                                  {isMine
                                    ? `Private to ${msg.recipientName || 'participant'}`
                                    : 'Private to you'}
                                </span>
                              )}
                            </div>
                            <div className="chat-msg-right">
                              <button
                                type="button"
                                className="chat-reply-action"
                                onClick={() => startReply(msg)}
                                aria-label="Reply to message"
                              >
                                <ReplyIcon sx={{ fontSize: 13 }} />
                                <span>Reply</span>
                              </button>
                              <span className="chat-msg-time">
                                {formatTime(msg.timestamp)}
                              </span>
                            </div>
                          </div>

                          {msg.replyTo && (
                            <button
                              type="button"
                              className="chat-reply-quote"
                              onClick={() => jumpToMessage(msg.replyTo.id)}
                              title="Jump to original message"
                            >
                              <span className="chat-reply-quote-sender">
                                {msg.replyTo.socketIdSender === socketIdRef.current
                                  ? 'You'
                                  : msg.replyTo.sender}
                              </span>
                              <span className="chat-reply-quote-snippet">
                                {msg.replyTo.snippet}
                              </span>
                            </button>
                          )}

                          <p className="chat-msg-text">
                            {renderMessageWithMentions(msg.data, participants, displayName)}
                          </p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                {chatError && (
                  <div className="chat-error-banner" role="alert">
                    <span>{chatError}</span>
                    <button
                      type="button"
                      onClick={() => setChatError('')}
                      style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
                      aria-label="Dismiss error"
                    >
                      <CloseIcon sx={{ fontSize: 14 }} />
                    </button>
                  </div>
                )}

                <div className="chat-composer-wrap">
                  {mentionQuery !== null && mentionCandidates.length > 0 && (
                    <div className="mention-menu" role="listbox" aria-label="Mention suggestions">
                      {mentionCandidates.map((candidate, idx) => (
                        <button
                          key={candidate.id}
                          type="button"
                          role="option"
                          aria-selected={idx === mentionIndex}
                          className={`mention-option ${idx === mentionIndex ? 'is-active' : ''}`}
                          onClick={() => insertMention(candidate)}
                        >
                          <span>@{candidate.name}</span>
                          <span className="mention-option-hint">{candidate.hint}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {replyingTo && (
                    <div className="chat-reply-banner">
                      <span className="chat-reply-banner-text">
                        Replying to{' '}
                        <strong>
                          {replyingTo.socketIdSender === socketIdRef.current
                            ? 'yourself'
                            : replyingTo.sender}
                        </strong>
                        : {replyingTo.data}
                      </span>
                      <button
                        type="button"
                        className="drawer-close-btn"
                        style={{ width: 24, height: 24 }}
                        onClick={() => setReplyingTo(null)}
                        aria-label="Cancel reply"
                      >
                        <CloseIcon sx={{ fontSize: 14 }} />
                      </button>
                    </div>
                  )}

                  <div className="chat-recipient-row">
                    <label htmlFor="chat-recipient-select">Send to</label>
                    <select
                      id="chat-recipient-select"
                      className="chat-recipient-select"
                      value={recipientId}
                      onChange={(e) => setRecipientId(e.target.value)}
                    >
                      <option value="">Everyone in room</option>
                      {otherParticipants.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (Private)
                        </option>
                      ))}
                    </select>
                  </div>

                  <form className="chat-form" onSubmit={handleSendMessage}>
                    <input
                      ref={chatInputRef}
                      type="text"
                      className="chat-input"
                      placeholder={
                        recipientId
                          ? 'Write a private message...'
                          : 'Message everyone (type @ to mention)...'
                      }
                      aria-label="Chat message"
                      value={messageInput}
                      onChange={handleChatInputChange}
                      onKeyDown={handleChatKeyDown}
                      maxLength={1000}
                    />
                    <button
                      type="submit"
                      className="chat-send-btn"
                      disabled={!messageInput.trim()}
                      aria-label="Send message"
                    >
                      <SendIcon sx={{ fontSize: 17 }} />
                    </button>
                  </form>
                </div>
              </>
            ) : (
              <div className="drawer-content">
                {(participants.length > 0
                  ? participants
                  : [
                      {
                        id: 'local',
                        name: displayName,
                        audio: audioEnabled,
                        video: videoEnabled,
                        screen: screenEnabled,
                      },
                    ]
                ).map((p) => {
                  const isYou = p.id === socketIdRef.current || p.id === 'local';
                  return (
                    <div key={p.id} className="participant-row">
                      <div className="participant-info">
                        <div className="participant-initial">{getInitial(p.name)}</div>
                        <span className="participant-name">
                          {p.name}
                          {isYou ? ' (You)' : ''}
                        </span>
                      </div>
                      <div className="participant-icons">
                        {p.audio ? (
                          <MicIcon sx={{ fontSize: 16 }} />
                        ) : (
                          <MicOffIcon sx={{ fontSize: 16, color: '#f87171' }} />
                        )}
                        {p.video ? (
                          <VideocamIcon sx={{ fontSize: 16 }} />
                        ) : (
                          <VideocamOffIcon sx={{ fontSize: 16, color: '#94a3b8' }} />
                        )}
                        {!isYou && (
                          <button
                            type="button"
                            className="participant-dm-btn"
                            onClick={() => startDirectMessage(p.id)}
                            aria-label={`Message ${p.name} privately`}
                            title={`Private message ${p.name}`}
                          >
                            <ChatOutlinedIcon sx={{ fontSize: 15 }} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        )}
      </div>

      <footer className="call-controls-bar" aria-label="Call controls">
        <button
          type="button"
          className={`control-btn ${!audioEnabled ? 'is-off' : ''}`}
          onClick={toggleAudio}
          disabled={!audioAvailable}
          aria-label={audioEnabled ? 'Mute microphone' : 'Unmute microphone'}
        >
          {audioEnabled ? <MicIcon sx={{ fontSize: 19 }} /> : <MicOffIcon sx={{ fontSize: 19 }} />}
          <span className="control-btn-label">{audioEnabled ? 'Mute' : 'Unmute'}</span>
        </button>

        <button
          type="button"
          className={`control-btn ${!videoEnabled ? 'is-off' : ''}`}
          onClick={toggleVideo}
          disabled={!videoAvailable}
          aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
        >
          {videoEnabled ? (
            <VideocamIcon sx={{ fontSize: 19 }} />
          ) : (
            <VideocamOffIcon sx={{ fontSize: 19 }} />
          )}
          <span className="control-btn-label">
            {videoEnabled ? 'Stop video' : 'Start video'}
          </span>
        </button>

        {screenAvailable && (
          <button
            type="button"
            className={`control-btn ${screenEnabled ? 'is-active' : ''}`}
            onClick={toggleScreenShare}
            aria-label={screenEnabled ? 'Stop screen sharing' : 'Share screen'}
          >
            {screenEnabled ? (
              <StopScreenShareIcon sx={{ fontSize: 19 }} />
            ) : (
              <ScreenShareIcon sx={{ fontSize: 19 }} />
            )}
            <span className="control-btn-label">
              {screenEnabled ? 'Stop share' : 'Share'}
            </span>
          </button>
        )}

        {(browserPipSupported || remoteVideos.length > 0) && (
          <button
            type="button"
            className={`control-btn ${isBrowserPipActive || useFloatingPip ? 'is-active' : ''}`}
            onClick={() => {
              if (browserPipSupported) {
                toggleBrowserPip();
              } else {
                setPipDocked((d) => !d);
              }
            }}
            aria-label="Toggle picture-in-picture"
            title="Picture-in-Picture"
          >
            <PictureInPictureAltIcon sx={{ fontSize: 19 }} />
            <span className="control-btn-label">PiP</span>
          </button>
        )}

        <button
          type="button"
          className={`control-btn ${drawerTab === 'chat' ? 'is-active' : ''}`}
          onClick={() => toggleDrawerFromDock('chat')}
          aria-label="Toggle chat"
        >
          <ChatOutlinedIcon sx={{ fontSize: 19 }} />
          <span className="control-btn-label">Chat</span>
          {unreadCount > 0 && drawerTab !== 'chat' && (
            <span className={`unread-count ${hasUnreadMention ? 'is-mention' : ''}`}>
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`control-btn ${drawerTab === 'participants' ? 'is-active' : ''}`}
          onClick={() => toggleDrawerFromDock('participants')}
          aria-label="Toggle participants"
        >
          <PeopleOutlineIcon sx={{ fontSize: 19 }} />
          <span className="control-btn-label">People</span>
        </button>

        <button
          type="button"
          className="control-btn is-leave"
          onClick={handleLeaveCall}
          aria-label="Leave call"
        >
          <CallEndIcon sx={{ fontSize: 19 }} />
          <span className="control-btn-label">Leave</span>
        </button>
      </footer>
    </div>
  );
}
