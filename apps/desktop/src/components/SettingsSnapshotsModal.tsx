import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Download,
  FileWarning,
  GitCompare,
  KeyRound,
  LayoutGrid,
  Palette,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import type { DomVisualizerId } from '@awe/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  deleteSavedLayout,
  listSavedLayouts,
  loadSavedLayout,
  resetWorkspaceLayout,
  saveCurrentLayout,
  type SavedWorkspaceLayout,
} from '../awe/controllerBridge';
import { type TreeLineStyle, useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import { vaultTransport, type SnapshotDiffDto } from '../transport';
import { StudioDialog } from './StudioDialog';

type PraxisPlatform = 'desktop' | 'web' | 'mobile';
type ColorMode = 'dark' | 'light';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  sectionCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  inputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  savedRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '6px 9px',
    borderRadius: '7px',
    backgroundColor: 'rgba(255, 255, 255, 0.035)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
});

export const SettingsSnapshotsModal: React.FC = () => {
  const open = useVaultStore((s) => s.settingsModalOpen);
  const setOpen = useVaultStore((s) => s.setSettingsModalOpen);
  const praxisPlatform = useVaultStore((s) => s.praxisPlatform);
  const setPraxisPlatform = useVaultStore((s) => s.setPraxisPlatform);
  const colorMode = useVaultStore((s) => s.colorMode);
  const setColorMode = useVaultStore((s) => s.setColorMode);
  const aweVisualizer = useVaultStore((s) => s.aweVisualizer);
  const setAweVisualizer = useVaultStore((s) => s.setAweVisualizer);
  const treeLineStyle = useVaultStore((s) => s.treeLineStyle);
  const setTreeLineStyle = useVaultStore((s) => s.setTreeLineStyle);
  const stats = useVaultStore((s) => s.stats);
  const exportSnapshot = useVaultStore((s) => s.exportSnapshot);
  const importSnapshot = useVaultStore((s) => s.importSnapshot);
  const checkSnapshotDiff = useVaultStore((s) => s.checkSnapshotDiff);
  const addToast = useVaultStore((s) => s.addToast);

  const [geminiKey, setGeminiKey] = useState('');
  const [themePrompt, setThemePrompt] = useState('Cyber Neon Studio');
  const [themePreview, setThemePreview] = useState<{
    name: string;
    color_mode: ColorMode;
    tokens: Record<string, string>;
  } | null>(null);
  const [importPath, setImportPath] = useState('');
  const [importFormat, setImportFormat] = useState<'jsonl' | 'turtle'>('jsonl');
  const [diff, setDiff] = useState<SnapshotDiffDto | null>(null);

  const [layoutName, setLayoutName] = useState('');
  const [savedLayouts, setSavedLayouts] = useState<SavedWorkspaceLayout[]>([]);

  useEffect(() => {
    if (!open) return;
    setSavedLayouts(listSavedLayouts());
    if (!stats?.vault_open) return;
    void vaultTransport
      .query<Record<string, unknown>>('vault.settings')
      .then((settings) => {
        if (typeof settings.gemini_api_key === 'string') {
          setGeminiKey(settings.gemini_api_key);
        }
      })
      .catch(() => {});
  }, [open, stats?.vault_open]);

  const handleSaveApiKey = async () => {
    try {
      await vaultTransport.dispatch('settings.set', {
        key: 'gemini_api_key',
        value: geminiKey.trim(),
      });
      addToast('Saved Gemini API key setting in vault DB', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleGenerateTheme = async () => {
    if (!themePrompt.trim()) return;
    try {
      const res = await vaultTransport.dispatch<{
        name: string;
        color_mode: 'light' | 'dark';
        tokens: Record<string, string>;
      }>('ai.generate_theme', { prompt: themePrompt.trim() });
      setThemePreview(res.payload);
      setColorMode(res.payload.color_mode);
      addToast(`Applied theme preset "${res.payload.name}" (${res.payload.color_mode})`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCheckDiff = async () => {
    const res = await checkSnapshotDiff();
    if (res) setDiff(res);
  };

  const handleSaveLayout = () => {
    const entry = saveCurrentLayout(layoutName, colorMode);
    if (!entry) {
      addToast('AWE workspace controller not ready yet', 'error');
      return;
    }
    setLayoutName('');
    setSavedLayouts(listSavedLayouts());
    addToast(`Saved layout "${entry.name}"`, 'success');
  };

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={setOpen}
      title="Settings, Layouts & Snapshots"
      subtitle="Configure Praxis adaptive appearance, AWE docking layouts, tree guides, and Git snapshots."
      width="min(680px, 92vw)"
      footer={<PraxisButton label="Close" variant="ghost" onClick={() => setOpen(false)} />}
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.sectionCol)}>
            <PraxisText size="xs" weight="semibold">
              Praxis Adaptive Appearance &amp; Tree Guides
            </PraxisText>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Platform Ergonomics
              </PraxisText>
              <PraxisSegmented<PraxisPlatform>
                ariaLabel="Praxis Platform"
                value={praxisPlatform}
                onChange={setPraxisPlatform}
                options={[
                  { value: 'desktop', label: 'Desktop' },
                  { value: 'web', label: 'Web' },
                  { value: 'mobile', label: 'Mobile' },
                ]}
              />
            </div>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Color Mode
              </PraxisText>
              <PraxisSegmented<ColorMode>
                ariaLabel="Color Mode"
                value={colorMode}
                onChange={setColorMode}
                options={[
                  { value: 'dark', label: 'Dark' },
                  { value: 'light', label: 'Light' },
                ]}
              />
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Sidebar Tree Connector Lines
              </PraxisText>
              <PraxisSegmented<TreeLineStyle>
                ariaLabel="Sidebar Tree Connector Style"
                value={treeLineStyle}
                onChange={setTreeLineStyle}
                options={[
                  { value: 'classic', label: 'Classic' },
                  { value: 'clean', label: 'Clean' },
                  { value: 'none', label: 'None' },
                ]}
              />
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                AWE Dock Visualizer
              </PraxisText>
              <PraxisSelect<DomVisualizerId>
                size="sm"
                ariaLabel="AWE Dock Visualizer"
                value={aweVisualizer}
                onChange={setAweVisualizer}
                options={[
                  { value: 'awe.viz.edge-line', label: 'Edge Line' },
                  { value: 'awe.viz.seam-bands', label: 'Seam Bands' },
                  { value: 'awe.viz.compass-dock', label: 'Compass Dock' },
                  { value: 'awe.viz.flex-split', label: 'Flex Split' },
                ]}
              />
            </div>

            <div {...stylex.props(styles.inputRow)}>
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={themePrompt}
                  onChange={setThemePrompt}
                  onEnter={() => void handleGenerateTheme()}
                  placeholder="Describe theme mood (e.g. Paper Light, Cyber Neon, Emerald Forest)..."
                  ariaLabel="AI theme prompt"
                />
              </div>
              <PraxisButton
                label="Generate Theme"
                variant="secondary"
                icon={<Palette size={13} />}
                isDisabled={!stats?.vault_open}
                onClick={() => void handleGenerateTheme()}
              />
            </div>
            {themePreview && (
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisBadge label={themePreview.name} variant="info" />
                {Object.values(themePreview.tokens).map((c, idx) => (
                  <span
                    key={idx}
                    title={c}
                    style={{
                      width: 16,
                      height: 16,
                      borderRadius: 4,
                      backgroundColor: c,
                      border: '1px solid rgba(255,255,255,0.2)',
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.sectionCol)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <LayoutGrid size={13} />
                <PraxisText size="xs" weight="semibold">
                  Workspace Layouts (AWE Serialization)
                </PraxisText>
              </div>
              <PraxisButton
                label="Reset Default Layout"
                variant="ghost"
                icon={<RotateCcw size={12} />}
                onClick={() => {
                  resetWorkspaceLayout();
                  addToast('Reset workspace to default 3-pane layout', 'info');
                }}
              />
            </div>

            <div {...stylex.props(styles.inputRow)}>
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={layoutName}
                  onChange={setLayoutName}
                  onEnter={handleSaveLayout}
                  placeholder="Layout preset name (e.g. Curation Focus, Triage Mode)..."
                  ariaLabel="Workspace layout name"
                />
              </div>
              <PraxisButton
                label="Save Layout"
                variant="primary"
                icon={<Save size={13} />}
                onClick={handleSaveLayout}
              />
            </div>

            {savedLayouts.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {savedLayouts.map((item) => (
                  <div key={item.id} {...stylex.props(styles.savedRow)}>
                    <div style={{ minWidth: 0 }}>
                      <PraxisText size="xs" weight="semibold" maxLines={1}>
                        {item.name}
                      </PraxisText>
                      <PraxisText size="xs" color="secondary">
                        Saved {new Date(item.savedAt).toLocaleString()}
                      </PraxisText>
                    </div>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      <PraxisButton
                        label="Load"
                        variant="secondary"
                        onClick={() => {
                          if (loadSavedLayout(item.doc)) {
                            addToast(`Loaded layout "${item.name}"`, 'success');
                          }
                        }}
                      />
                      <PraxisIconButton
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 size={12} />}
                        ariaLabel={`Delete layout ${item.name}`}
                        onClick={() => setSavedLayouts(deleteSavedLayout(item.id))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.sectionCol)}>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <KeyRound size={13} />
              <PraxisText size="xs" weight="semibold">
                AI Assist Provider Key (Stored Locally in Vault SQLite)
              </PraxisText>
            </div>
            <div {...stylex.props(styles.inputRow)}>
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  type="password"
                  value={geminiKey}
                  onChange={setGeminiKey}
                  placeholder="Optional Gemini API key (offline deterministic heuristics always work)..."
                  ariaLabel="Gemini API Key"
                />
              </div>
              <PraxisButton
                label="Save Key"
                variant="secondary"
                isDisabled={!stats?.vault_open}
                onClick={() => void handleSaveApiKey()}
              />
            </div>
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.sectionCol)}>
            <PraxisText size="xs" weight="semibold">
              Git-Friendly Text Snapshots (JSONL &amp; RDF/Turtle)
            </PraxisText>
            <PraxisText size="xs" color="secondary">
              Export deterministic sorted vault metadata for version control without binary SQLite diffs.
            </PraxisText>
            <div {...stylex.props(sharedStyles.rowWrap)}>
              <PraxisButton
                label="Export JSONL"
                variant="primary"
                icon={<Download size={13} />}
                isDisabled={!stats?.vault_open}
                onClick={() => void exportSnapshot('jsonl')}
              />
              <PraxisButton
                label="Export Turtle (.ttl)"
                variant="secondary"
                icon={<Download size={13} />}
                isDisabled={!stats?.vault_open}
                onClick={() => void exportSnapshot('turtle')}
              />
              <PraxisButton
                label="Check Snapshot Diff"
                variant="ghost"
                icon={<GitCompare size={13} />}
                isDisabled={!stats?.vault_open}
                onClick={() => void handleCheckDiff()}
              />
            </div>

            {diff && (
              <div {...stylex.props(sharedStyles.rowWrap)}>
                <PraxisBadge
                  label={diff.snapshot_exists ? 'Snapshot Found' : 'No Snapshot Yet'}
                  variant={diff.snapshot_exists ? 'info' : 'neutral'}
                />
                {diff.snapshot_exists && (
                  <>
                    <PraxisBadge label={`+${diff.added} Added`} variant="success" />
                    <PraxisBadge label={`-${diff.removed} Removed`} variant="warning" />
                    <PraxisBadge label={`${diff.unchanged} Unchanged`} variant="neutral" />
                  </>
                )}
              </div>
            )}

            <div {...stylex.props(styles.inputRow)}>
              <PraxisSegmented<'jsonl' | 'turtle'>
                ariaLabel="Snapshot import format"
                value={importFormat}
                onChange={setImportFormat}
                options={[
                  { value: 'jsonl', label: 'JSONL' },
                  { value: 'turtle', label: 'TTL' },
                ]}
              />
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={importPath}
                  onChange={setImportPath}
                  placeholder="Path to vault.jsonl or vault.ttl..."
                  ariaLabel="Snapshot file path"
                />
              </div>
              <PraxisButton
                label="Import"
                variant="secondary"
                icon={<Upload size={13} />}
                isDisabled={!stats?.vault_open || !importPath.trim()}
                onClick={() => void importSnapshot(importFormat, importPath.trim())}
              />
            </div>
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.sectionCol)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <FileWarning size={13} />
                <PraxisText size="xs" weight="semibold">
                  Diagnostics &amp; Crash Logs
                </PraxisText>
              </div>
              <PraxisButton
                label="Open Crash Logs Folder"
                variant="secondary"
                isDisabled={vaultTransport.runtimeKind !== 'tauri'}
                onClick={() => void vaultTransport.openCrashLog()}
              />
            </div>
            <PraxisText size="xs" color="secondary">
              Rust panics, thumbnail worker errors, and frontend exceptions are written to{' '}
              <code>%LOCALAPPDATA%\vVault\logs\crash.log</code>.
            </PraxisText>
          </div>
        </PraxisSurface>
      </div>
    </StudioDialog>
  );
};
