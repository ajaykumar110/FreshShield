import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API + WebSocket calls are proxied to the local backend.
// In production (EC2), nginx does the same proxying, so the frontend code
// always uses relative URLs.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:5000', ws: true }
    }
  },
  build: { outDir: 'dist' }
});
