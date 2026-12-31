# Apna Video Call — Architecture & Interview Guide

This document explains the end-to-end architecture, technology choices, tradeoffs, security design, scaling blueprint, and high-signal interview questions for **Apna Video Call**.

---

## 1. High-Level System Architecture

```
                        ┌────────────────────────────────────┐
                        │          Browser Client            │
                        │    React 19 + Vite SPA (port 3000) │
                        │  - Landing / Auth / Home / Lobby   │
                        │  - RTCPeerConnection (WebRTC Mesh) │
                        │  - Socket.IO Client (Signaling)    │
                        └───────────────┬────────────────────┘
                                        │
                      HTTP/REST + WebSocket (Same Origin :3000)
                                        │
                        ┌───────────────▼────────────────────┐
                        │   Node.js 22 + Express 5 Server    │
                        │  - Serves built React frontend     │
                        │  - REST API (/api/v1/users/*)      │
                        │  - Health check (/api/health)      │
                        │  - Socket.IO Signaling Server      │
                        │  - Rate limiting & security headers│
                        └───────┬────────────────────┬───────┘
                                │                    │
                   Mongoose ORM │                    │ Signaling Events
                                │                    │ (SDP / ICE / Chat /
                                ▼                    │  Presence / Mute State)
                 ┌──────────────────────────┐        ▼
                 │   MongoDB (when online)  │   In-Memory Room State
                 │   - users collection     │   - rooms Map
                 │   - meetings collection  │   - roomMessages (bounded 200)
                 │   (graceful in-memory    │   - socketToRoom Map
                 │    fallback if offline)  │
                 └──────────────────────────┘

        Media Plane (Direct Peer-to-Peer, NEVER routed through Express):
        ┌──────────┐   SRTP Encrypted Video/Audio/Screen   ┌──────────┐
        │ Peer A   │◄─────────────────────────────────────►│ Peer B   │
        └────┬─────┘                                       └────┬─────┘
             └────────────── STUN (NAT Discovery) ──────────────┘
                            stun.l.google.com:19302
```

### Separation of Planes
A crucial interview concept for real-time media apps is splitting the **Control Plane** from the **Media Plane**:
1. **Control / Signaling Plane (Express + Socket.IO)**: Coordinates authentication, meeting history, room membership, SDP offer/answer exchange, ICE candidate relay, chat messages, and mic/camera mute state. Payloads are tiny JSON messages (bytes to a few KB).
2. **Media Plane (WebRTC P2P)**: Carries encrypted audio, video, and screen-share tracks directly between browsers over UDP/SRTP. This keeps server bandwidth costs near zero for small rooms and minimizes glass-to-glass latency.

---

## 2. End-to-End Call Flow (Step-by-Step)

1. **Pre-Call Lobby (`/:url`)**:
   - Browser requests media via `navigator.mediaDevices.getUserMedia({ video: true, audio: true })`.
   - Falls back gracefully to audio-only, then to a synthetic black/silent `MediaStream` (`createSilentBlackStream`) if hardware is absent or permission is denied — ensuring SDP negotiation still succeeds so users can watch and chat.
2. **Joining the Room**:
   - Client connects to Socket.IO on the same origin (`window.location.origin`) and emits `join-call` with `{ roomCode, name, video, audio }`.
   - Server validates `roomCode` against `/^[a-zA-Z0-9_-]{3,64}$/`, idempotently removes the socket from any prior room, adds it to `rooms.get(roomCode)`, and broadcasts `user-joined` with the authoritative participant directory.
   - Server also replays bounded room chat history (`chat-history`) to the joining client.
3. **Offer / Answer Handshake (Glare Prevention)**:
   - Only the **newly joined peer** (`joinedId === socketIdRef.current`) creates SDP offers for existing peers. Existing peers only respond with SDP answers.
   - *Why?* This simple asymmetry avoids **SDP glare** (two peers simultaneously sending competing offers).
4. **ICE Candidate Exchange**:
   - Each `RTCPeerConnection` queries Google's STUN server (`stun:stun.l.google.com:19302`) to discover its public IP:port mapping (ICE candidate).
   - Candidates trickle over Socket.IO `signal` events. The server strictly verifies both sender and target sockets belong to the **same room** before forwarding.
