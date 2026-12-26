import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { initTheme } from './lib/theme';
import './styles/globals.css';

/**
 * HashRouter is deliberate: GitHub Pages serves static files and cannot rewrite
 * arbitrary deep links back to index.html, so client routes live after the `#`.
 */
initTheme();

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element in index.html');

createRoot(container).render(
  <StrictMode>
    <HashRouter>
      <App />
    </HashRouter>
  </StrictMode>,
);
