// [PRE-RC1 DEV TUNING LAB - REMOVE/COLLAPSE BEFORE RC1]
// Exposes low-level vvault-brain scoring, quantization, OCR, and routing dials
// so real-world tuning can be measured on live vaults before freezing RC1 defaults.
import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Copy, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSlider,
  PraxisSwitch,
  PraxisText,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport } from '../transport';
import { useVaultStore } from '../store/vaultStore';

export interface BrainTuningConfigDto {
  auto_router_enabled: boolean;
  w_exact: number;
  w_fuzzy: number;
  w_semantic: number;
  w_ocr: number;
  w_pdq: number;
  w_tile_dhash: number;
  w_color: number;
  w_graph_boost: number;
  rrf_k: number;
  max_edit_distance: number;
  trigram_min_len: number;
  pdq_max_hamming: number;
  tile_dhash_max_hamming: number;
  oversample_k: number;
  min_semantic_cosine: number;
  idle_delay_secs: number;
  min_free_ram_mb: number;
  worker_idle_exit_secs: number;
  ort_intra_threads: number;
  ocr_enabled: boolean;
  ocr_max_edge_px: number;
}

const DEFAULT_TUNING: BrainTuningConfigDto = {
  auto_router_enabled: true,
  w_exact: 1.4,
  w_fuzzy: 0.9,
  w_semantic: 1.15,
  w_ocr: 0.95,
  w_pdq: 1.8,
  w_tile_dhash: 1.1,
  w_color: 0.65,
  w_graph_boost: 0.25,
  rrf_k: 60,
  max_edit_distance: 2,
  trigram_min_len: 3,
  pdq_max_hamming: 48,
  tile_dhash_max_hamming: 12,
  oversample_k: 200,
  min_semantic_cosine: 0.18,
  idle_delay_secs: 10,
  min_free_ram_mb: 1200,
  worker_idle_exit_secs: 30,
  ort_intra_threads: 2,
  ocr_enabled: true,
  ocr_max_edge_px: 1800,
};

