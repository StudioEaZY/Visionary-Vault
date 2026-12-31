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
import { CanvasMiniApp } from './canvas/CanvasMiniApp';
import { vaultTransport } from './transport';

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

// Global frontend crash hooks -> persisted to StudioEaZY.VisionaryVault/<channel>/logs.
if (typeof window !== 'undefined') {
  window.addEventListener('error', (ev) => {
    const msg = ev.message || 'Uncaught window error';
    const stack = ev.error instanceof Error ? ev.error.stack : `${ev.filename}:${ev.lineno}:${ev.colno}`;
    void vaultTransport.logCrash('window_error', msg, stack);
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    const msg = reason instanceof Error ? reason.message : String(reason ?? 'Unhandled promise rejection');
    const stack = reason instanceof Error ? reason.stack : undefined;
    void vaultTransport.logCrash('unhandled_rejection', msg, stack);
  });
}

// Promote portaled Praxis dropdowns & pickers into the HTML Top Layer so they stay above <dialog showModal()>
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  const promoteTopLayer = (el: HTMLElement) => {
    if (!el.matches('[role="listbox"][data-praxis-platform], [role="dialog"][data-praxis-platform]')) {
      return;
    }
    try {
      if (!el.hasAttribute('popover')) {
        el.setAttribute('popover', 'manual');
      }
      if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
        el.showPopover();
      }
    } catch {
      // ignore if browser/webview does not support manual popover
    }
  };

  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) {
          promoteTopLayer(node);
        }
      });
    }
  });
  obs.observe(document.body, { childList: true });
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const stack = [error.stack, info.componentStack].filter(Boolean).join('\n');
    void vaultTransport.logCrash('react_error_boundary', error.message, stack);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            width: '100vw',
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            padding: '24px',
            backgroundColor: '#111318',
            color: '#f0f3f8',
            fontFamily: 'system-ui, sans-serif',
            textAlign: 'center',
          }}
        >
          <h2 style={{ margin: 0, fontSize: '18px' }}>Visionary Vault hit an unexpected UI error</h2>
          <pre
            style={{
              maxWidth: '640px',
              maxHeight: '180px',
              overflow: 'auto',
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: '#1b1f27',
              fontSize: '12px',
              textAlign: 'left',
              whiteSpace: 'pre-wrap',
            }}
          >
            {this.state.error.message}
          </pre>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '7px 14px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#479ef5',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              Reload App
            </button>
            {vaultTransport.runtimeKind === 'tauri' && (
              <button
                type="button"
                onClick={() => void vaultTransport.openCrashLog()}
                style={{
                  padding: '7px 14px',
                  borderRadius: '6px',
                  border: '1px solid rgba(255,255,255,0.2)',
                  backgroundColor: 'transparent',
                  color: '#f0f3f8',
                  cursor: 'pointer',
                }}
              >
                Open Crash Log
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const isMiniCanvasWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('mode') === 'canvas';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      {isMiniCanvasWindow ? <CanvasMiniApp /> : <App />}
    </AppErrorBoundary>
  </React.StrictMode>,
);
