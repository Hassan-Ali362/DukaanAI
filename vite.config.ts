import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const backendPort = env.PORT || '8080';
  return {
    root: 'src/client',
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': 'http://127.0.0.1:' + backendPort,
        '/webhook': 'http://127.0.0.1:' + backendPort,
        '/healthz': 'http://127.0.0.1:' + backendPort
      }
    },
    build: {
      outDir: '../../dist/client',
      emptyOutDir: true
    }
  };
});