const styles = stylex.create({
  card: {
    borderWidth: '1px',
    borderStyle: 'dashed',
    borderColor: praxisVars.borderStrong,
    borderRadius: '9px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  switchesRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    flexWrap: 'wrap',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '12px',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
});

export const BrainTuningLab: React.FC<{ active: boolean }> = ({ active }) => {
  const vaultOpen = useVaultStore((s) => Boolean(s.stats?.vault_open));
  const addToast = useVaultStore((s) => s.addToast);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);

  const [cfg, setCfg] = useState<BrainTuningConfigDto>(DEFAULT_TUNING);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active || !vaultOpen) return;
    let cancelled = false;
    void vaultTransport
      .query<{ value_json?: string | null } | string | null>('settings.get', {
        key: 'brain_tuning_dev',
      })
      .then((res) => {
        if (cancelled || !res) return;
        const raw = typeof res === 'string' ? res : res.value_json;
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<BrainTuningConfigDto>;
        setCfg((prev) => ({ ...prev, ...parsed }));
      })
      .catch(() => {
        // Default tuning stays active when key is not saved yet
      });
    return () => {
      cancelled = true;
    };
  }, [active, vaultOpen]);

  const saveConfig = async (next: BrainTuningConfigDto) => {
    if (!vaultOpen) {
      addToast('Open a vault to save tuning values', 'info');
      return;
    }
    setBusy(true);
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'brain_tuning_dev',
        value_json: JSON.stringify(next),
      });
      setCfg(next);
      await fetchWindow(0, true);
      addToast('Saved Pre-RC1 search tuning', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyJson = () => {
    void navigator.clipboard
      .writeText(JSON.stringify(cfg, null, 2))
      .then(() => addToast('Copied tuning JSON to clipboard', 'info'))
      .catch(() => addToast('Failed to copy tuning JSON', 'error'));
  };

  const patch = <K extends keyof BrainTuningConfigDto>(key: K, val: BrainTuningConfigDto[K]) => {
    setCfg((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <div {...stylex.props(styles.card)}>
      <div {...stylex.props(styles.header)}>
        <div {...stylex.props(styles.titleRow)}>
          <SlidersHorizontal size={14} />
          <PraxisText size="xs" weight="semibold">
            Search Tuning Lab (Pre-RC1 Dev Only)
          </PraxisText>
          <PraxisBadge label="REMOVE BEFORE RC1" variant="warning" />
        </div>
        <div {...stylex.props(styles.switchesRow)}>
          <PraxisSwitch
            label="Auto Query Router"
            checked={cfg.auto_router_enabled}
            onChange={(v) => patch('auto_router_enabled', v)}
          />
          <PraxisSwitch
            label="OCR Enabled"
            checked={cfg.ocr_enabled}
            onChange={(v) => patch('ocr_enabled', v)}
          />
        </div>
      </div>

      <PraxisText size="xs" color="secondary">
        Tune RRF weights, edit distance, PDQ/dHash cutoffs, RaBitQ cosine floor, worker idle exit,
        OCR max edge resolution, and idle scheduler headroom. Copy JSON when you find ideal defaults.
      </PraxisText>

      <div {...stylex.props(styles.grid)}>
        <PraxisSlider
          label="Exact Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_exact}
          onChange={(v) => patch('w_exact', v)}
        />
        <PraxisSlider
          label="Fuzzy Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_fuzzy}
          onChange={(v) => patch('w_fuzzy', v)}
        />
        <PraxisSlider
          label="Semantic Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_semantic}
          onChange={(v) => patch('w_semantic', v)}
        />
        <PraxisSlider
          label="OCR Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_ocr}
          onChange={(v) => patch('w_ocr', v)}
        />
        <PraxisSlider
          label="PDQ Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_pdq}
          onChange={(v) => patch('w_pdq', v)}
        />
        <PraxisSlider
          label="Tile dHash Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_tile_dhash}
          onChange={(v) => patch('w_tile_dhash', v)}
        />
        <PraxisSlider
          label="Color Weight"
          min={0}
          max={5}
          step={0.05}
          value={cfg.w_color}
          onChange={(v) => patch('w_color', v)}
        />
        <PraxisSlider
          label="Graph Boost"
          min={0}
          max={2}
          step={0.05}
          value={cfg.w_graph_boost}
          onChange={(v) => patch('w_graph_boost', v)}
        />
        <PraxisSlider
          label="RRF k"
          min={1}
          max={200}
          step={1}
          value={cfg.rrf_k}
          onChange={(v) => patch('rrf_k', Math.round(v))}
        />
        <PraxisSlider
          label="Max Edit Distance"
          min={1}
          max={3}
          step={1}
          value={cfg.max_edit_distance}
          onChange={(v) => patch('max_edit_distance', Math.round(v))}
        />
        <PraxisSlider
          label="Trigram Min Len"
          min={2}
          max={6}
          step={1}
          value={cfg.trigram_min_len}
          onChange={(v) => patch('trigram_min_len', Math.round(v))}
        />
        <PraxisSlider
          label="PDQ Max Hamming"
          min={4}
          max={128}
          step={1}
          value={cfg.pdq_max_hamming}
          onChange={(v) => patch('pdq_max_hamming', Math.round(v))}
        />
        <PraxisSlider
          label="Tile dHash Max Hamming"
          min={2}
          max={32}
          step={1}
          value={cfg.tile_dhash_max_hamming}
          onChange={(v) => patch('tile_dhash_max_hamming', Math.round(v))}
        />
        <PraxisSlider
          label="RaBitQ Oversample K"
          min={20}
          max={2000}
          step={20}
          value={cfg.oversample_k}
          onChange={(v) => patch('oversample_k', Math.round(v))}
        />
        <PraxisSlider
          label="Min Semantic Cosine"
          min={0}
          max={0.9}
          step={0.02}
          value={cfg.min_semantic_cosine}
          onChange={(v) => patch('min_semantic_cosine', v)}
        />
        <PraxisSlider
          label="OCR Max Edge"
          min={640}
          max={3200}
          step={80}
          unit="px"
          value={cfg.ocr_max_edge_px}
          onChange={(v) => patch('ocr_max_edge_px', Math.round(v))}
        />
        <PraxisSlider
          label="Idle Delay"
          min={2}
          max={60}
          step={1}
          unit="s"
          value={cfg.idle_delay_secs}
          onChange={(v) => patch('idle_delay_secs', Math.round(v))}
        />
        <PraxisSlider
          label="Min Free RAM"
          min={256}
          max={4096}
          step={128}
          unit="MB"
          value={cfg.min_free_ram_mb}
          onChange={(v) => patch('min_free_ram_mb', Math.round(v))}
        />
        <PraxisSlider
          label="Worker Idle Exit"
          min={5}
          max={120}
          step={5}
          unit="s"
          value={cfg.worker_idle_exit_secs}
          onChange={(v) => patch('worker_idle_exit_secs', Math.round(v))}
        />
        <PraxisSlider
          label="ORT Intra Threads"
          min={1}
          max={8}
          step={1}
          value={cfg.ort_intra_threads}
          onChange={(v) => patch('ort_intra_threads', Math.round(v))}
        />
      </div>

      <div {...stylex.props(styles.actions)}>
        <PraxisButton
          label="Copy Tuning JSON"
          variant="ghost"
          icon={<Copy size={13} />}
          onClick={copyJson}
        />
        <PraxisButton
          label="Reset Defaults"
          variant="ghost"
          icon={<RotateCcw size={13} />}
          isDisabled={busy}
          onClick={() => void saveConfig(DEFAULT_TUNING)}
        />
        <PraxisButton
          label={busy ? 'Saving...' : 'Save & Apply'}
          variant="primary"
          icon={<Save size={13} />}
          isDisabled={!vaultOpen || busy}
          onClick={() => void saveConfig(cfg)}
        />
      </div>
    </div>
  );
};
