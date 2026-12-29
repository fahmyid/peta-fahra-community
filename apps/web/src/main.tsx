import { StrictMode } from 'react'; import { createRoot } from 'react-dom/client'; import { App } from './App'; import './styles.css';
const rootElement = document.getElementById('root');

if (!rootElement) {
  console.error('Node root tidak ditemukan di halaman ini. Pastikan <div id="root"></div> ada di index.html.');
  document.body.innerHTML =
    '<div style="padding:24px;color:#e5e7eb;background:#0b0f14;font-family:Arial,Helvetica,sans-serif;">Node root tidak ditemukan di halaman ini.</div>';
} else {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
