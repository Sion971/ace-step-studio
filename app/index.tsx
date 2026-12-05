import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { ResponsiveProvider } from './context/ResponsiveContext';
import { startPresence } from './services/presence';
import { watchStaleChunks } from './utils/staleChunk';
import { initialLanguage, loadLanguage } from './i18n/translations';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

startPresence();
watchStaleChunks();

// The interface's language comes from its own file: loaded before the first frame, so it never shows English for a moment.
// Drawn anyway if the file cannot be loaded (English then).
const draw = () => ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <AuthProvider>
      <ResponsiveProvider>
        <App />
      </ResponsiveProvider>
    </AuthProvider>
  </React.StrictMode>
);
loadLanguage(initialLanguage()).then(draw, draw);
