import { io } from 'socket.io-client';

// Same origin: nginx (prod) or the Vite proxy (dev) forwards /socket.io.
const socket = io({ autoConnect: true, transports: ['websocket', 'polling'] });
export default socket;
