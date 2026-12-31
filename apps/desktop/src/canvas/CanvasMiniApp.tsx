import React, { useEffect, useState } from 'react';
import { PraxisProvider } from '@praxis/core';
import { ToastHost } from '../components/ToastHost';
import { useVaultStore } from '../store/vaultStore';
import { CanvasWorkspace } from './CanvasWorkspace';

export const CanvasMiniApp: React.FC = () => {
  const bootstrap = useVaultStore((s) => s.bootstrap);
  const [ready, setReady] = useState(false);

  const params = new URLSearchParams(window.location.search);
  const initialBoardId = params.get('boardId');
  const rawIds = params.get('entryIds');
  const initialEntryIds = rawIds
    ? rawIds
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isFinite(n) && n > 0)
    : undefined;

  useEffect(() => {
    void bootstrap().finally(() => setReady(true));
  }, [bootstrap]);

  return (
    <PraxisProvider platform="desktop" colorMode="dark">
      {ready ? (
        <CanvasWorkspace
          mode="mini"
          initialBoardId={initialBoardId}
          initialEntryIds={initialEntryIds}
        />
      ) : (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#0f1218',
            color: '#94a3b8',
            fontSize: 12,
          }}
        >
          Loading Canvas...
        </div>
      )}
      <ToastHost />
    </PraxisProvider>
  );
};
