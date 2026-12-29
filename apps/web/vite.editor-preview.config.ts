import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// A standalone local-document editor: no API proxy, login, live data or environment file.
export default defineConfig({
  plugins: [react()],
  envDir: false,
  define: { 'import.meta.env.VITE_LOCAL_PREVIEW': JSON.stringify('1'), 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('.'), 'import.meta.env.VITE_REALTIME_URL': JSON.stringify('.') },
  publicDir: false,
  build: {
    outDir: '../../runtime/editor-preview/dist',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('./e2e/editor-fixture.html', import.meta.url)) },
  },
});
