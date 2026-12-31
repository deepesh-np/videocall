/** @format */

import React, { useContext, useEffect, useRef, useState, useCallback } from 'react';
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
import { AuthContext } from '../contexts/AuthContext';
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

// Generates a silent/black MediaStream so WebRTC SDP negotiation succeeds even without hardware devices
const createSilentBlackStream = () => {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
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
};

function RemoteVideoTile({ stream, participant, isScreen }) {
  const videoRef = useRef(null);

  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  const displayName = participant?.name || 'Participant';
  const hasActiveVideo = participant?.video || participant?.screen;

  return (
    <div className={`video-tile ${isScreen ? 'is-screen' : ''}`}>
      <video
        ref={videoRef}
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
        <span className="tile-name">{displayName}</span>
        <div className="tile-status-icons">
          {!participant?.audio && (
            <MicOffIcon sx={{ fontSize: 16, color: '#f87171' }} aria-label="Muted" />
          )}
        </div>
      </div>
    </div>
  );
}

export default function VideoMeetComponent() {
  const { url: roomCodeParam } = useParams();
  const navigate = useNavigate();
  const { user, isAuthenticated, addToUserHistory } = useContext(AuthContext);

  const roomCode = (roomCodeParam || 'lobby').trim();

  const socketRef = useRef(null);
  const socketIdRef = useRef('');
  const connectionsRef = useRef({});
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const localVideoRef = useRef(null);
  const lobbyVideoRef = useRef(null);
  const chatEndRef = useRef(null);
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

  const [remoteVideos, setRemoteVideos] = useState([]); // [{ socketId, stream }]
  const [participants, setParticipants] = useState([]); // server directory

  const [drawerTab, setDrawerTab] = useState(null); // null | 'chat' | 'participants'
  const [messages, setMessages] = useState([]);
  const [messageInput, setMessageInput] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);

  const [copiedLink, setCopiedLink] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const [roomError, setRoomError] = useState('');

  const drawerTabRef = useRef(drawerTab);
  drawerTabRef.current = drawerTab;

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
    stopStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;
    stopStreamTracks(localStreamRef.current);
    localStreamRef.current = null;

    Object.values(connectionsRef.current).forEach((pc) => {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    });
    connectionsRef.current = {};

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

  // Request camera/mic permissions once on mount
  useEffect(() => {
    let cancelled = false;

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
          video: true,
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
        }
      } catch {
        // Try audio-only fallback before declaring unavailable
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

    return () => {
      cancelled = true;
      cleanupCall();
    };
  }, [cleanupCall]);

  // Attach stream to active local video element when transitioning out of lobby
  useEffect(() => {
    const activeStream = screenEnabled && screenStreamRef.current
      ? screenStreamRef.current
      : localStreamRef.current;

    if (!inLobby && localVideoRef.current && activeStream) {
      localVideoRef.current.srcObject = activeStream;
    }
    if (inLobby && lobbyVideoRef.current && localStreamRef.current) {
      lobbyVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [inLobby, screenEnabled, videoEnabled]);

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

  const appendMessage = useCallback((msg) => {
    if (!msg?.id || seenMessageIdsRef.current.has(msg.id)) return;
    seenMessageIdsRef.current.add(msg.id);
    setMessages((prev) => [...prev, msg]);
    if (drawerTabRef.current !== 'chat' && msg.socketIdSender !== socketIdRef.current) {
      setUnreadCount((c) => c + 1);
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
  }, []);

  const createPeerConnection = useCallback((peerId) => {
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
      outgoing.getTracks().forEach((track) => {
        pc.addTrack(track, outgoing);
      });
    }

    return pc;
  }, [ensureOutgoingStream]);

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
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          if (signal.sdp.type === 'offer') {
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
          await pc.addIceCandidate(new RTCIceCandidate(signal.ice));
        }
      } catch (err) {
        console.warn('WebRTC signaling error:', err?.message || err);
      }
    },
    [createPeerConnection]
  );

  const connectToRoom = useCallback(() => {
    const cleanName = displayName.trim();
    const socket = io(window.location.origin, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 5,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      socketIdRef.current = socket.id;
      socket.emit('join-call', {
        roomCode,
        name: cleanName,
        video: videoEnabled,
        audio: audioEnabled,
      });
    });

    socket.on('room-error', (payload) => {
      setRoomError(payload?.message || 'Unable to join this room.');
    });

    socket.on('signal', handleSignalFromServer);

    socket.on('chat-history', (history) => {
      if (Array.isArray(history)) {
        history.forEach((msg) => appendMessage(msg));
      }
    });

    socket.on('chat-message', (data, sender, socketIdSender, id, timestamp) => {
      appendMessage({
        id: id || `${socketIdSender}-${Date.now()}-${Math.random()}`,
        data,
        sender,
        socketIdSender,
        timestamp: timestamp || new Date().toISOString(),
      });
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

      // The newly joined client initiates SDP offers to existing peers to prevent offer glare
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
  }, [
    displayName,
    roomCode,
    videoEnabled,
    audioEnabled,
    handleSignalFromServer,
    appendMessage,
    createPeerConnection,
  ]);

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
    }
    emitMediaState({ video: videoEnabled, audio: audioEnabled, screen: false });
  }, [videoEnabled, audioEnabled, emitMediaState]);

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
      }

      screenTrack.onended = () => {
        stopScreenShare();
      };

      emitMediaState({ video: videoEnabled, audio: audioEnabled, screen: true });
    } catch {
      // User cancelled screen picker
    }
  };

  const handleSendMessage = (e) => {
    e.preventDefault();
    const text = messageInput.trim();
    if (!text || !socketRef.current) return;
    socketRef.current.emit('chat-message', text, displayName.trim() || 'Guest');
    setMessageInput('');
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

  const toggleDrawer = (tab) => {
    if (drawerTab === tab) {
      setDrawerTab(null);
      return;
    }
    setDrawerTab(tab);
    if (tab === 'chat') {
      setUnreadCount(0);
    }
  };

  const participantMap = new Map(participants.map((p) => [p.id, p]));
  const totalTiles = 1 + remoteVideos.length;
  const gridClass =
    totalTiles === 1
      ? 'count-1'
      : totalTiles === 2
        ? 'count-2'
        : totalTiles <= 4
          ? 'count-4'
          : 'count-many';

  if (inLobby) {
    return (
      <div className="lobby-page">
        <header className="site-header">
          <div className="site-header-inner">
            <Link to={isAuthenticated ? '/home' : '/'} className="brand-wordmark">
              Apna Video Call
            </Link>
            <div className="header-action">
              <Link
                to={isAuthenticated ? '/home' : '/'}
                className="btn-ghost"
              >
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
                title={audioAvailable ? (audioEnabled ? 'Mute microphone' : 'Unmute microphone') : 'Microphone unavailable'}
              >
                {audioEnabled ? <MicIcon sx={{ fontSize: 20 }} /> : <MicOffIcon sx={{ fontSize: 20 }} />}
              </button>
              <button
                type="button"
                className={`lobby-icon-btn ${!videoEnabled ? 'is-off' : ''}`}
                onClick={toggleVideo}
                disabled={!videoAvailable}
                aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
                title={videoAvailable ? (videoEnabled ? 'Turn camera off' : 'Turn camera on') : 'Camera unavailable'}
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

  return (
    <div className="call-stage">
      <header className="call-topbar">
        <div className="call-topbar-left">
          <span className="call-brand">Apna Video Call</span>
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
            {totalTiles} {totalTiles === 1 ? 'participant' : 'participants'}
          </span>
          <span className="call-meta-sep" aria-hidden="true">·</span>
          <span className="mono">{formatDuration(callSeconds)}</span>
        </div>
      </header>

      {roomError && (
        <div
          style={{
            padding: '10px 20px',
            background: '#7f1d1d',
            color: '#fecaca',
            fontSize: '0.875rem',
            textAlign: 'center',
          }}
          role="alert"
        >
          {roomError}
        </div>
      )}

      <div className="call-body">
        <main className="video-grid-area">
          <div className={`video-grid ${gridClass}`}>
            <div className={`video-tile is-local ${screenEnabled ? 'is-screen' : ''}`}>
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
                  <span>Camera is off</span>
                </div>
              )}
              <div className="tile-overlay">
                <span className="tile-name">
                  {displayName} (You){screenEnabled ? ' · Presenting' : ''}
                </span>
                <div className="tile-status-icons">
                  {!audioEnabled && (
                    <MicOffIcon sx={{ fontSize: 16, color: '#f87171' }} aria-label="Muted" />
                  )}
                </div>
              </div>
            </div>

            {remoteVideos.map((peer) => {
              const info = participantMap.get(peer.socketId);
              return (
                <RemoteVideoTile
                  key={peer.socketId}
                  stream={peer.stream}
                  participant={info}
                  isScreen={Boolean(info?.screen)}
                />
              );
            })}
          </div>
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
                  onClick={() => toggleDrawer('chat')}
                >
                  Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'participants'}
                  className={`drawer-tab ${drawerTab === 'participants' ? 'active' : ''}`}
                  onClick={() => toggleDrawer('participants')}
                >
                  People ({Math.max(participants.length, totalTiles)})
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
                <div className="drawer-content">
                  {messages.length === 0 ? (
                    <div className="chat-empty">
                      No messages yet. Share a link or note with everyone in the room.
                    </div>
                  ) : (
                    messages.map((msg) => {
                      const isMine = msg.socketIdSender === socketIdRef.current;
                      return (
                        <div
                          key={msg.id}
                          className={`chat-msg ${isMine ? 'is-mine' : ''}`}
                        >
                          <div className="chat-msg-head">
                            <span className="chat-msg-sender">
                              {isMine ? 'You' : msg.sender}
                            </span>
                            <span className="chat-msg-time">
                              {formatTime(msg.timestamp)}
                            </span>
                          </div>
                          <p className="chat-msg-text">{msg.data}</p>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                <form className="chat-form" onSubmit={handleSendMessage}>
                  <input
                    type="text"
                    className="chat-input"
                    placeholder="Send a message..."
                    aria-label="Chat message"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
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
                          {p.name}{isYou ? ' (You)' : ''}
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
          <span className="control-btn-label">{videoEnabled ? 'Stop video' : 'Start video'}</span>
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

        <button
          type="button"
          className={`control-btn ${drawerTab === 'chat' ? 'is-active' : ''}`}
          onClick={() => toggleDrawer('chat')}
          aria-label="Toggle chat"
        >
          <ChatOutlinedIcon sx={{ fontSize: 19 }} />
          <span className="control-btn-label">Chat</span>
          {unreadCount > 0 && drawerTab !== 'chat' && (
            <span className="unread-count">{unreadCount > 9 ? '9+' : unreadCount}</span>
          )}
        </button>

        <button
          type="button"
          className={`control-btn ${drawerTab === 'participants' ? 'is-active' : ''}`}
          onClick={() => toggleDrawer('participants')}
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
