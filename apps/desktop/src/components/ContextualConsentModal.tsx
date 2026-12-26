import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Check, Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import { PraxisBadge, PraxisButton, PraxisSwitch, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from './StudioDialog';

const CONSENT_STORAGE_KEY = 'vvault.contextualConsent.v1';
const MAX_TOUCHPOINTS = 5;
const LOCK_SECONDS = 4;

interface ConsentState {
  neverAsk: boolean;
  shownCount: number;
  touchpoints: Record<string, 'accepted' | 'declined'>;
}

function loadConsentState(): ConsentState {
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return { neverAsk: false, shownCount: 0, touchpoints: {} };
    const parsed = JSON.parse(raw) as Partial<ConsentState>;
    return {
      neverAsk: parsed.neverAsk === true,
      shownCount: Number.isFinite(parsed.shownCount) ? Number(parsed.shownCount) : 0,
      touchpoints:
        parsed.touchpoints && typeof parsed.touchpoints === 'object' ? parsed.touchpoints : {},
    };
  } catch {
    return { neverAsk: false, shownCount: 0, touchpoints: {} };
  }
}

function saveConsentState(next: ConsentState): void {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

export function canShowContextualConsent(touchpointId: string): boolean {
  const st = loadConsentState();
  if (st.neverAsk) return false;
  if (st.touchpoints[touchpointId]) return false;
  if (st.shownCount >= MAX_TOUCHPOINTS) return false;
  return true;
}

export function recordContextualConsentDecision(
  touchpointId: string,
  decision: 'accepted' | 'declined',
  neverAskAgain: boolean,
): void {
  const st = loadConsentState();
  const next: ConsentState = {
    neverAsk: neverAskAgain || st.neverAsk,
    shownCount: st.shownCount + 1,
    touchpoints: {
      ...st.touchpoints,
      [touchpointId]: decision,
    },
  };
  saveConsentState(next);
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    fontFamily: praxisVars.fontUi,
  },
  codeBox: {
    borderRadius: '10px',
    backgroundColor: '#0c0f15',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    padding: '12px',
    fontFamily: praxisVars.fontMono,
    fontSize: '12px',
    lineHeight: 1.55,
    color: '#cbd5e1',
    overflowX: 'auto',
    whiteSpace: 'pre',
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  sourceLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    color: praxisVars.accentPrimary,
    fontSize: '12px',
    textDecoration: 'none',
    ':hover': {
      textDecoration: 'underline',
    },
  },
});

export interface ContextualConsentModalProps {
  isOpen: boolean;
  touchpointId: string;
  title: string;
  explanation: string;
  payload: Record<string, string | number | boolean>;
  sourceUrl?: string;
  onDecision: (accepted: boolean) => void;
}

export const ContextualConsentModal: React.FC<ContextualConsentModalProps> = ({
  isOpen,
  touchpointId,
  title,
  explanation,
  payload,
  sourceUrl = 'https://github.com/StudioEaZY/Visionary-Vault/blob/main/Tauri/apps/desktop/src/components/ContextualConsentModal.tsx',
  onDecision,
}) => {
  const [countdown, setCountdown] = useState(LOCK_SECONDS);
  const [neverAsk, setNeverAsk] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [revealedLines, setRevealedLines] = useState(1);

  const jsonLines = JSON.stringify(payload, null, 2).split('\n');

  useEffect(() => {
    if (!isOpen) return;
    setCountdown(LOCK_SECONDS);
    setNeverAsk(false);
    setCopiedPrompt(false);
    setRevealedLines(1);
    const lockTimer = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          window.clearInterval(lockTimer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    const lineTimer = window.setInterval(() => {
      setRevealedLines((prev) => {
        if (prev >= jsonLines.length) {
          window.clearInterval(lineTimer);
          return prev;
        }
        return prev + 1;
      });
    }, 240);
    return () => {
      window.clearInterval(lockTimer);
      window.clearInterval(lineTimer);
    };
  }, [isOpen, jsonLines.length]);

  const finish = (accepted: boolean) => {
    recordContextualConsentDecision(touchpointId, accepted ? 'accepted' : 'declined', neverAsk);
    onDecision(accepted);
  };

  const handleCopyAuditPrompt = async () => {
    const prompt = [
      'Please audit this Visionary Vault contextual telemetry payload for privacy risks.',
      'Confirm whether it contains any personal data, local paths, filenames, or identifiers:',
      '',
      '```json',
      JSON.stringify(payload, null, 2),
      '```',
      '',
      `Source component: ${sourceUrl}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  if (!isOpen) return null;

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
      title={title}
      subtitle="Optional, local-first, zero tracking by default. No rewards or pressure."
      width="min(540px, 94vw)"
      footer={
        <div
          style={{
            display: 'flex',
            width: '100%',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <PraxisSwitch
            label="Never ask again"
            checked={neverAsk}
            onChange={setNeverAsk}
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <PraxisButton label="No thanks" variant="secondary" onClick={() => finish(false)} />
            <div
              onKeyDown={(e) => {
                // Deliberately block Enter so users cannot accidentally accept by reflex.
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                }
              }}
            >
              <PraxisButton
                label={countdown > 0 ? `Accept (${countdown}s)` : 'Share Anonymized Pattern'}
                variant="primary"
                isDisabled={countdown > 0}
                onClick={() => {
                  if (countdown === 0) finish(true);
                }}
              />
            </div>
          </div>
        </div>
      }
    >
      <div
        {...stylex.props(styles.root)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldCheck size={16} color={praxisVars.accentPrimary} />
          <PraxisBadge label={`Touchpoint ${touchpointId}`} variant="neutral" />
          <PraxisBadge label="Stored locally until approved" variant="info" />
        </div>

        <PraxisText size="sm" color="secondary">
          {explanation}
        </PraxisText>

        <div>
          <PraxisText size="xs" weight="semibold" color="muted">
            EXACT PAYLOAD PREVIEW (NO PATHS, NO FILENAMES, NO USER ID)
          </PraxisText>
          <div {...stylex.props(styles.codeBox)}>
            {jsonLines.slice(0, revealedLines).join('\n')}
          </div>
        </div>

        <div {...stylex.props(styles.metaRow)}>
          <a href={sourceUrl} target="_blank" rel="noreferrer" {...stylex.props(styles.sourceLink)}>
            <ExternalLink size={12} />
            Inspect source code
          </a>
          <PraxisButton
            label={copiedPrompt ? 'Copied Audit Prompt' : 'Copy AI Audit Prompt'}
            variant="ghost"
            icon={copiedPrompt ? <Check size={12} /> : <Copy size={12} />}
            onClick={() => void handleCopyAuditPrompt()}
          />
        </div>
      </div>
    </StudioDialog>
  );
};
