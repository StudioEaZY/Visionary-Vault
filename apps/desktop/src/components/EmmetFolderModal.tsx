import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { ChevronDown, ChevronRight, Cpu, FolderPlus, FolderTree } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSurface,
  PraxisText,
  PraxisTextArea,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type EmmetNodeDto,
  type EmmetPreviewDto,
} from '../transport';
import { FolderGridPicker } from './FolderGridPicker';
import { StudioDialog } from './StudioDialog';

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  exprInput: {
    width: '100%',
    minHeight: '88px',
    flexShrink: 0,
    boxSizing: 'border-box',
    resize: 'vertical',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontMono,
    fontSize: '12.5px',
    lineHeight: 1.5,
    padding: '10px 12px',
    outline: 'none',
    ':focus': {
      borderColor: praxisVars.accentPrimary,
    },
  },
  treeBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    maxHeight: '220px',
    overflowY: 'auto',
  },
  nodeRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '12.5px',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  hintGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  aiToggle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    border: 'none',
    background: 'transparent',
    padding: 0,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
    fontFamily: praxisVars.fontUi,
    ':hover': {
      color: praxisVars.textPrimary,
    },
  },
});

const EMMET_PRESETS = [
  { label: 'Worlds>(SciFi+Fantasy)*2', expr: 'Worlds>(SciFi+Fantasy)*2' },
  { label: 'Shots>Shot$$*4>(Refs+Renders+Comp)', expr: 'Shots>Shot$$*4>(Refs+Renders+Comp)' },
  { label: 'UI>(Dark+Light)>(Icons+Components)', expr: 'UI>(Dark+Light)>(Icons+Components)' },
];