5. **Screen Sharing (`replaceTrack`)**:
   - Uses `navigator.mediaDevices.getDisplayMedia()` and swaps the video track on every active `RTCPeerConnection` via `RTCRtpSender.replaceTrack(screenTrack)`.
   - *Why?* Unlike `addTrack` / removing tracks, `replaceTrack` requires **zero SDP renegotiation**, meaning no video freeze or dropped connection when starting or stopping screen share.
6. **Leave & Cleanup**:
   - Stops all camera/mic/screen tracks (turning off the hardware indicator light immediately), closes all `RTCPeerConnection` instances, emits `leave-call`, and disconnects Socket.IO.
   - When the last participant leaves a room, the server deletes both `rooms.get(roomCode)` and `roomMessages.get(roomCode)` to prevent memory leaks.

---

## 3. Why MongoDB? (And Honest Tradeoffs)

### Why MongoDB was chosen for this app
- **Simple document model**: `User` and `Meeting` records are self-contained JSON-like documents with minimal relational joins.
- **Fast iteration & schema flexibility**: Adding optional metadata (e.g., `title`, `tokenHash`, `tokenExpiresAt`, future `settings` or `recordingUrl`) does not require heavy DDL migrations.
- **JavaScript ecosystem fit**: Mongoose integrates naturally with Node.js/Express and provides clean validation, timestamps, and compound indexing (`{ user_id: 1, date: -1 }`).
- **Write throughput for meeting logs**: Appending/updating meeting activity records scales easily via horizontal sharding by `user_id` or `meetingCode`.

### Honest Tradeoffs — MongoDB vs PostgreSQL (SQL)

| Dimension | MongoDB (Current Choice) | PostgreSQL (Alternative) |
|---|---|---|
| **Data Model** | Flexible JSON documents; great for evolving metadata | Strict relational schema; great for complex joins |
| **Joins & Reporting** | `$lookup` is slower and less ergonomic than SQL JOINs | Native JOINs, CTEs, window functions, billing/analytics |
| **Transactions (ACID)** | Supported in replica sets, higher overhead across shards | Best-in-class ACID transactions out of the box |
| **When to Switch?** | Stay while records are simple (`users`, `meetings`, preferences) | Switch if you add **teams/orgs, RBAC permissions, calendar scheduling, invoicing/billing, or rich analytics** |

### Why NOT store active room/WebRTC state in MongoDB?
- Active participants and signaling messages are **ephemeral, sub-second, high-churn** state. Writing ICE candidates or mute toggles to disk would crush DB IOPS and add unnecessary latency.
- Single-node: in-memory `Map` (fast, $O(1)$ lookups, zero network hop).
- Multi-node production: **Redis** (in-memory, TTL expiration, Pub/Sub for Socket.IO Redis Adapter).

---

## 4. WebRTC Topology Tradeoffs: Mesh vs SFU vs MCU

This app uses a **P2P Mesh** topology.

| Topology | Upload per Client (for N users) | Server Media Cost | Latency | Sweet Spot |
|---|---|---|---|---|
| **Mesh (Current)** | $N - 1$ outgoing streams | **$0** (signaling only) | Lowest (direct P2P) | **2–6 participants** |
| **SFU** (e.g., LiveKit, Mediasoup, Janus) | **1** outgoing stream (+ simulcast layers) | Moderate (forwards packets, no decode/encode) | Low | **6–100+ participants** |
| **MCU** (Multipoint Control Unit) | **1** outgoing stream | Very High (decodes, mixes into 1 grid, re-encodes) | Higher | Legacy devices, recording/broadcast |

### Bandwidth Math (Concrete Interview Answer)
Suppose each video stream is ~1.5 Mbps:
- **4-person Mesh**: each user uploads $3 \times 1.5 = 4.5\text{ Mbps}$ and downloads $4.5\text{ Mbps}$ — works smoothly on broadband.
- **10-person Mesh**: each user uploads $9 \times 1.5 = 13.5\text{ Mbps}$ and downloads $13.5\text{ Mbps}$ — saturates consumer uplinks and CPU (encoding 9 streams).
- **Migration path**: Keep the exact same Express auth + REST API + room UX, and swap the client signaling target from direct peers to an **SFU** like **LiveKit** or **Mediasoup**.

---

## 5. Socket.IO vs Raw WebSockets vs SSE vs Polling

