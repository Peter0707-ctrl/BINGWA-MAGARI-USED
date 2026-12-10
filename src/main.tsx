import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { installGlobalErrorHandlers } from './utils/logger';
import { initPwaInstallCapture } from './utils/pwaInstall';
import { initPwaUpdater } from './utils/pwaUpdater';

installGlobalErrorHandlers();
initPwaInstallCapture();
initPwaUpdater();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
