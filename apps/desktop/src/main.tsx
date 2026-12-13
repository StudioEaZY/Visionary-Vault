import React from 'react';
import ReactDOM from 'react-dom/client';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { createTauriHostBridge, globalPlatformRegistry, isTauriRuntime } from '@awe/core';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@praxis/themes/textures.css';
import '@awe/dom/styles.css';
import './styles/praxis-awe-bridge.css';
import App from './App';

if (isTauriRuntime()) {
  globalPlatformRegistry.setHostBridge(
    createTauriHostBridge({
      getCurrentWindow,
      WebviewWindow,
      getWindowByLabel: (label) => WebviewWindow.getByLabel(label),
      dragMode: 'hybrid',
      popoutDecorations: true,
    }),
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
