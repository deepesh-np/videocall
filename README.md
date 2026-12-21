# 📹 Apna Video Call

### Connect. Communicate. Collaborate.

Apna Video Call is a real-time video conferencing web application built using the MERN stack, WebRTC, and Socket.IO. It aims to provide a simple platform for users to connect through browser-based video communication without requiring additional software installations.

The project explores peer-to-peer communication, real-time event handling, socket-based room management, and user authentication.

## ✨ Features

- **User Authentication:** User registration and login with password hashing using bcrypt.
- **Real-Time Communication:** Socket.IO-powered signaling and communication events.
- **Peer-to-Peer Architecture:** WebRTC-based peer connection implementation.
- **Meeting Rooms:** Room-based participant management using unique meeting URLs.
- **Live Media Access:** Browser-based camera and microphone permissions.
- **Screen Sharing Support:** Browser display-media API integration.
- **Real-Time Messaging:** Socket-based messaging infrastructure.
- **Participant Management:** Join and leave event handling.
- **Responsive Interface:** React-based frontend with Material UI components.

## 🛠️ Tech Stack

| Category | Technologies |
|---|---|
| Frontend | React.js, Vite |
| Backend | Node.js, Express.js |
| Database | MongoDB, Mongoose |
| Real-Time Communication | Socket.IO |
| Video Communication | WebRTC |
| Authentication | bcrypt, Token-based authentication |
| UI Components | Material UI |
| HTTP Client | Axios |
| Version Control | Git, GitHub |

## 🏗️ Project Structure

```text
Apna-Video-Call/
│
├── backend/
│   ├── src/
│   │   ├── controllers/
│   │   │   ├── socketManager.js
│   │   │   └── user.controller.js
│   │   │
│   │   ├── models/
│   │   │   ├── meeting.model.js
│   │   │   └── user.model.js
│   │   │
│   │   ├── routes/
│   │   │   └── users.routes.js
│   │   │
│   │   └── app.js
│   │
│   └── package.json
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── contexts/
│   │   │   └── AuthContext.jsx
│   │   ├── pages/
│   │   │   ├── Authentication.jsx
│   │   │   ├── VideoMeet.jsx
│   │   │   └── landing.jsx
│   │   ├── App.jsx
│   │   └── App.css
│   │
│   └── package.json
│
└── README.md
```

## ⚙️ Installation & Setup

### Prerequisites

Ensure you have the following installed:

- Node.js (v18 or above)
- npm
- MongoDB
- Git
- A modern browser with camera and microphone support

### 1. Clone the Repository

```bash
git clone <repository-url>
cd videocall-main
```

### 2. Backend Configuration

Navigate to the backend directory:

```bash
cd backend
npm install
```

Create a `.env` file inside the backend directory:

```env
PORT=8000
MONGODB_URL=your_mongodb_connection_string
```

Start the backend server:

```bash
npm run dev
```

The backend runs on:

`http://localhost:8000`

### 3. Frontend Configuration

Open another terminal:

```bash
cd frontend
npm install
npm run dev
```

The frontend runs on:

`http://localhost:5173`

## 🔄 How It Works

The application uses a combination of WebRTC and Socket.IO to facilitate browser-based communication.

**1. User Authentication**

Users can register and log in through the authentication interface. Passwords are hashed before being stored in MongoDB.

**2. Socket Connection**

Socket.IO establishes a persistent connection between the client and backend server.

**3. Room Management**

Users join meeting rooms through unique URL paths. The backend maintains participant information associated with each room.

**4. WebRTC Signaling**

The backend relays signaling messages between connected clients, enabling peer connection negotiation.

**5. Media Communication**

WebRTC uses browser media APIs to access camera and microphone streams and establish peer-to-peer media connections.

## 🧠 Technical Highlights

- Implemented socket-based room and participant management.
- Explored WebRTC signaling using SDP and ICE candidate exchange.
- Integrated MongoDB with Mongoose for persistent user data.
- Implemented password hashing with bcrypt.
- Used React Context API for centralized authentication state management.
- Integrated browser media APIs for audio and video access.

## 🔮 Future Improvements

- Implement robust meeting authentication and authorization.
- Implement reliable group video conferencing.
- Add persistent meeting history.
- Improve chat functionality with message persistence.
- Add mute/unmute and camera toggle controls.
- Introduce TURN server support for improved connectivity.
- Add meeting scheduling and invitation links.
- Deploy frontend and backend with production-ready configurations.

## 👨‍💻 Author

**Deepesh Narayan Prasad**

- GitHub: [deepesh-np](https://github.com/deepesh-np)
- LinkedIn: [Deepesh Narayan Prasad](https://www.linkedin.com/in/deepesh-np/)

---

⭐ If you find this project interesting, consider giving it a star!