export const EmmetFolderModal: React.FC = () => {
  const open = useVaultStore((s) => s.emmetModalOpen);
  const emmetParentId = useVaultStore((s) => s.emmetParentId);
  const setOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const folders = useVaultStore((s) => s.folders);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const applyDelta = useVaultStore((s) => s.applyDelta);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const addToast = useVaultStore((s) => s.addToast);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [expr, setExpr] = useState('');
  const [parentId, setParentId] = useState<string>('');
  const [assignSelected, setAssignSelected] = useState(false);
  const [preview, setPreview] = useState<EmmetPreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setParentId(emmetParentId ?? '');
    setExpr('');
    setPreview(null);
    setError(null);
    setAiExpanded(false);
    setAssignSelected(false);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
  }, [open, emmetParentId]);

  useEffect(() => {
    if (!open) return;
    const trimmed = expr.trim();
    if (!trimmed) {
      setPreview(null);
      setError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void vaultTransport
        .query<EmmetPreviewDto>('folder.emmet_preview', { expr: trimmed })
        .then((res) => {
          setPreview(res);
          setError(null);
        })
        .catch((err) => {
          setPreview(null);
          setError(err instanceof Error ? err.message : String(err));
        });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, expr]);

  const handleAiEmmet = async () => {
    const requested = aiPrompt.trim();
    if (!requested) return;
    setAiBusy(true);
    try {
      const result = await vaultTransport.query<{ emmet?: string }>('ai.emmet_from_prompt', {
        prompt: requested,
      });
      if (!result.emmet) {
        throw new Error('AI returned no Emmet expression');
      }
      setExpr(result.emmet);
      setAiPrompt('');
      addToast('AI proposed a validated Emmet expression', 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleApply = async () => {
    const trimmed = expr.trim();
    if (!trimmed || error) return;
    setApplying(true);
    try {
      const outcome = await vaultTransport.dispatch<{ created_ids?: string[] }>(
        'folder.emmet_apply',
        {
          expr: trimmed,
          parent_id: parentId || null,
          assign_entry_ids: assignSelected ? selectedIds : [],
        },
      );
      await applyDelta(outcome.delta);
      await fetchWindow(0, true);
      const count = outcome.payload.created_ids?.length ?? preview?.analysis.total_count ?? 0;
      addToast(`Created/merged ${count} virtual folder node(s)`, 'success');
      setOpen(false);
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setApplying(false);
    }
  };

  const resolveFolderPath = (targetId: string): string => {
    if (!targetId) return 'Root';
    const walk = (nodes: typeof folders, prefix: string): string | null => {
      for (const n of nodes) {
        const cur = prefix ? `${prefix} / ${n.name}` : n.name;
        if (n.id === targetId) return cur;
        const found = walk(n.children, cur);
        if (found) return found;
      }
      return null;
    };
    return walk(folders, '') ?? targetId;
  };
  const targetParentPath = resolveFolderPath(parentId);

  const renderNodes = (nodes: EmmetNodeDto[], depth = 0): React.ReactNode =>
    nodes.map((node, i) => (
      <React.Fragment key={`${depth}-${i}-${node.name}`}>
        <div style={{ paddingLeft: `${depth * 14}px` }} {...stylex.props(styles.nodeRow)}>
          <FolderTree size={12} color={praxisVars.accentPrimary} />
          <span>{node.name}</span>
        </div>
        {node.children.length > 0 && renderNodes(node.children, depth + 1)}
      </React.Fragment>
    ));

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => setOpen(next)}
      title="Emmet Batch Virtual Folders"
      subtitle="Type nested folder hierarchies directly, or optionally expand the AI helper."
      width="min(620px, 92vw)"
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <PraxisText size="xs" color="secondary">
            Ctrl+Enter to create
          </PraxisText>
          <div style={{ display: 'flex', gap: 8 }}>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setOpen(false)} />
            <PraxisButton
              label={applying ? 'Applying...' : 'Create Hierarchy'}
              variant="primary"
              icon={<FolderPlus size={14} />}
              isDisabled={applying || !preview || !!error || preview.nodes.length === 0}
              onClick={() => void handleApply()}
            />
          </div>
        </div>
      }
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisText size="xs" color="secondary">
          Syntax: <code>&gt;</code> (child), <code>+</code> (sibling),{' '}
          <code>*N</code> (repeat), <code>$</code>/<code>$$</code> (index), and <code>(...)</code> grouping.
        </PraxisText>

        <textarea
          ref={inputRef}
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleApply();
            }
          }}
          placeholder="Example: Projects>Client_A>(Refs+Renders+Exports)"
          aria-label="Emmet folder expression"
          {...stylex.props(styles.exprInput)}
        />

        <div {...stylex.props(styles.hintGrid)}>
          {EMMET_PRESETS.map((p) => (
            <PraxisButton
              key={p.label}
              label={p.label}
              variant="ghost"
              onClick={() => {
                setExpr(p.expr);
                inputRef.current?.focus();
              }}
            />
          ))}
        </div>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button
              type="button"
              onClick={() => setAiExpanded((v) => !v)}
              {...stylex.props(styles.aiToggle)}
            >
              {aiExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Cpu size={13} />
              <span>Optional: Generate expression with AI</span>
            </button>
            {aiExpanded && (
              <>
                <div style={{ flexShrink: 0, minHeight: 68 }}>
                  <PraxisTextArea
                    value={aiPrompt}
                    onChange={setAiPrompt}
                    placeholder="e.g. Six scene folders, each with refs, renders, comps, and selects"
                    rows={2}
                    ariaLabel="Describe folder structure for AI"
                  />
                </div>
                <PraxisButton
                  label={aiBusy ? 'Generating...' : 'Generate Emmet with AI'}
                  variant="secondary"
                  icon={<Cpu size={12} />}
                  isDisabled={aiBusy || !aiPrompt.trim()}
                  onClick={() => void handleAiEmmet()}
                />
              </>
            )}
          </div>
        </PraxisSurface>

        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '7px 10px',
              marginBottom: 8,
              borderRadius: 8,
              border: `1px solid ${parentId ? praxisVars.accentPrimary : praxisVars.borderSubtle}`,
              background: parentId ? praxisVars.accentSoft : praxisVars.surfaceInset,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <FolderTree
                size={13}
                color={parentId ? praxisVars.accentPrimary : praxisVars.textMuted}
              />
              <PraxisText size="xs" weight="semibold">
                Target Parent:
              </PraxisText>
              <PraxisText size="xs" color={parentId ? 'primary' : 'secondary'} maxLines={1}>
                {targetParentPath}
              </PraxisText>
            </div>
            {parentId && (
              <PraxisButton
                label="Reset to Root"
                variant="ghost"
                onClick={() => setParentId('')}
              />
            )}
          </div>
          <PraxisText size="xs" color="secondary">
            Parent folder (searchable grid)
          </PraxisText>
          <FolderGridPicker
            folders={folders}
            selectedIds={parentId ? [parentId] : []}
            onChange={(ids) => setParentId(ids[0] ?? '')}
            includeRoot
            rootSelected={!parentId}
            onSelectRoot={() => setParentId('')}
            searchPlaceholder="Search parent folders..."
            maxHeight={160}
          />
        </div>

        {selectedIds.length > 0 && (
          <div {...stylex.props(sharedStyles.rowBetween)}>
            <PraxisText size="xs" color="secondary">
              Assign {selectedIds.length} selected asset(s) to created leaf folders
            </PraxisText>
            <PraxisButton
              label={assignSelected ? 'Assigned on Apply' : 'Assign Selected'}
              variant={assignSelected ? 'primary' : 'secondary'}
              onClick={() => setAssignSelected((v) => !v)}
            />
          </div>
        )}

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.treeBox)}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="xs" weight="semibold">
                Live Hierarchy Preview
              </PraxisText>
              {preview && (
                <div {...stylex.props(sharedStyles.rowCompact)}>
                  <PraxisBadge label={`${preview.analysis.new_count} New`} variant="success" />
                  {preview.analysis.existing_count > 0 && (
                    <PraxisBadge
                      label={`${preview.analysis.existing_count} Existing`}
                      variant="neutral"
                    />
                  )}
                </div>
              )}
            </div>
            {error ? (
              <PraxisBadge label={error} variant="error" />
            ) : preview && preview.nodes.length > 0 ? (
              renderNodes(preview.nodes)
            ) : (
              <PraxisText size="xs" color="secondary">
                Type an Emmet expression above to preview nodes.
              </PraxisText>
            )}
          </div>
        </PraxisSurface>
      </div>
    </StudioDialog>
  );
};
