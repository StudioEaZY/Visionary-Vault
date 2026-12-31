// PRE-RC1 DEV ONLY: remove before RC1
import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Play, RefreshCw } from 'lucide-react';
import { PraxisBadge, PraxisButton, PraxisSurface, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';

export interface BrainIdleTelemetryDto {
  state: string;
  vault_dir: string | null;
  stage: string | null;
  tool: string | null;
  current_entry_id: number | null;
  current_label: string | null;
  processed_session: number;
  failed_session: number;
  avail_ram_mb: number;
  ram_gate_mb: number;
  idle_for_secs: number;
  idle_gate_secs: number;
  heavy_dirty: boolean;
  enrichment_dirty: boolean;
  last_heartbeat_unix: number;
  last_item_ms: number;
  last_error: string | null;
}

export interface BrainVisionTelemetryDto {
  state: string;
  vault_dir: string | null;
  generation: number;
  child_pid: number | null;
  tool: string | null;
  current_entry_id: number | null;
  current_label: string | null;
  processed_session: number;
  failed_session: number;
  retry_attempt: number;
  last_heartbeat_unix: number;
  last_error: string | null;
  last_stderr: string | null;
}

export interface BrainEventEntryDto {
  ts_ms: number;
  worker: string;
  level: string;
  event: string;
  detail: string;
}

export interface BrainTelemetryDto {
  idle: BrainIdleTelemetryDto;
  vision: BrainVisionTelemetryDto;
  events: BrainEventEntryDto[];
  summary: {
    active: boolean;
    state: string;
    active_stage: string | null;
    active_tool: string | null;
    wait_reason: string | null;
    last_error: string | null;
  };
}

interface BrainStageSummary {
  stage: string;
  label: string;
  total: number;
  ready: number;
  pending: number;
  failed: number;
  skipped: number;
}

interface Props {
  telemetry?: BrainTelemetryDto | null;
  vaultName?: string | null;
  stages?: BrainStageSummary[];
  onWake: () => void;
  onRefresh: () => void;
  onCopied?: (msg: string) => void;
}

function badgeVariant(state: string): 'info' | 'success' | 'warning' | 'error' | 'neutral' {
  if (state === 'running' || state === 'embedding' || state === 'loading_onnx' || state === 'spawning') {
    return 'info';
  }
  if (state === 'parked' || state === 'idle') return 'success';
  if (state === 'error') return 'error';
  if (
    state === 'waiting_idle' ||
    state === 'waiting_ram' ||
    state === 'waiting_scan' ||
    state === 'paused_by_vault' ||
    state === 'backoff' ||
    state === 'recovering' ||
    state === 'models_missing'
  ) {
    return 'warning';
  }
  return 'neutral';
}

function fmtTime(tsMs: number): string {
  try {
    const d = new Date(tsMs);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return '--:--:--';
  }
}

function shortVault(path: string | null): string {
  if (!path) return 'none';
  const clean = path.replace(/\\/g, '/');
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export const BrainLiveDiagnostics: React.FC<Props> = ({
  telemetry,
  vaultName,
  stages,
  onWake,
  onRefresh,
  onCopied,
}) => {
  const [expanded, setExpanded] = useState(true);

  const handleCopyReport = () => {
    const report = {
      captured_at: new Date().toISOString(),
      vault_name: vaultName ?? null,
      stages: stages ?? [],
      telemetry: telemetry ?? null,
    };
    const text = JSON.stringify(report, null, 2);
    void navigator.clipboard
      .writeText(text)
      .then(() => onCopied?.('Copied Brain Debug Report to clipboard'))
      .catch(() => onCopied?.('Failed to copy debug report'));
  };

  const idle = telemetry?.idle;
  const vision = telemetry?.vision;
  const events = telemetry?.events ?? [];

  return (
    <PraxisSurface variant="inset" padding="sm" noise={false}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              color: praxisVars.textPrimary,
              fontFamily: praxisVars.fontUi,
            }}
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <PraxisText size="xs" weight="semibold">
              Live Brain Telemetry
            </PraxisText>
            <PraxisBadge label="Pre-RC1 Dev Only" variant="warning" />
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <PraxisButton label="Wake Workers" variant="secondary" icon={<Play size={11} />} onClick={onWake} />
            <PraxisButton label="Sync" variant="ghost" icon={<RefreshCw size={11} />} onClick={onRefresh} />
            <PraxisButton
              label="Copy Debug Report"
              variant="secondary"
              icon={<Copy size={11} />}
              onClick={handleCopyReport}
            />
          </div>
        </div>

        {expanded && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8 }}>
              {/* Idle Scheduler Card */}
              <div
                style={{
                  borderRadius: 8,
                  border: `1px solid ${praxisVars.borderSubtle}`,
                  backgroundColor: praxisVars.surfacePanel,
                  padding: '9px 11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">
                    Idle Scheduler
                  </PraxisText>
                  <PraxisBadge label={idle?.state ?? 'unknown'} variant={badgeVariant(idle?.state ?? '')} />
                </div>
                <PraxisText type="code" size="xs" color="secondary" tabularNums>
                  vault={shortVault(idle?.vault_dir ?? null)} · stage={idle?.stage ?? 'none'} · tool={idle?.tool ?? 'none'}
                </PraxisText>
                <PraxisText type="code" size="xs" color="secondary" tabularNums>
                  done={idle?.processed_session ?? 0} · fail={idle?.failed_session ?? 0} · last={idle?.last_item_ms ?? 0}ms
                </PraxisText>
                <PraxisText type="code" size="xs" color="secondary" tabularNums>
                  ram={idle?.avail_ram_mb ?? 0}/{idle?.ram_gate_mb ?? 0}MB · idle={idle?.idle_for_secs ?? 0}/{idle?.idle_gate_secs ?? 0}s · dirty={idle?.heavy_dirty ? 'H' : '-'}{idle?.enrichment_dirty ? 'E' : '-'}
                </PraxisText>
                {idle?.current_label && (
                  <PraxisText size="xs" color="secondary" maxLines={1}>
                    Active: {idle.current_entry_id ? `#${idle.current_entry_id} ` : ''}{idle.current_label}
                  </PraxisText>
                )}
                {idle?.last_error && (
                  <div
                    style={{
                      fontSize: 11,
                      color: '#ef4444',
                      backgroundColor: 'rgba(239,68,68,0.08)',
                      border: '1px solid rgba(239,68,68,0.3)',
                      borderRadius: 6,
                      padding: '4px 6px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {idle.last_error}
                  </div>
                )}
              </div>

              {/* Vision Indexer Card */}
              <div
                style={{
                  borderRadius: 8,
                  border: `1px solid ${praxisVars.borderSubtle}`,
                  backgroundColor: praxisVars.surfacePanel,
                  padding: '9px 11px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">
                    Vision Indexer
                  </PraxisText>
                  <PraxisBadge label={vision?.state ?? 'unknown'} variant={badgeVariant(vision?.state ?? '')} />
                </div>
                <PraxisText type="code" size="xs" color="secondary" tabularNums>
                  vault={shortVault(vision?.vault_dir ?? null)} · gen={vision?.generation ?? 0} · pid={vision?.child_pid ?? 'none'}
                </PraxisText>
                <PraxisText type="code" size="xs" color="secondary" tabularNums>
                  done={vision?.processed_session ?? 0} · fail={vision?.failed_session ?? 0} · retries={vision?.retry_attempt ?? 0}
                </PraxisText>
                <PraxisText type="code" size="xs" color="secondary" maxLines={1}>
                  tool={vision?.tool ?? 'none'}
                </PraxisText>
                {vision?.current_label && (
                  <PraxisText size="xs" color="secondary" maxLines={1}>
                    Active: {vision.current_entry_id ? `#${vision.current_entry_id} ` : ''}{vision.current_label}
                  </PraxisText>
                )}
                {vision?.last_error && (
                  <div
                    style={{
                      fontSize: 11,
                      color: '#ef4444',
                      backgroundColor: 'rgba(239,68,68,0.08)',
                      border: '1px solid rgba(239,68,68,0.3)',
                      borderRadius: 6,
                      padding: '4px 6px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {vision.last_error}
                  </div>
                )}
                {vision?.last_stderr && (
                  <pre
                    style={{
                      margin: 0,
                      fontSize: 10.5,
                      lineHeight: 1.35,
                      color: praxisVars.textSecondary,
                      backgroundColor: praxisVars.surfaceInset,
                      border: `1px solid ${praxisVars.borderSubtle}`,
                      borderRadius: 6,
                      padding: '5px 7px',
                      maxHeight: 80,
                      overflowY: 'auto',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {vision.last_stderr}
                  </pre>
                )}
              </div>
            </div>

            {/* Rolling Event Feed */}
            <div
              style={{
                borderRadius: 8,
                border: `1px solid ${praxisVars.borderSubtle}`,
                backgroundColor: praxisVars.surfacePanel,
                padding: '7px 9px',
                maxHeight: 160,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              {events.length === 0 ? (
                <PraxisText type="code" size="xs" color="secondary">
                  No brain events recorded in this session yet.
                </PraxisText>
              ) : (
                [...events].reverse().map((ev, idx) => {
                  const color =
                    ev.level === 'error'
                      ? '#ef4444'
                      : ev.level === 'warn'
                        ? '#d97706'
                        : praxisVars.textSecondary;
                  return (
                    <div
                      key={`${ev.ts_ms}-${idx}`}
                      style={{
                        fontFamily: praxisVars.fontMono,
                        fontSize: 10.5,
                        lineHeight: 1.4,
                        color,
                        wordBreak: 'break-word',
                      }}
                    >
                      [{fmtTime(ev.ts_ms)}] [{ev.worker}] {ev.event}: {ev.detail}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </PraxisSurface>
  );
};
