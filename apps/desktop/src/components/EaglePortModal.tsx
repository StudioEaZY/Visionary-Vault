import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  Folder,
  FolderInput,
  FolderOpen,
  HardDrive,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisSwitch,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { StudioDialog } from './StudioDialog';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import {
  vaultTransport,
  type EagleCleanupAuditDto,
  type EagleDiagnosticDto,
  type EagleGhostFolderDto,
  type EagleInspectionReportDto,
  type EaglePortResultDto,
} from '../transport';
import { useVaultStore } from '../store/vaultStore';
import { formatBytes, sharedStyles } from '../styles/shared';

type WizardTab = 'ghost' | 'diagnostics' | 'port';
type PortMode = 'hardlink_shadow' | 'in_place_readonly' | 'copy_to_vault';
type DiagFilter = 'all' | 'new_schema' | 'quirk_handled' | 'unsupported_ext' | 'warning' | 'error';

const CONFIRM_CLEANUP_TOKEN = 'DELETE_VERIFIED_EAGLE_ORIGINALS';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  inputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  metricsGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  splitPane: {
    display: 'grid',
    gridTemplateColumns: 'minmax(280px, 1.2fr) minmax(240px, 1fr)',
    gap: '10px',
    minHeight: '240px',
    maxHeight: '340px',
  },
  scrollBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    maxHeight: '320px',
    overflowY: 'auto',
  },
  folderRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 6px',
    borderRadius: praxisVars.radiusInner,
    cursor: 'pointer',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  folderRowActive: {
    backgroundColor: praxisVars.surfaceElevated,
    border: `1px solid ${praxisVars.accentPrimary}`,
  },
  colorDot: {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    flexShrink: 0,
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
  sampleCard: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '5px 8px',
    borderRadius: praxisVars.radiusInner,
    backgroundColor: praxisVars.surfaceElevated,
  },
});

function diagBadgeVariant(
  severity: string,
): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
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

