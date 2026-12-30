import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Bell,
  Copy,
  Eye,
  LockKeyhole,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSegmented,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type PrivacyCategoriesDto,
  type PrivacyModeDto,
  type PrivacyQueueDto,
  type PrivacyStatusDto,
} from '../transport';

const EMPTY_CATEGORIES: PrivacyCategoriesDto = {
  app_info: false,
  feature_usage: false,
  reliability: false,
};

const CATEGORY_INFO: Array<{
  key: keyof PrivacyCategoriesDto;
  label: string;
  included: string;
  excluded: string;
}> = [
  {
    key: 'app_info',
    label: 'App info',
    included: 'Version, build channel, operating system family, CPU architecture.',
    excluded: 'No OS version, locale, timezone, hostname, username, install ID, or device ID.',
  },
  {
    key: 'feature_usage',
    label: 'Feature usage',
    included: 'Fixed totals for launches, searches, AI batches, snapshot exports, clipboard ingests, and Eagle ports.',
    excluded: 'No timestamps, queries, filenames, paths, selections, tags, notes, AI content, or provider data.',
  },
  {
    key: 'reliability',
    label: 'Reliability',
    included: 'Totals for crashes and operations slower than 250 ms.',
    excluded: 'No crash messages, stacks, logs, operation names, vault names, or file details.',
  },
];

const styles = stylex.create({
  card: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '9px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  category: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '9px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  queueRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    padding: '7px 9px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  payload: {
    margin: 0,
    padding: '10px',
    maxHeight: '260px',
    overflow: 'auto',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceCanvas,
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontMono,
    fontSize: '10px',
    lineHeight: 1.45,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    userSelect: 'text',
  },
});

