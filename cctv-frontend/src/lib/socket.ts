import { io } from 'socket.io-client';

// Socket.IO is mounted at the backend root, so strip the trailing /api from the API base URL
const SOCKET_URL = import.meta.env.VITE_API_BASE_URL
  ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/api\/?$/, '')
  : 'http://localhost:3000';

export const socket = io(SOCKET_URL, {
  autoConnect: false, // Connect manually when token is available
});