function buildDeveloperMarkdown(report: EagleInspectionReportDto): string {
  const lines: string[] = [
    `# Eagle Library Port Diagnostic Context`,
    `- **Library Name**: ${report.library_name}`,
    `- **Path**: \`${report.library_path}\``,
    `- **Eagle Version**: ${report.application_version}`,
    `- **Assets**: ${report.total_assets} total (${report.active_assets} active, ${report.deleted_assets} deleted, ${report.uncategorized_count} uncategorized, ${report.url_bookmarks} URL bookmarks, ${report.with_source_url_count} source URLs, ${report.missing_media_count} missing media)`,
    `- **Size**: ${formatBytes(report.total_size_bytes)} (${report.total_size_bytes} bytes)`,
    `- **Folders**: ${report.folder_count}`,
    `- **Same-Volume Hardlink Check**: ${report.same_volume_check ? `${report.same_volume_check.same_volume} (${report.same_volume_check.reason})` : 'N/A'}`,
    `- **Extensions**: ${report.ext_counts.map((e) => `${e.ext}=${e.count}`).join(', ')}`,
    ``,
    `## Pinpoint Diagnostics (${report.diagnostics.length})`,
  ];
  for (const d of report.diagnostics) {
    lines.push(
      `### [${d.severity}] ${d.code} (count=${d.count})`,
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

function findFolderById(
  nodes: EagleGhostFolderDto[],
  id: string | null,
): EagleGhostFolderDto | null {
  if (!id) return null;
  for (const node of nodes) {
    if (node.id === id) return node;
    const childMatch = findFolderById(node.children, id);
    if (childMatch) return childMatch;
  }
  return null;
}

export const EaglePortModal: React.FC = () => {
  const open = useVaultStore((s) => s.eagleModalOpen);
  const presetPath = useVaultStore((s) => s.eaglePresetPath);
  const setOpen = useVaultStore((s) => s.setEagleModalOpen);
  const busy = useVaultStore((s) => s.busy);
  const inspectEagleLibrary = useVaultStore((s) => s.inspectEagleLibrary);
  const enterEagleGhostMode = useVaultStore((s) => s.enterEagleGhostMode);
  const portEagleLibrary = useVaultStore((s) => s.portEagleLibrary);
  const auditEagleCleanup = useVaultStore((s) => s.auditEagleCleanup);
  const executeEagleCleanup = useVaultStore((s) => s.executeEagleCleanup);
  const addToast = useVaultStore((s) => s.addToast);

  const [tab, setTab] = useState<WizardTab>('ghost');
  const [libraryPath, setLibraryPath] = useState(presetPath || '');
  const [report, setReport] = useState<EagleInspectionReportDto | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [excludedFolderIds, setExcludedFolderIds] = useState<string[]>([]);
  const [portMode, setPortMode] = useState<PortMode>('hardlink_shadow');
  const [includeTrashed, setIncludeTrashed] = useState(false);
  const [diagFilter, setDiagFilter] = useState<DiagFilter>('all');
  const [portResult, setPortResult] = useState<EaglePortResultDto | null>(null);
  const [cleanupAudit, setCleanupAudit] = useState<EagleCleanupAuditDto | null>(null);
  const [confirmTokenInput, setConfirmTokenInput] = useState('');

  useEffect(() => {
    if (presetPath) {
      setLibraryPath(presetPath);
    }
  }, [presetPath]);

  const activeFolder = useMemo(
    () => findFolderById(report?.folder_tree ?? [], selectedFolderId),
    [report, selectedFolderId],
  );

  const filteredDiagnostics = useMemo(() => {
    const diags: EagleDiagnosticDto[] = report?.diagnostics ?? [];
    if (diagFilter === 'all') return diags;
    return diags.filter((d) => d.severity === diagFilter);
  }, [report, diagFilter]);

  const handleBrowse = async () => {
    const picked = await vaultTransport.pickDirectory('Select Eagle .library folder');
    if (picked) setLibraryPath(picked);
  };

  const handleInspect = async () => {
    const trimmed = libraryPath.trim();
    if (!trimmed) return;
    try {
      const inspected = await inspectEagleLibrary(trimmed);
      setReport(inspected);
      setPortResult(null);
      setCleanupAudit(null);
      setExcludedFolderIds([]);
      setSelectedFolderId(inspected.folder_tree[0]?.id ?? null);
      if (inspected.same_volume_check && !inspected.same_volume_check.same_volume) {
        setPortMode('in_place_readonly');
      }
      addToast(
        `Inspected "${inspected.library_name}" (${inspected.total_assets} assets, ${inspected.diagnostics.length} diagnostics)`,
        'info',
      );
    } catch {
      // toast already handled by store
    }
  };

  const handleCopyDevContext = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(buildDeveloperMarkdown(report));
      addToast('Copied Pinpoint Developer Context (Markdown) to clipboard', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleDownloadAuditJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.library_name.replace(/[^a-z0-9._-]+/gi, '_')}_inspect_audit.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePort = async () => {
    const trimmed = (report?.library_path || libraryPath).trim();
    if (!trimmed) return;
    const result = await portEagleLibrary({
      libraryPath: trimmed,
      portMode,
      excludedFolderIds,
      includeTrashed,
    });
    setPortResult(result);
    setTab('port');
  };

  const handleAuditCleanup = async () => {
    const trimmed = (report?.library_path || libraryPath).trim();
    if (!trimmed) return;
    const audit = await auditEagleCleanup(trimmed);
    setCleanupAudit(audit);
  };

  const handleExecuteCleanup = async () => {
    const trimmed = (report?.library_path || libraryPath).trim();
    if (!trimmed || confirmTokenInput !== CONFIRM_CLEANUP_TOKEN) return;
    await executeEagleCleanup(trimmed, confirmTokenInput);
    setConfirmTokenInput('');
    await handleAuditCleanup();
  };

  const toggleExcludeFolder = (folderId: string) => {
    setExcludedFolderIds((prev) =>
      prev.includes(folderId) ? prev.filter((id) => id !== folderId) : [...prev, folderId],
    );
  };

  const renderGhostNode = (node: EagleGhostFolderDto, depth: number): React.ReactNode => {
    const isExcluded = excludedFolderIds.includes(node.id);
    const isSelected = selectedFolderId === node.id;
    return (
      <div key={node.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div
          onClick={() => setSelectedFolderId(node.id)}
          {...stylex.props(styles.folderRow, isSelected && styles.folderRowActive)}
          style={{ paddingLeft: 6 + depth * 14 }}
        >
          <input
            type="checkbox"
            checked={!isExcluded}
            aria-label={`Include folder ${node.name}`}
            onClick={(e) => e.stopPropagation()}
            onChange={() => toggleExcludeFolder(node.id)}
          />
          <span
            {...stylex.props(styles.colorDot)}
            style={{ backgroundColor: node.color || '#64748b' }}
          />
          <Folder size={12} />
          <PraxisText size="xs" weight={isSelected ? 'semibold' : 'normal'} maxLines={1}>
            {node.name}
          </PraxisText>
          {node.quick_access && <PraxisBadge label="Quick" variant="info" />}
          {node.tags.slice(0, 2).map((t) => (
            <PraxisBadge key={t} label={`#${t}`} variant="neutral" />
          ))}
          <span style={{ marginLeft: 'auto' }}>
            <PraxisText type="code" size="xs" color="secondary">
              {node.direct_count} ({node.recursive_count})
            </PraxisText>
          </span>
        </div>
        {node.children.map((child) => renderGhostNode(child, depth + 1))}
      </div>
    );
  };

  const sameVolume = report?.same_volume_check?.same_volume ?? true;
  const canExecuteCleanup =
    Boolean(cleanupAudit) &&
    (cleanupAudit?.safe_to_delete_count ?? 0) > 0 &&
    (cleanupAudit?.blocked_count ?? 0) === 0;

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => setOpen(next)}
      title="Eagle .library Non-Destructive Port"
      width="min(740px, 92vw)"
      maxHeight="86dvh"
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div {...stylex.props(styles.inputRow)}>
              <PraxisTextInput
                value={libraryPath}
                onChange={setLibraryPath}
                onEnter={() => void handleInspect()}
                placeholder="C:\\Users\\...\\Assets.library"
                ariaLabel="Eagle library directory path"
              />
              {vaultTransport.runtimeKind === 'tauri' && (
                <PraxisIconButton
                  icon={<FolderOpen size={14} />}
                  ariaLabel="Browse Eagle library folder"
                  onClick={() => void handleBrowse()}
                />
              )}
              <PraxisButton
                label="Launch Live Ghost Mode"
                variant="primary"
                icon={<Eye size={13} />}
                isDisabled={busy || !libraryPath.trim()}
                onClick={() => {
                  const trimmed = libraryPath.trim();
                  if (trimmed) void enterEagleGhostMode(trimmed);
                }}
              />
              <PraxisButton
                label="Inspect"
                variant="secondary"
                icon={<Search size={13} />}
                isDisabled={busy || !libraryPath.trim()}
                onClick={() => void handleInspect()}
              />
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisSegmented<WizardTab>
                ariaLabel="Eagle wizard stage"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'ghost', label: '1. Ghost Preview' },
                  {
                    value: 'diagnostics',
                    label: `2. Pinpoint Diagnostics (${report?.diagnostics.length ?? 0})`,
                  },
                  { value: 'port', label: '3. Port & Cleanup Audit' },
                ]}
              />
              {report?.same_volume_check && (
                <PraxisBadge
                  label={
                    report.same_volume_check.same_volume
                      ? '0-KB Hardlink Ready'
                      : 'Different Volume (Read-Only / Copy)'
                  }
                  variant={report.same_volume_check.same_volume ? 'success' : 'warning'}
                />
              )}
            </div>
          </div>
        </PraxisSurface>

        {!report ? (
          <PraxisSurface variant="panel" padding="md" noise={false}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <PraxisHeading level={5}>Read-Only Ghost Inspection First</PraxisHeading>
              <PraxisText size="sm" color="secondary">
                Inspect any Eagle `.library` without touching source files. Preview virtual folders,
                excluded subtrees, schema quirks, URL bookmarks, and palette coverage before porting.
              </PraxisText>
            </div>
          </PraxisSurface>
        ) : tab === 'ghost' ? (
          <>
            <PraxisSurface variant="panel" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisText size="sm" weight="semibold">
                    {report.library_name} (Eagle {report.application_version})
                  </PraxisText>
                  <PraxisText type="code" size="xs" color="secondary">
                    {formatBytes(report.total_size_bytes)}
                  </PraxisText>
                </div>
                <div {...stylex.props(styles.metricsGrid)}>
                  <PraxisBadge label={`${report.total_assets} Total`} variant="info" />
                  <PraxisBadge label={`${report.active_assets} Active`} variant="success" />
                  <PraxisBadge label={`${report.deleted_assets} Trashed`} variant="warning" />
                  <PraxisBadge label={`${report.uncategorized_count} Uncategorized`} variant="neutral" />
                  <PraxisBadge label={`${report.url_bookmarks} URL Bookmarks`} variant="info" />
                  <PraxisBadge label={`${report.with_source_url_count} Source URLs`} variant="neutral" />
                  <PraxisBadge label={`${report.folder_count} Folders`} variant="neutral" />
                  {report.missing_media_count > 0 && (
                    <PraxisBadge label={`${report.missing_media_count} Missing Media`} variant="error" />
                  )}
                </div>
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisSegmented<PortMode>
                    ariaLabel="Eagle port mode"
                    value={portMode}
                    onChange={setPortMode}
                    options={[
                      { value: 'hardlink_shadow', label: '0-KB Hardlink Shadow' },
                      { value: 'in_place_readonly', label: 'In-Place Read-Only' },
                      { value: 'copy_to_vault', label: 'Copy into Vault' },
                    ]}
                  />
                  <PraxisSwitch
                    label="Include Trashed Items"
                    checked={includeTrashed}
                    onChange={setIncludeTrashed}
                  />
                </div>
                {portMode === 'hardlink_shadow' && !sameVolume && (
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <AlertTriangle size={14} />
                    <PraxisText size="xs" color="secondary">
                      {report.same_volume_check?.reason ??
                        'Source and vault are on different volumes; hardlink_shadow requires the same NTFS/POSIX volume. Switch to In-Place Read-Only or Copy into Vault.'}
                    </PraxisText>
                  </div>
                )}
              </div>
            </PraxisSurface>

            <div {...stylex.props(styles.splitPane)}>
              <PraxisSurface variant="panel" padding="sm" noise={false}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div {...stylex.props(sharedStyles.rowBetween)}>
                    <PraxisText size="xs" weight="semibold">
                      Ghost Folder Tree ({excludedFolderIds.length} excluded)
                    </PraxisText>
                    <PraxisText size="xs" color="secondary">
                      Uncheck to exclude
                    </PraxisText>
                  </div>
                  <div {...stylex.props(styles.scrollBox)}>
                    {report.folder_tree.length === 0 ? (
                      <PraxisText size="xs" color="secondary">
                        No folders found in metadata.json
                      </PraxisText>
                    ) : (
                      report.folder_tree.map((node) => renderGhostNode(node, 0))
                    )}
                  </div>
                </div>
              </PraxisSurface>

              <PraxisSurface variant="panel" padding="sm" noise={false}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">
                    {activeFolder
                      ? `Folder Samples: ${activeFolder.name}`
                      : 'Top Extensions & Tag Groups'}
                  </PraxisText>
                  <div {...stylex.props(styles.scrollBox)}>
                    {activeFolder && activeFolder.sample_items.length > 0 ? (
                      activeFolder.sample_items.map((item) => (
                        <div key={item.id} {...stylex.props(styles.sampleCard)}>
                          <div style={{ minWidth: 0 }}>
                            <PraxisText size="xs" weight="semibold" maxLines={1}>
                              {item.name}
                            </PraxisText>
                            <PraxisText type="code" size="xs" color="secondary">
                              {item.id}
                            </PraxisText>
                          </div>
                          <div {...stylex.props(sharedStyles.rowCompact)}>
                            {item.has_url && <PraxisBadge label="URL" variant="info" />}
                            <PraxisBadge label={item.ext.toUpperCase()} variant="neutral" />
                          </div>
                        </div>
                      ))
                    ) : (
                      <>
                        <div {...stylex.props(styles.metricsGrid)}>
                          {report.ext_counts.slice(0, 14).map((e) => (
                            <PraxisBadge
                              key={e.ext}
                              label={`${e.ext}: ${e.count}`}
                              variant="neutral"
                            />
                          ))}
                        </div>
                        {report.tags_groups.map((tg) => (
                          <div key={tg.id} {...stylex.props(styles.sampleCard)}>
                            <PraxisText size="xs" weight="semibold">
                              Group: {tg.name}
                            </PraxisText>
                            <PraxisBadge label={`${tg.tags.length} tags`} variant="info" />
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                </div>
              </PraxisSurface>
            </div>

            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisButton
                label="View Pinpoint Diagnostics"
                variant="secondary"
                onClick={() => setTab('diagnostics')}
              />
              <PraxisButton
                label="Start Non-Destructive Port"
                variant="primary"
                icon={<FolderInput size={13} />}
                isDisabled={busy || (portMode === 'hardlink_shadow' && !sameVolume)}
                onClick={() => void handlePort()}
              />
            </div>
          </>
        ) : tab === 'diagnostics' ? (
          <>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisSelect<DiagFilter>
                  size="sm"
                  ariaLabel="Diagnostic severity filter"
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
              <div {...stylex.props(sharedStyles.rowCompact)}>
                <PraxisButton
                  label="Copy Developer Context (Markdown)"
                  variant="secondary"
                  icon={<ClipboardCopy size={13} />}
                  onClick={() => void handleCopyDevContext()}
                />
                <PraxisButton
                  label="Download Audit JSON"
                  variant="ghost"
                  icon={<Download size={13} />}
                  onClick={handleDownloadAuditJson}
                />
              </div>
            </div>

            <div {...stylex.props(styles.scrollBox)}>
              {filteredDiagnostics.length === 0 ? (
                <PraxisSurface variant="panel" padding="md" noise={false}>
                  <PraxisText size="sm" color="secondary">
                    No diagnostics match this filter.
                  </PraxisText>
                </PraxisSurface>
              ) : (
                filteredDiagnostics.map((d, idx) => (
                  <div key={`${d.code}-${idx}`} {...stylex.props(styles.diagCard)}>
                    <div {...stylex.props(sharedStyles.rowBetween)}>
                      <div {...stylex.props(sharedStyles.rowCompact)}>
                        <PraxisBadge label={d.severity} variant={diagBadgeVariant(d.severity)} />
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
          </>
        ) : (
          <>
            <PraxisSurface variant="panel" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <PraxisHeading level={5}>Non-Destructive Eagle Port Execution</PraxisHeading>
                  <PraxisButton
                    label={portResult ? 'Re-Run Port' : 'Start Non-Destructive Port'}
                    variant="primary"
                    icon={<HardDrive size={13} />}
                    isDisabled={busy || (portMode === 'hardlink_shadow' && !sameVolume)}
                    onClick={() => void handlePort()}
                  />
                </div>
                {portResult ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div {...stylex.props(styles.metricsGrid)}>
                      <PraxisBadge label={`${portResult.ported_count} Ported`} variant="success" />
                      <PraxisBadge label={`${portResult.updated_count} Updated`} variant="info" />
                      <PraxisBadge label={`${portResult.folders_created} Folders`} variant="neutral" />
                      <PraxisBadge label={`${portResult.tags_created} Tags`} variant="neutral" />
                      <PraxisBadge label={`${portResult.links_imported} URLs`} variant="info" />
                      <PraxisBadge
                        label={`${portResult.shadow_links_created} 0-KB Shadows`}
                        variant="success"
                      />
                      <PraxisBadge
                        label={`${portResult.deleted_imported} Trashed`}
                        variant="warning"
                      />
                      <PraxisBadge
                        label={`${portResult.skipped_excluded} Excluded`}
                        variant="neutral"
                      />
                    </div>
                    <PraxisText type="code" size="xs" color="secondary">
                      Audit Log: {portResult.log_path}
                    </PraxisText>
                  </div>
                ) : (
                  <PraxisText size="xs" color="secondary">
                    Source Eagle files are never modified or deleted during porting. Click Start
                    Non-Destructive Port to import folders, tags, OKLab palettes, URLs, and media.
                  </PraxisText>
                )}
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <ShieldAlert size={15} />
                    <PraxisHeading level={5}>Gated Post-Port Cleanup Audit</PraxisHeading>
                  </div>
                  <PraxisButton
                    label="Run Verification Audit"
                    variant="secondary"
                    isDisabled={busy}
                    onClick={() => void handleAuditCleanup()}
                  />
                </div>

                {cleanupAudit ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div {...stylex.props(styles.metricsGrid)}>
                      <PraxisBadge
                        label={`${cleanupAudit.safe_to_delete_count} Verified Safe`}
                        variant="success"
                      />
                      <PraxisBadge
                        label={`${cleanupAudit.blocked_count} Blocked`}
                        variant={cleanupAudit.blocked_count > 0 ? 'error' : 'neutral'}
                      />
                      <PraxisBadge
                        label={`Reclaimable: ${formatBytes(cleanupAudit.reclaimable_bytes)}`}
                        variant="info"
                      />
                    </div>
                    {cleanupAudit.blocked_items.length > 0 && (
                      <div {...stylex.props(styles.diagCard)}>
                        <PraxisText size="xs" weight="semibold">
                          Cleanup Blocked — Unverified Items:
                        </PraxisText>
                        {cleanupAudit.blocked_items.slice(0, 5).map((b) => (
                          <PraxisText key={b.entry_id} type="code" size="xs" color="secondary">
                            {b.eagle_id} ({b.title}): {b.reason}
                          </PraxisText>
                        ))}
                      </div>
                    )}
                    {canExecuteCleanup ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div {...stylex.props(sharedStyles.rowCompact)}>
                          <CheckCircle2 size={14} />
                          <PraxisText size="xs" color="secondary">
                            Every ported item has an independent vault copy/shadow. Type{' '}
                            <code>{CONFIRM_CLEANUP_TOKEN}</code> to delete verified Eagle originals:
                          </PraxisText>
                        </div>
                        <div {...stylex.props(styles.inputRow)}>
                          <PraxisTextInput
                            value={confirmTokenInput}
                            onChange={setConfirmTokenInput}
                            placeholder={CONFIRM_CLEANUP_TOKEN}
                            ariaLabel="Cleanup confirmation token"
                          />
                          <PraxisButton
                            label="Clean Up Verified Originals"
                            variant="secondary"
                            icon={<Trash2 size={13} />}
                            isDisabled={busy || confirmTokenInput !== CONFIRM_CLEANUP_TOKEN}
                            onClick={() => void handleExecuteCleanup()}
                          />
                        </div>
                      </div>
                    ) : (
                      <PraxisText size="xs" color="secondary">
                        Cleanup stays locked until at least one independent shadow/copy entry is
                        verified safe with zero blockers.
                      </PraxisText>
                    )}
                  </div>
                ) : (
                  <PraxisText size="xs" color="secondary">
                    Optional & strictly gated: verifies every ported entry has an independent vault
                    shadow/copy before allowing original `.info` folder cleanup.
                  </PraxisText>
                )}
              </div>
            </PraxisSurface>
          </>
        )}
      </div>
    </StudioDialog>
  );
};