| Option | Bidirectional | Rooms / Namespaces | Auto-Reconnect | Fallback | Tradeoff |
|---|---|---|---|---|---|
| **Socket.IO (Current)** | Yes | Built-in | Built-in | HTTP long-polling | Slight wire overhead; requires Redis Adapter + sticky sessions to scale |
| **Raw `ws`** | Yes | Manual | Manual | None | Lighter & standard protocol, more boilerplate |
| **SSE (`EventSource`)** | Server → Client only | Manual | Built-in | Built-in | Cannot push client signals/chat over same channel |
| **Short/Long Polling** | Simulated | Manual | N/A | N/A | High latency, wasted HTTP requests |

*Why Socket.IO here?* WebRTC signaling requires fast bidirectional delivery, room-scoped fan-out, and graceful reconnection when users switch Wi-Fi/cellular networks.

---

## 6. Security & Production Readiness Decisions

1. **Password Hashing (`bcryptjs`, cost 10)**:
   - Uses pure-JS `bcryptjs` (avoids native C++ `node-gyp` build failures across Linux/container targets). Salted per-user hashes protect against rainbow table attacks.
2. **Bearer Session Tokens Held in Memory (Not `localStorage`)**:
   - Tokens are 32 random bytes (`crypto.randomBytes(32).toString('hex')`).
   - Only the **SHA-256 hash** (`tokenHash`) is persisted server-side alongside a 24-hour expiration (`tokenExpiresAt`). If the database is leaked, raw session tokens cannot be replayed.
   - Holding the token in React memory (`useRef`) eliminates token theft via `localStorage` XSS reads. *(Tradeoff: refreshing the page signs the user out. In a multi-page production deployment on a custom domain, migrate to `HttpOnly; Secure; SameSite=Strict` cookies with CSRF protection.)*
3. **Room-Scoped Signaling Validation**:
   - The backend checks `senderRoom === targetRoom` before relaying any `signal` (SDP/ICE) payload, preventing cross-room eavesdropping or signaling injection.
4. **Input Validation & NoSQL Injection Defense**:
   - Every request field is checked with `typeof === 'string'`, trimmed, lowercased (usernames), length-capped, and regex-validated (`USERNAME_REGEX`, `MEETING_CODE_REGEX`). MongoDB operators like `{ "$gt": "" }` are rejected before ever reaching a query.
5. **Rate Limiting & Memory Hygiene**:
   - Auth endpoints (`/login`, `/register`) apply an in-memory sliding-window rate limiter returning `429 Too Many Requests` and periodically prune expired keys.
   - Room chat buffers are capped at `MAX_MESSAGES_PER_ROOM = 200` and deleted when the room empties.
