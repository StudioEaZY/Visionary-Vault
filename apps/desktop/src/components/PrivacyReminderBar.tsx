import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Bell } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport, type PrivacyStatusDto } from '../transport';

const styles = stylex.create({
  bar: {
    position: 'fixed',
    left: '16px',
    bottom: '16px',
    zIndex: 35,
    maxWidth: '520px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    borderRadius: praxisVars.radiusPanel,
    backgroundColor: praxisVars.surfaceElevated,
    boxShadow: praxisVars.panelShadow,
    padding: '10px 12px',
  },
});

export const PrivacyReminderBar: React.FC = () => {
  const openSettingsAt = useVaultStore((state) => state.openSettingsAt);
  const addToast = useVaultStore((state) => state.addToast);
  const [status, setStatus] = useState<PrivacyStatusDto | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = vaultTransport.runtimeKind === 'tauri';

  const lastStatusJsonRef = React.useRef<string>('');

  const refresh = async () => {
    if (!desktop || document.visibilityState !== 'visible') return;
    try {
      const next = await vaultTransport.privacyStatus();
      const nextJson = JSON.stringify(next);
      if (nextJson !== lastStatusJsonRef.current) {
        lastStatusJsonRef.current = nextJson;
        setStatus(next);
      }
    } catch {
      // Reminder must never interrupt normal vault use.
    }
  };

  useEffect(() => {
    if (!desktop) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 60_000);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [desktop]);

  if (!desktop || !status?.reminder_due || status.mode !== 'remind') return null;

  const snooze = async (openPrivacy: boolean) => {
    setBusy(true);
    try {
      const next = await vaultTransport.privacyDismissReminder();
      setStatus(next);
      if (openPrivacy) openSettingsAt('privacy');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div {...stylex.props(styles.bar)} role="status" aria-live="polite">
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <Bell size={16} style={{ marginTop: 2, flexShrink: 0 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <PraxisText size="xs" weight="semibold">
            Monthly privacy reminder
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            {status.queue_count > 0
              ? `${status.queue_count} anonymous summar${status.queue_count === 1 ? 'y is' : 'ies are'} waiting locally. Review the exact payload before sending.`
              : 'Anonymous local counters are ready to review. Nothing is ever sent unless you click Send.'}
          </PraxisText>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <PraxisButton
              label="Review privacy"
              variant="secondary"
              isDisabled={busy}
              onClick={() => void snooze(true)}
            />
            <PraxisButton
              label="Not now"
              variant="ghost"
              isDisabled={busy}
              onClick={() => void snooze(false)}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
