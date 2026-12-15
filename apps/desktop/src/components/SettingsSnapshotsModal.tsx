import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  Download,
  FileWarning,
  GitCompare,
  LayoutGrid,
  Palette,
  RotateCcw,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AnchorGrid,
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSlider,
  PraxisSurface,
  PraxisSwitch,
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
import {
  type DensityPreference,
  type HoverPreviewAnchor,
  type HoverPreviewMode,
  type PasteBehavior,
  type TrashPreference,
  useAppPreferences,
} from '../store/preferencesStore';
import { sharedStyles } from '../styles/shared';
import { vaultTransport, type SnapshotDiffDto } from '../transport';
import { AiSettingsPanel } from './AiSettingsPanel';
import { ShortcutSettings } from './ShortcutSettings';
import { StudioDialog } from './StudioDialog';

type PraxisPlatform = 'desktop' | 'web' | 'mobile';
type ColorMode = 'dark' | 'light';
type SettingsTab = 'general' | 'appearance' | 'ai' | 'shortcuts' | 'workspace' | 'about';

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
  const preferences = useAppPreferences((s) => s.preferences);
  const updatePreferences = useAppPreferences((s) => s.update);
  const resetPreferences = useAppPreferences((s) => s.reset);
  const [tab, setTab] = useState<SettingsTab>('general');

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
  }, [open]);

  const handleGenerateTheme = async () => {
    if (!themePrompt.trim()) return;
    try {
      const res = await vaultTransport.query<{
        name: string;
        color_mode: 'light' | 'dark';
        tokens: Record<string, string>;
      }>('ai.generate_theme', { prompt: themePrompt.trim() });
      setThemePreview(res);
      setColorMode(res.color_mode);
      const accent = res.tokens.accentPrimary;
      if (typeof accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(accent)) {
        updatePreferences({ accentColor: accent });
      }
      addToast(`Applied theme preset "${res.name}" (${res.color_mode})`, 'success');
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
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <PraxisSegmented<SettingsTab>
            ariaLabel="Settings section"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'general', label: 'General' },
              { value: 'appearance', label: 'Appearance' },
              { value: 'ai', label: 'AI' },
              { value: 'shortcuts', label: 'Shortcuts' },
              { value: 'workspace', label: 'Workspace' },
              { value: 'about', label: 'About' },
            ]}
          />
        </div>

        {tab === 'general' && (
          <>
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div {...stylex.props(styles.sectionCol)}>
                <PraxisText size="xs" weight="semibold">
                  Workspace Behavior
                </PraxisText>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="xs" color="secondary">
                    Clipboard paste behavior when no folder is selected
                  </PraxisText>
                  <PraxisSegmented<PasteBehavior>
                    ariaLabel="Paste behavior"
                    value={preferences.pasteBehavior}
                    onChange={(value) => updatePreferences({ pasteBehavior: value })}
                    options={[
                      { value: 'default', label: 'Clone folders' },
                      { value: 'uncategorized', label: 'Uncategorized' },
                      { value: 'ask', label: 'Ask' },
                    ]}
                  />
                </div>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="xs" color="secondary">
                    Confirm before moving items to Trash
                  </PraxisText>
                  <PraxisSwitch
                    label="Confirm Trash"
                    checked={preferences.confirmDeletions}
                    onChange={(value) => updatePreferences({ confirmDeletions: value })}
                  />
                </div>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="xs" color="secondary">
                    Default Trash retention for Delete and context-menu actions
                  </PraxisText>
                  <PraxisSegmented<TrashPreference>
                    ariaLabel="Default Trash retention"
                    value={preferences.trashDefaultPolicy}
                    onChange={(value) => updatePreferences({ trashDefaultPolicy: value })}
                    options={[
                      { value: 'today', label: 'Today' },
                      { value: '14d', label: '14 days' },
                      { value: 'forever', label: 'Forever' },
                    ]}
                  />
                </div>
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div {...stylex.props(styles.sectionCol)}>
                <PraxisText size="xs" weight="semibold">
                  Salvage Yard Layout
                </PraxisText>
                <div style={{ width: 220 }}>
                  <PraxisSlider
                    label="Columns"
                    min={1}
                    max={4}
                    step={1}
                    value={preferences.salvageColumns}
                    onChange={(value) => updatePreferences({ salvageColumns: Math.round(value) })}
                  />
                </div>
                <div style={{ width: 220 }}>
                  <PraxisSlider
                    label="Max card width"
                    min={220}
                    max={520}
                    step={10}
                    unit="px"
                    value={preferences.salvageMaxWidth}
                    onChange={(value) =>
                      updatePreferences({ salvageMaxWidth: Math.round(value) })
                    }
                  />
                </div>
                <div style={{ width: 220 }}>
                  <PraxisSlider
                    label="Card gap"
                    min={6}
                    max={40}
                    step={2}
                    unit="px"
                    value={preferences.salvageGap}
                    onChange={(value) => updatePreferences({ salvageGap: Math.round(value) })}
                  />
                </div>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="xs" color="secondary">
                    Reset all UI preferences. Vaults, files, AI credentials, and media are untouched.
                  </PraxisText>
                  <PraxisButton
                    label="Reset UI Preferences"
                    variant="ghost"
                    onClick={() => {
                      if (
                        window.confirm(
                          'Reset all UI preferences? Vaults, files, AI credentials, and media are untouched.',
                        )
                      ) {
                        resetPreferences();
                        addToast('Reset UI preferences', 'info');
                      }
                    }}
                  />
                </div>
              </div>
            </PraxisSurface>
          </>
        )}

        {tab === 'appearance' && (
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
                Custom Accent
              </PraxisText>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <input
                  type="color"
                  aria-label="Custom accent color"
                  value={preferences.accentColor ?? '#0c8ce9'}
                  onChange={(event) => updatePreferences({ accentColor: event.target.value })}
                  style={{ width: 28, height: 24, padding: 0, border: 'none', background: 'none' }}
                />
                <PraxisButton
                  label="Theme Default"
                  variant="ghost"
                  onClick={() => updatePreferences({ accentColor: null })}
                />
              </div>
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Interface Density
              </PraxisText>
              <PraxisSegmented<DensityPreference>
                ariaLabel="Interface density"
                value={preferences.density}
                onChange={(value) => updatePreferences({ density: value })}
                options={[
                  { value: 'comfortable', label: 'Comfortable' },
                  { value: 'compact', label: 'Compact' },
                ]}
              />
            </div>

            <div style={{ width: 220 }}>
              <PraxisSlider
                label="Popup opacity"
                min={35}
                max={100}
                step={1}
                unit="%"
                value={Math.round(preferences.popupAlpha * 100)}
                onChange={(value) => updatePreferences({ popupAlpha: value / 100 })}
              />
            </div>
            <div style={{ width: 220 }}>
              <PraxisSlider
                label="Popup blur"
                min={0}
                max={40}
                step={1}
                unit="px"
                value={preferences.popupBlur}
                onChange={(value) => updatePreferences({ popupBlur: value })}
              />
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                WebGL Atmosphere (dark mode)
              </PraxisText>
              <PraxisSwitch
                label="WebGL Atmosphere"
                checked={preferences.atmosphereEnabled}
                onChange={(value) => updatePreferences({ atmosphereEnabled: value })}
              />
            </div>
            {preferences.atmosphereEnabled && (
              <div style={{ width: 220 }}>
                <PraxisSlider
                  label="Atmosphere intensity"
                  min={0}
                  max={100}
                  step={1}
                  unit="%"
                  value={Math.round(preferences.atmosphereIntensity * 100)}
                  onChange={(value) => updatePreferences({ atmosphereIntensity: value / 100 })}
                />
              </div>
            )}

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" color="secondary">
                Image / URL hover previews
              </PraxisText>
              <PraxisSegmented<HoverPreviewMode>
                ariaLabel="Hover preview mode"
                value={preferences.hoverPreviewMode}
                onChange={(value) => updatePreferences({ hoverPreviewMode: value })}
                options={[
                  { value: 'off', label: 'Off' },
                  { value: 'near-card', label: 'Beside card' },
                  { value: 'anchored', label: 'Anchored' },
                ]}
              />
            </div>
            {preferences.hoverPreviewMode === 'anchored' && (
              <>
                <PraxisText size="xs" color="secondary">
                  Anchored preview position — default is bottom-right.
                </PraxisText>
                <div style={{ maxWidth: 240 }}>
                  <AnchorGrid
                    label="Hover preview anchor"
                    value={preferences.hoverPreviewAnchor}
                    onChange={(value: HoverPreviewAnchor) =>
                      updatePreferences({ hoverPreviewAnchor: value })
                    }
                  />
                </div>
              </>
            )}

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
        )}

        {tab === 'workspace' && (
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
        )}

        {tab === 'ai' && (
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <AiSettingsPanel active={open} />
        </PraxisSurface>
        )}

        {tab === 'shortcuts' && (
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <ShortcutSettings />
        </PraxisSurface>
        )}

        {tab === 'workspace' && (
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
        )}

        {tab === 'about' && (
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
            <PraxisText size="xs" color="secondary">
              Visionary Vault {vaultTransport.runtimeKind} runtime · engine{' '}
              {stats?.engine_version ?? '—'} · {preferences.density} density
            </PraxisText>
          </div>
        </PraxisSurface>
        )}
      </div>
    </StudioDialog>
  );
};
