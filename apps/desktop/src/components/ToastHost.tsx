import React, { useEffect, useRef } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSurface,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore, type ToastItem } from '../store/vaultStore';

const styles = stylex.create({
  stack: {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: 900,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    pointerEvents: 'none',
  },
  card: {
    pointerEvents: 'auto',
    cursor: 'pointer',
    outline: 'none',
    ':focus-visible': {
      boxShadow: `0 0 0 2px ${praxisVars.accentPrimary}`,
      borderRadius: '10px',
    },
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
});

const MAX_TOAST_DURATION_MS = 90_000;

const ToastCard: React.FC<{ toast: ToastItem }> = ({ toast }) => {
  const dismiss = useVaultStore((s) => s.dismissToast);
  const rawDuration =
    toast.durationMs ??
    (toast.persistent || toast.variant === 'error' ? MAX_TOAST_DURATION_MS : 3600);
  // Hard cap: even persistent or error toasts auto-clear after 1m 30s.
  const duration =
    rawDuration <= 0
      ? MAX_TOAST_DURATION_MS
      : Math.min(rawDuration, MAX_TOAST_DURATION_MS);
  const remainingRef = useRef(duration);
  const startedRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const stopTimer = () => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
    remainingRef.current = Math.max(
      0,
      remainingRef.current - (performance.now() - startedRef.current),
    );
  };

  const startTimer = () => {
    if (duration <= 0 || timerRef.current !== null || remainingRef.current <= 0) return;
    startedRef.current = performance.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dismiss(toast.id);
    }, remainingRef.current);
  };

  useEffect(() => {
    startTimer();
    return () => stopTimer();
    // Timer behavior is fixed for this toast instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      aria-live={toast.variant === 'error' ? 'assertive' : 'polite'}
      tabIndex={0}
      title="Dismiss notification"
      onClick={() => dismiss(toast.id)}
      onMouseEnter={stopTimer}
      onMouseLeave={startTimer}
      onFocus={stopTimer}
      onBlur={startTimer}
      {...stylex.props(styles.card)}
    >
      <PraxisSurface variant="elevated" padding="sm">
        <div {...stylex.props(styles.row)}>
          <PraxisBadge
            label={toast.variant.toUpperCase()}
            variant={
              toast.variant === 'error'
                ? 'error'
                : toast.variant === 'success'
                  ? 'success'
                  : 'info'
            }
          />
          <PraxisText size="sm">{toast.message}</PraxisText>
          {toast.actions?.map((action, index) => (
            <div
              key={`${toast.id}-action-${index}`}
              onClick={(event) => event.stopPropagation()}
            >
              <PraxisButton
                label={action.label}
                variant="ghost"
                onClick={() => {
                  action.onClick();
                  dismiss(toast.id);
                }}
              />
            </div>
          ))}
        </div>
      </PraxisSurface>
    </div>
  );
};

export const ToastHost: React.FC = () => {
  const toasts = useVaultStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div {...stylex.props(styles.stack)}>
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </div>
  );
};