function counterActivity(status: PrivacyStatusDto | null): string {
  if (!status) return 'No counters yet';
  const c = status.uncaptured;
  const parts = [
    c.launches > 0 ? `${c.launches} launch(es)` : null,
    c.searches > 0 ? `${c.searches} search(es)` : null,
    c.ai_describes + c.ai_organizes > 0
      ? `${c.ai_describes + c.ai_organizes} AI batch(es)`
      : null,
    c.snapshot_exports > 0 ? `${c.snapshot_exports} snapshot export(s)` : null,
    c.clipboard_ingests > 0 ? `${c.clipboard_ingests} clipboard ingest(s)` : null,
    c.eagle_ports > 0 ? `${c.eagle_ports} Eagle port(s)` : null,
    c.crash_reports > 0 ? `${c.crash_reports} crash report(s)` : null,
    c.slow_operations > 0 ? `${c.slow_operations} slow operation(s)` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'No uncaptured activity';
}

export const PrivacySettingsPanel: React.FC = () => {
  const addToast = useVaultStore((state) => state.addToast);
  const [status, setStatus] = useState<PrivacyStatusDto | null>(null);
  const [queue, setQueue] = useState<PrivacyQueueDto | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = vaultTransport.runtimeKind === 'tauri';

  const refresh = async () => {
    if (!desktop) return;
    try {
      const [nextStatus, nextQueue] = await Promise.all([
        vaultTransport.privacyStatus(),
        vaultTransport.privacyQueue(),
      ]);
      setStatus(nextStatus);
      setQueue(nextQueue);
      setSelected((previous) => {
        const valid = new Set(nextQueue.items.map((item) => item.id));
        return new Set([...previous].filter((id) => valid.has(id)));
      });
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const applySettings = async (mode: PrivacyModeDto, categories: PrivacyCategoriesDto) => {
    setBusy(true);
    try {
      const next = await vaultTransport.privacySet(mode, categories);
      setStatus(next);
      setPreview(null);
      setSelected(new Set());
      await refresh();
      addToast('Privacy settings saved; pending summaries and counters were cleared', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleCategory = async (key: keyof PrivacyCategoriesDto) => {
    if (!status) return;
    await applySettings(status.mode, { ...status.categories, [key]: !status.categories[key] });
  };

  const capture = async () => {
    setBusy(true);
    try {
      const result = await vaultTransport.privacyCapture();
      setPreview(result.payload_json);
      setSelected(new Set([result.id]));
      await refresh();
      addToast(`Captured local privacy summary (${formatBytes(result.bytes)})`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const send = async (ids?: string[]) => {
    setBusy(true);
    try {
      const result = await vaultTransport.privacySend(ids ?? null);
      await refresh();
      addToast(
        `Sent ${result.sent}, failed ${result.failed}, ${result.remaining} remain locally${
          result.errors.length > 0 ? ` · ${result.errors[0]}` : ''
        }`,
        result.failed > 0 ? 'error' : 'success',
      );
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const clearQueue = async () => {
    setBusy(true);
    try {
      const removed = await vaultTransport.privacyClearQueue();
      setPreview(null);
      setSelected(new Set());
      await refresh();
      addToast(`Cleared ${removed.removed} local privacy summar${removed.removed === 1 ? 'y' : 'ies'}`, 'info');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyPreview = async () => {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview);
      addToast('Copied exact payload JSON', 'success');
    } catch {
      addToast('Clipboard is unavailable; select and copy the preview manually', 'info');
    }
  };

  if (!desktop) {
    return (
      <PraxisSurface variant="inset" padding="sm" noise={false}>
        <div {...stylex.props(styles.card)}>
          <PraxisText size="sm" weight="semibold">
            Privacy and anonymous summaries
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            Privacy controls and the local summary queue are available only in the desktop app. No personal or content data is collected in web mode.
          </PraxisText>
        </div>
      </PraxisSurface>
    );
  }

  const categories = status?.categories ?? EMPTY_CATEGORIES;
  const mode = status?.mode ?? 'off';
  const anyCategory = categories.app_info || categories.feature_usage || categories.reliability;
  const collector = status?.collector_available ?? false;
  const canCapture = !busy && mode !== 'off' && mode !== 'automatic' && anyCategory;
  const canSend = !busy && collector && mode !== 'off' && anyCategory;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <PraxisSurface variant="inset" padding="sm" noise={false}>
        <div {...stylex.props(styles.card)}>
          <div {...stylex.props(sharedStyles.rowBetween)}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={16} />
              <PraxisText size="sm" weight="semibold">
                Privacy and anonymous summaries
              </PraxisText>
            </div>
            <PraxisBadge
              label={collector ? 'Collector configured' : 'No collector configured'}
              variant={collector ? 'success' : 'neutral'}
            />
          </div>
          <PraxisText size="xs" color="secondary">
            Off by default. Nothing is captured or sent until you opt in. Summaries contain only fixed counters and build metadata; they never include vault names, paths, filenames, tags, notes, queries, AI prompts, keys, crash text, timestamps, or device identifiers.
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            Changing the mode or any category clears queued summaries and in-memory counters, so data captured under a broader choice cannot later be sent under a narrower one.
          </PraxisText>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            <PraxisText size="xs" color="secondary">
              Sharing mode
            </PraxisText>
            <PraxisSegmented<PrivacyModeDto>
              ariaLabel="Privacy sharing mode"
              value={mode}
              onChange={(value) => void applySettings(value, categories)}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'manual', label: 'Manual' },
                { value: 'remind', label: 'Remind' },
                { value: 'automatic', label: 'Automatic' },
              ]}
            />
          </div>
          <PraxisText size="xs" color="secondary">
            {mode === 'off' && 'Off: no counters, no queue, no reminders, and no network paths.'}
            {mode === 'manual' && 'Manual: counters stay in memory until you explicitly capture a summary; sending is always explicit.'}
            {mode === 'remind' && 'Remind: capture and sending stay explicit; a non-modal weekly reminder appears when there is queued or uncaptured activity.'}
            {mode === 'automatic' && (collector
              ? 'Automatic: the release-configured collector may capture at most once per day and deliver queued summaries without further prompts.'
              : 'Automatic is unavailable in this build because no release collector is configured. Nothing is captured or sent automatically; use Manual or Remind to capture locally.')}
          </PraxisText>
        </div>
      </PraxisSurface>

      <div {...stylex.props(styles.card)}>
        <PraxisText size="sm" weight="semibold">
          Categories
        </PraxisText>
        {CATEGORY_INFO.map((info) => (
          <div key={info.key} {...stylex.props(styles.category)}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <PraxisText size="xs" weight="semibold">
                {info.label}
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Included: {info.included}
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Excluded: {info.excluded}
              </PraxisText>
            </div>
            <PraxisSwitch
              label={`Share ${info.label}`}
              checked={categories[info.key]}
              onChange={() => void toggleCategory(info.key)}
            />
          </div>
        ))}
        <PraxisText size="xs" color="secondary">
          Disabled categories are omitted from the payload entirely. No enabled category means capture and sending are rejected.
        </PraxisText>
      </div>

      <div {...stylex.props(styles.card)}>
        <div {...stylex.props(sharedStyles.rowBetween)}>
          <PraxisText size="sm" weight="semibold">
            Local queue and exact preview
          </PraxisText>
          <div {...stylex.props(sharedStyles.rowWrap)}>
            {mode === 'remind' && (
              <PraxisBadge
                label={status?.reminder_due ? 'Weekly reminder due' : 'Reminder snoozed'}
                variant={status?.reminder_due ? 'warning' : 'neutral'}
              />
            )}
            <PraxisButton
              label="Refresh"
              variant="ghost"
              icon={<RefreshCw size={13} />}
              isDisabled={busy}
              onClick={() => void refresh()}
            />
          </div>
        </div>
        <PraxisText size="xs" color="secondary">
          Uncaptured activity: {counterActivity(status)}
        </PraxisText>
        <PraxisText size="xs" color="secondary">
          {collector
            ? 'A release-configured HTTPS collector is available for explicit sending.'
            : 'This build has no release-configured collector. Capture and preview work locally, but Send is disabled and no automatic collector runs.'}
        </PraxisText>
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisButton
            label={busy ? 'Working...' : 'Capture summary'}
            variant="secondary"
            icon={<Eye size={13} />}
            isDisabled={!canCapture}
            onClick={() => void capture()}
          />
          <PraxisButton
            label="Send selected"
            variant="secondary"
            icon={<Send size={13} />}
            isDisabled={!canSend || selected.size === 0}
            onClick={() => void send([...selected])}
          />
          <PraxisButton
            label="Send all"
            variant="secondary"
            icon={<Send size={13} />}
            isDisabled={!canSend || (queue?.count ?? 0) === 0}
            onClick={() => void send()}
          />
          <PraxisButton
            label="Clear queue"
            variant="ghost"
            icon={<Trash2 size={13} />}
            isDisabled={busy || (queue?.count ?? 0) === 0}
            onClick={() => void clearQueue()}
          />
        </div>
        {status && status.invalid_queue_count > 0 && (
          <PraxisText size="xs" color="secondary">
            {status.invalid_queue_count} queued file(s) failed validation and will never be previewed or sent.
          </PraxisText>
        )}
        {(queue?.items.length ?? 0) > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {queue?.items.map((item) => (
              <div key={item.id} {...stylex.props(styles.queueRow)}>
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  aria-label={`Select summary ${item.id}`}
                  onChange={() =>
                    setSelected((previous) => {
                      const next = new Set(previous);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      return next;
                    })
                  }
                />
                <PraxisText type="code" size="xs">
                  {item.id.slice(0, 12)}
                </PraxisText>
                <PraxisText size="xs" color="secondary">
                  {new Date(item.created_at).toLocaleString()} · {formatBytes(item.bytes)}
                </PraxisText>
                <PraxisButton
                  label="Preview"
                  variant="ghost"
                  icon={<Eye size={12} />}
                  onClick={() => setPreview(item.payload_json)}
                />
              </div>
            ))}
          </div>
        ) : (
          <PraxisText size="xs" color="secondary">
            No queued summaries.
          </PraxisText>
        )}
        {preview && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <LockKeyhole size={13} />
                <PraxisText size="xs" weight="semibold">
                  Exact payload bytes queued locally
                </PraxisText>
              </div>
              <PraxisButton
                label="Copy JSON"
                variant="ghost"
                icon={<Copy size={12} />}
                onClick={() => void copyPreview()}
              />
            </div>
            <pre {...stylex.props(styles.payload)}>{preview}</pre>
          </div>
        )}
        <div {...stylex.props(sharedStyles.rowWrap)}>
          <PraxisButton
            label="View privacy.rs on GitHub"
            variant="ghost"
            onClick={() =>
              window.open(
                'https://github.com/StudioEaZY/Visionary-Vault/blob/main/crates/vvault-core/src/privacy.rs',
                '_blank',
                'noopener,noreferrer',
              )
            }
          />
          <PraxisButton
            label="Copy AI verification prompt"
            variant="ghost"
            icon={<Copy size={12} />}
            onClick={() => {
              const snippet = preview ?? '(Click "Capture summary" above to preview the exact JSON payload.)';
              const prompt = `Audit Visionary Vault's anonymous summary privacy implementation in crates/vvault-core/src/privacy.rs (https://github.com/StudioEaZY/Visionary-Vault/blob/main/crates/vvault-core/src/privacy.rs). Confirm whether any network request happens without explicit user consent and verify this exact JSON payload contains zero personal paths, filenames, queries, or identifiers:\n\n${snippet}`;
              void navigator.clipboard.writeText(prompt).then(
                () => addToast('Copied AI verification prompt', 'success'),
                () => addToast('Clipboard unavailable', 'info'),
              );
            }}
          />
        </div>
        <PraxisText size="xs" color="secondary">
          <Bell size={12} style={{ verticalAlign: -2 }} /> Monthly reminder messages are non-modal and snooze for 30 days. Selecting Off clears queued items immediately. Zero network requests happen unless you manually click Send.
        </PraxisText>
      </div>
    </div>
  );
};
