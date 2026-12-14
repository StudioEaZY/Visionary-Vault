import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  Check,
  ClipboardCopy,
  Download,
  Eye,
  FolderInput,
  LogOut,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Popover,
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  vaultTransport,
  type EagleDiagnosticDto,
  type EagleGhostFolderDto,
  type EagleInspectionReportDto,
} from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';
import { StudioDialog } from './StudioDialog';

type PortMode = 'hardlink_shadow' | 'in_place_readonly' | 'copy_to_vault';
type DiagFilter = 'all' | 'new_schema' | 'quirk_handled' | 'unsupported_ext' | 'warning' | 'error';

const styles = stylex.create({
  dock: {
    position: 'fixed',
    left: '50%',
    bottom: '18px',
    transform: 'translateX(-50%)',
    zIndex: 750,
    maxWidth: '94vw',
    borderRadius: '14px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfaceElevated,
    backgroundImage: praxisVars.panelGradient,
    boxShadow: '0 18px 46px rgba(0,0,0,0.58)',
    backdropFilter: 'blur(20px) saturate(165%)',
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '10px',
  },
  popoverBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    width: '360px',
    maxWidth: '86vw',
    maxHeight: '65vh',
    overflowY: 'auto',
  },
  folderScroll: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    maxHeight: '190px',
    overflowY: 'auto',
    padding: '6px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
  },
  diagCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    padding: '8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceElevated,
    border: `1px solid ${praxisVars.borderSubtle}`,
  },
  codeExcerpt: {
    margin: 0,
    padding: '6px 8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceInset,
    fontFamily: praxisVars.fontMono,
    fontSize: '11px',
    color: praxisVars.textSecondary,
    overflowX: 'auto',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
});

function buildDeveloperMarkdown(report: EagleInspectionReportDto): string {
  const lines: string[] = [
    `# Eagle Library Port Diagnostic Context`,
    `- **Library**: ${report.library_name} (\`${report.library_path}\`)`,
    `- **Eagle Version**: ${report.application_version}`,
    `- **Assets**: ${report.total_assets} total (${report.active_assets} active, ${report.deleted_assets} deleted, ${report.url_bookmarks} URL bookmarks, ${report.with_source_url_count} source URLs)`,
    `- **Size**: ${formatBytes(report.total_size_bytes)}`,
    `- **Folders**: ${report.folder_count}`,
    `- **Extensions**: ${report.ext_counts.map((e) => `${e.ext}=${e.count}`).join(', ')}`,
    ``,
    `## Pinpoint Diagnostics (${report.diagnostics.length})`,
  ];
  for (const d of report.diagnostics) {
    lines.push(
      `### [${d.severity}] ${d.code} (x${d.count})`,
      `- **Eagle ID**: ${d.eagle_id ?? 'N/A'}`,
      `- **Rel Path**: ${d.rel_path ?? 'N/A'}`,
      `- **Summary**: ${d.summary}`,
      `- **Recommendation**: ${d.recommendation}`,
    );
    if (d.raw_excerpt) {
      lines.push('```json', d.raw_excerpt, '```');
    }
    lines.push('');
  }
  return lines.join('\n');
}

function diagVariant(severity: string): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
  switch (severity) {
    case 'error':
      return 'error';
    case 'warning':
    case 'unsupported_ext':
      return 'warning';
    case 'new_schema':
      return 'info';
    case 'quirk_handled':
      return 'success';
    default:
      return 'neutral';
  }
}

