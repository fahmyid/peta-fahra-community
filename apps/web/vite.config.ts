import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
const workspace = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, workspace, ['API_PROXY_TARGET', 'REALTIME_PROXY_TARGET']);
  return {
    plugins: [react()],
    envDir: workspace,
    build: {
      assetsDir: 'assets-v1',
      // Keep the application entry point small by isolating the large, stable
      // third-party runtimes. These chunks are cacheable across app releases.
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;

            if (id.includes('/@xyflow/')) return 'vendor-xyflow';
            if (id.includes('/socket.io-client/') || id.includes('/engine.io-client/')) {
              return 'vendor-realtime';
            }
            if (id.includes('/@tanstack/')) return 'vendor-router';
            if (id.includes('/lucide-react/')) return 'vendor-icons';
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
              return 'vendor-react';
            }

            return 'vendor';
          },
        },
      },
    },
    server: {
      host: '127.0.0.1',
      port: 3100,
      strictPort: true,
      proxy: {
        // Local development keeps the browser same-origin while forwarding API
        // and realtime traffic to the configured local services.
        '/api': {
          target: environment.API_PROXY_TARGET ?? 'http://127.0.0.1:3200',
          changeOrigin: true,
        },
        '/health': {
          target: environment.API_PROXY_TARGET ?? 'http://127.0.0.1:3200',
          changeOrigin: true,
        },
        '/realtime': {
          target: environment.REALTIME_PROXY_TARGET ?? 'http://127.0.0.1:3300',
          changeOrigin: true,
          ws: true,
        },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 3100,
      strictPort: true,
    },
  };
});