6. **HTTP Security Headers & Graceful Shutdown**:
   - Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(self), microphone=(self), display-capture=(self)`. Omits `X-Frame-Options` so embedded preview environments work cleanly.
   - Disables `x-powered-by`, configures `trust proxy`, exposes `/api/health` for load balancer readiness checks, and handles `SIGTERM`/`SIGINT` cleanly (closing Socket.IO, HTTP server, and MongoDB connection).
7. **Single-Process Deployment (Port 3000)**:
   - Express serves both `/api/*`, Socket.IO upgrades, and the built Vite SPA (`frontend/dist`) from port `3000` on `0.0.0.0`, simplifying deployment, removing CORS friction in production, and supporting SPA client-side routing via Express 5-compatible fallback middleware.

---

## 7. Scaling Blueprint: 100 → 100,000 Concurrent Users

1. **Horizontal API & Signaling Tier**:
   - Run multiple stateless Express/Socket.IO pods behind a Load Balancer (ALB/Nginx/Envoy) with **sticky sessions** (required for Socket.IO HTTP long-polling handshake) or WebSocket-only transport.
   - Attach **`@socket.io/redis-adapter`** so rooms broadcast across all server instances.
2. **TURN Relay Infrastructure (`coturn`)**:
   - ~15–20% of corporate/mobile users sit behind **symmetric NATs or strict firewalls** where STUN fails.
   - Deploy geographically distributed **coturn** servers using **time-limited HMAC credentials** generated by the backend so relay bandwidth cannot be abused.
3. **Media Plane Upgrade (SFU)**:
   - Replace Mesh with a clustered **SFU** (LiveKit / Mediasoup) supporting **simulcast** (sending 180p/360p/720p layers so slow receivers get lower bitrates without degrading everyone else).
4. **Database Tier**:
   - MongoDB Atlas Replica Set (primary + 2 secondaries) with automated backups, TTL index on expired sessions, and compound index `{ user_id: 1, date: -1 }` for fast paginated meeting history.
5. **Auth & Rate Limiting**:
   - Move rate-limiter counters and session state from Node.js memory to **Redis** so limits stay consistent across replicas.
6. **Observability**:
   - Structured JSON logs (`pino`), Prometheus metrics (active rooms, socket count, ICE failure rate, API p95/p99 latency), and WebRTC client stats via `pc.getStats()` (packet loss, jitter, RTT).

---

## 8. Common Interview Questions & Concise Strong Answers

**Q1: Why doesn't the video stream go through your Node.js server?**
> Node.js is single-threaded and routing gigabits of real-time video would exhaust server CPU and egress bandwidth immediately. By separating the control plane (Socket.IO signaling) from the media plane (WebRTC P2P), the server only handles tiny SDP/ICE JSON payloads while encrypted media flows directly between browsers.

**Q2: What is the difference between STUN and TURN?**
> **STUN** lets a peer discover its own public IP:port behind a typical NAT so direct P2P can connect — it's lightweight and free. **TURN** is a relay server used when symmetric NATs or restrictive firewalls block direct connections. In production, STUN handles ~80–85% of calls and TURN acts as the reliable fallback.

**Q3: What happens if two users join at the exact same moment and send SDP offers simultaneously (glare)?**
> In this app, only the newly joined peer sends offers to existing peers, reducing glare for sequential joins. For simultaneous joins at production scale, use the W3C **Perfect Negotiation** pattern: assign one peer as "polite" (rolls back its offer on collision) and one as "impolite" (ignores incoming colliding offer), deterministic by comparing socket IDs (`myId < peerId`).

**Q4: Why hash session tokens in the database instead of storing them directly?**
> Just like passwords, storing raw tokens means a read-only SQL/NoSQL leak lets attackers hijack active sessions. Storing only `sha256(token)` means the leaked hash is useless for authentication. Because the token itself has 256 bits of cryptographic entropy, a fast hash (SHA-256) is sufficient — slow hashing like bcrypt is only needed for low-entropy human passwords.

**Q5: Why not use JWTs instead of opaque server-side tokens?**
> Opaque tokens allow **instant server-side revocation** (sign out immediately invalidates `tokenHash` in the DB/Redis). Stateless JWTs cannot be revoked before expiration without adding a revocation blocklist — which reintroduces the server lookup anyway. For a small/medium app with one backend, opaque tokens are simpler and safer.

**Q6: How do you prevent memory leaks in a Socket.IO server?**
> Three safeguards: (1) Always clean up room membership and delete empty rooms inside the `disconnect` handler, (2) cap per-room chat buffers (`MAX_MESSAGES_PER_ROOM = 200`), and (3) periodically prune expired rate-limit entries with `.unref()` so background timers don't block graceful shutdown.

**Q7: Why use `RTCRtpSender.replaceTrack()` for screen sharing?**
> Replacing the video track in place swaps the outbound frames from webcam to display stream **without altering the SDP media line** or triggering a new offer/answer handshake. That avoids black-screen renegotiation delays and makes toggling screen share instant.

**Q8: How would you handle a user whose camera/mic is blocked or missing?**
> Detect `getUserMedia` failure, retry audio-only, and if still unavailable, generate a silent/black dummy `MediaStream` (canvas capture + muted Web Audio oscillator) so the user can still complete WebRTC negotiation, view remote video, and participate in room chat.

**Q9: If you had to scale Socket.IO to 10 server instances behind a load balancer, what breaks first?**
> In-memory `rooms` and `roomMessages` Maps aren't shared across instances — User A on Server 1 wouldn't receive signals from User B on Server 2. Fix it by adding `@socket.io/redis-adapter` for cross-node pub/sub, moving room metadata and chat history to Redis, and enabling sticky sessions (or WebSocket-only transport) on the load balancer.

**Q10: Why did you choose `bcryptjs` over native `bcrypt`?**
> Native `bcrypt` compiles C++ bindings via `node-gyp`, which frequently fails or slows builds across slim Linux containers and mismatched Node ABIs. `bcryptjs` provides the exact same Blowfish algorithm in pure JS with zero native toolchain requirements. *(For extreme high-QPS auth services, prefer Node's built-in `crypto.scrypt` or `@node-rs/argon2`.)*