export const EagleGhostHelper: React.FC = () => {
  const ghostMode = useVaultStore((s) => s.ghostMode);
  const knownVaults = useVaultStore((s) => s.knownVaults);
  const vaultPresets = useVaultStore((s) => s.vaultPresets);
  const busy = useVaultStore((s) => s.busy);
  const addToast = useVaultStore((s) => s.addToast);
  const setGhostPortMode = useVaultStore((s) => s.setGhostPortMode);
  const setGhostIncludeTrashed = useVaultStore((s) => s.setGhostIncludeTrashed);
  const toggleGhostExcludedFolder = useVaultStore((s) => s.toggleGhostExcludedFolder);
  const commitEagleGhostToVault = useVaultStore((s) => s.commitEagleGhostToVault);
  const exitEagleGhostMode = useVaultStore((s) => s.exitEagleGhostMode);

  const [optionsOpen, setOptionsOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);
  const [destKind, setDestKind] = useState<'existing' | 'new'>(
    knownVaults.length > 0 ? 'existing' : 'new',
  );
  const [newPreset, setNewPreset] = useState<'documents' | 'appdata' | 'user' | 'custom'>('documents');
  const [newVaultName, setNewVaultName] = useState(
    () => (ghostMode.report ? `${ghostMode.report.library_name.replace(/\.library$/i, '')} Vault` : 'Eagle Port Vault'),
  );
  const [customNewDir, setCustomNewDir] = useState('');
  const [diagFilter, setDiagFilter] = useState<DiagFilter>('all');
  const [targetVault, setTargetVault] = useState<string>(
    ghostMode.previousVaultDir ?? knownVaults[0]?.vault_dir ?? '',
  );

  const report = ghostMode.report;

  const filteredDiags = useMemo<EagleDiagnosticDto[]>(() => {
    const list = report?.diagnostics ?? [];
    return diagFilter === 'all' ? list : list.filter((d) => d.severity === diagFilter);
  }, [report, diagFilter]);

  const resolvedNewPath = useMemo(() => {
    if (newPreset === 'custom') return customNewDir.trim();
    const found = vaultPresets.find((p) => p.id === newPreset);
    if (!found) return customNewDir.trim();
    const sep = found.path.includes('\\') ? '\\' : '/';
    const slug =
      newVaultName
        .trim()
        .replace(/[<>:"/\\|?*]+/g, '_')
        .replace(/\s+/g, '_') || 'EaglePortVault';
    return `${found.path}${sep}${slug}`;
  }, [newPreset, customNewDir, vaultPresets, newVaultName]);

  if (!ghostMode.active || !report) return null;

  const resolvedTarget =
    targetVault || ghostMode.previousVaultDir || knownVaults[0]?.vault_dir || '';
  const targetVaultObj = knownVaults.find((v) => v.vault_dir === resolvedTarget);

  const renderFolderCheck = (node: EagleGhostFolderDto, depth: number): React.ReactNode => {
    const excluded = ghostMode.excludedFolderIds.includes(node.id);
    return (
      <div key={node.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            paddingLeft: depth * 12,
            cursor: 'pointer',
            fontSize: '12px',
          }}
        >
          <input
            type="checkbox"
            checked={!excluded}
            onChange={() => toggleGhostExcludedFolder(node.id)}
          />
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {node.name}
          </span>
          <PraxisText type="code" size="xs" color="secondary">
            {node.recursive_count}
          </PraxisText>
        </label>
        {node.children.map((c) => renderFolderCheck(c, depth + 1))}
      </div>
    );
  };

  return (
    <>
      <div {...stylex.props(styles.dock)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <Eye size={14} />
          <PraxisBadge label="LIVE GHOST PREVIEW" variant="info" />
          <PraxisText size="xs" weight="semibold">
            {report.library_name}
          </PraxisText>
          <PraxisText type="code" size="xs" color="secondary">
            {report.total_assets} assets · {report.folder_count} folders
          </PraxisText>
        </div>

        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisButton
            label={`Diagnostics (${report.diagnostics.length})`}
            variant="ghost"
            icon={<AlertTriangle size={12} />}
            onClick={() => setDiagOpen(true)}
          />

          <Popover
            isOpen={optionsOpen}
            onOpenChange={setOptionsOpen}
            label="Ghost port options"
            placement="above"
            padding={3}
            content={
              <div {...stylex.props(styles.popoverBox)}>
                <PraxisText size="xs" weight="semibold">
                  Port Settings Before Committing
                </PraxisText>
                <PraxisSegmented<PortMode>
                  ariaLabel="Ghost port mode"
                  value={ghostMode.portMode}
                  onChange={setGhostPortMode}
                  options={[
                    { value: 'in_place_readonly', label: 'In-Place Read-Only' },
                    { value: 'hardlink_shadow', label: '0-KB Hardlink' },
                    { value: 'copy_to_vault', label: 'Copy' },
                  ]}
                />
                <PraxisSwitch
                  label="Include Trashed Items"
                  checked={ghostMode.includeTrashed}
                  onChange={setGhostIncludeTrashed}
                />
                {knownVaults.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <PraxisText size="xs" color="secondary">
                      Destination Real Vault
                    </PraxisText>
                    <PraxisSelect<string>
                      size="sm"
                      ariaLabel="Target vault"
                      value={resolvedTarget}
                      options={knownVaults.map((v) => ({
                        value: v.vault_dir,
                        label: `${v.name} (${v.vault_dir})`,
                      }))}
                      onChange={setTargetVault}
                    />
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <PraxisText size="xs" color="secondary">
                    Included Folders ({ghostMode.excludedFolderIds.length} excluded)
                  </PraxisText>
                  <div {...stylex.props(styles.folderScroll)}>
                    {report.folder_tree.map((f) => renderFolderCheck(f, 0))}
                  </div>
                </div>
              </div>
            }
          >
            <PraxisButton
              label="Options"
              variant="secondary"
              icon={<SlidersHorizontal size={12} />}
            />
          </Popover>

          <PraxisButton
            label={
              busy
                ? 'Porting...'
                : `Commit Port → ${targetVaultObj?.name ?? 'Choose Vault'}`
            }
            variant="primary"
            icon={<Check size={12} />}
            isDisabled={busy}
            onClick={() => {
              if (!resolvedTarget && knownVaults.length === 0) setDestKind('new');
              setCommitOpen(true);
            }}
          />
          <PraxisButton
            label="Exit Ghost"
            variant="ghost"
            icon={<LogOut size={12} />}
            isDisabled={busy}
            onClick={() => void exitEagleGhostMode()}
          />
        </div>
      </div>

      <StudioDialog
        isOpen={commitOpen}
        onOpenChange={setCommitOpen}
        title={`Commit "${report.library_name}" Port to Vault`}
        subtitle="Choose exactly which Vault database receives these ported folders, tags, palettes, and assets."
        width="min(580px, 92vw)"
        footer={
          <>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setCommitOpen(false)} />
            <PraxisButton
              label={destKind === 'new' ? 'Create Vault & Commit Port' : 'Commit to Selected Vault'}
              variant="primary"
              icon={<Check size={13} />}
              isDisabled={
                busy ||
                (destKind === 'existing' ? !resolvedTarget : !resolvedNewPath || !newVaultName.trim())
              }
              onClick={() => {
                setCommitOpen(false);
                if (destKind === 'new') {
                  void commitEagleGhostToVault(resolvedNewPath, newVaultName.trim());
                } else {
                  void commitEagleGhostToVault(resolvedTarget);
                }
              }}
            />
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <PraxisSegmented<'existing' | 'new'>
            ariaLabel="Destination vault choice"
            value={destKind}
            onChange={setDestKind}
            options={[
              { value: 'existing', label: `Existing Vault (${knownVaults.length})` },
              { value: 'new', label: 'Create New Vault' },
            ]}
          />

          {destKind === 'existing' ? (
            knownVaults.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisSelect<string>
                  size="sm"
                  ariaLabel="Existing destination vault"
                  value={resolvedTarget}
                  options={knownVaults.map((v) => ({
                    value: v.vault_dir,
                    label: `${v.name} — ${v.vault_dir}`,
                  }))}
                  onChange={setTargetVault}
                  fullWidth
                />
                <PraxisText type="code" size="xs" color="secondary">
                  Exact DB Path: {resolvedTarget}
                </PraxisText>
              </div>
            ) : (
              <PraxisText size="xs" color="secondary">
                No existing vaults found yet. Switch to &quot;Create New Vault&quot; above.
              </PraxisText>
            )
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PraxisSegmented<'documents' | 'appdata' | 'user' | 'custom'>
                ariaLabel="New vault storage preset"
                value={newPreset}
                onChange={setNewPreset}
                options={[
                  { value: 'documents', label: 'Documents' },
                  { value: 'appdata', label: 'AppData' },
                  { value: 'user', label: 'User Folder' },
                  { value: 'custom', label: 'Custom Path' },
                ]}
              />
              <PraxisTextInput
                value={newVaultName}
                onChange={setNewVaultName}
                placeholder="New vault name"
                ariaLabel="New destination vault name"
              />
              {newPreset === 'custom' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <PraxisTextInput
                    value={customNewDir}
                    onChange={setCustomNewDir}
                    placeholder="C:\\Path\\To\\NewVault"
                    ariaLabel="Custom destination vault path"
                  />
                  {vaultTransport.runtimeKind === 'tauri' && (
                    <PraxisIconButton
                      icon={<FolderInput size={14} />}
                      ariaLabel="Browse vault directory"
                      onClick={() => {
                        void vaultTransport
                          .pickDirectory('Select Destination Vault Folder')
                          .then((p) => p && setCustomNewDir(p));
                      }}
                    />
                  )}
                </div>
              )}
              <PraxisText type="code" size="xs" color="secondary">
                Target DB Folder: {resolvedNewPath}
              </PraxisText>
            </div>
          )}

          <PraxisText size="xs" color="secondary">
            Mode: <strong>{ghostMode.portMode}</strong> · Excluded folders:{' '}
            <strong>{ghostMode.excludedFolderIds.length}</strong> · Include trashed:{' '}
            <strong>{ghostMode.includeTrashed ? 'Yes' : 'No'}</strong>
          </PraxisText>
        </div>
      </StudioDialog>

      <StudioDialog
        isOpen={diagOpen}
        onOpenChange={setDiagOpen}
        title={`Pinpoint Diagnostics — ${report.library_name}`}
        width="min(720px, 92vw)"
        footer={
          <div {...stylex.props(sharedStyles.rowBetween)} style={{ width: '100%' }}>
            <PraxisButton
              label="Copy Developer Context (Markdown)"
              variant="secondary"
              icon={<ClipboardCopy size={13} />}
              onClick={() => {
                void navigator.clipboard.writeText(buildDeveloperMarkdown(report)).then(() => {
                  addToast('Copied Pinpoint Developer Context (Markdown)', 'success');
                });
              }}
            />
            <PraxisButton
              label="Download Audit JSON"
              variant="ghost"
              icon={<Download size={13} />}
              onClick={() => {
                const blob = new Blob([JSON.stringify(report, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${report.library_name}_ghost_audit.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
            />
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div {...stylex.props(sharedStyles.rowBetween)}>
            <div {...stylex.props(sharedStyles.rowWrap)}>
              <PraxisBadge label={`${report.total_assets} Total`} variant="info" />
              <PraxisBadge label={`${report.deleted_assets} Trashed`} variant="warning" />
              <PraxisBadge label={`${report.with_source_url_count} URLs`} variant="neutral" />
              <PraxisBadge label={formatBytes(report.total_size_bytes)} variant="neutral" />
            </div>
            <PraxisSelect<DiagFilter>
              size="sm"
              ariaLabel="Filter diagnostics"
              value={diagFilter}
              onChange={setDiagFilter}
              options={[
                { value: 'all', label: `All (${report.diagnostics.length})` },
                { value: 'new_schema', label: 'New Schema' },
                { value: 'quirk_handled', label: 'Quirk Handled' },
                { value: 'unsupported_ext', label: 'Unsupported Ext' },
                { value: 'warning', label: 'Warning' },
                { value: 'error', label: 'Error' },
              ]}
            />
          </div>
          {filteredDiags.length === 0 ? (
            <PraxisSurface variant="panel" padding="md" noise={false}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <FolderInput size={14} />
                <PraxisText size="sm" color="secondary">
                  No diagnostics match this filter.
                </PraxisText>
              </div>
            </PraxisSurface>
          ) : (
            filteredDiags.map((d, idx) => (
              <div key={`${d.code}-${idx}`} {...stylex.props(styles.diagCard)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisBadge label={d.severity} variant={diagVariant(d.severity)} />
                    <PraxisText type="code" size="xs" weight="semibold">
                      {d.code}
                    </PraxisText>
                    <PraxisBadge label={`x${d.count}`} variant="neutral" />
                  </div>
                  {d.eagle_id && (
                    <PraxisText type="code" size="xs" color="secondary">
                      {d.eagle_id}
                    </PraxisText>
                  )}
                </div>
                <PraxisText size="xs">{d.summary}</PraxisText>
                {d.rel_path && (
                  <PraxisText type="code" size="xs" color="secondary">
                    Path: {d.rel_path}
                  </PraxisText>
                )}
                {d.raw_excerpt && <pre {...stylex.props(styles.codeExcerpt)}>{d.raw_excerpt}</pre>}
                <PraxisText size="xs" color="muted">
                  Recommendation: {d.recommendation}
                </PraxisText>
              </div>
            ))
          )}
        </div>
      </StudioDialog>
    </>
  );
};
