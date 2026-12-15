import React, { useEffect, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Cpu, FolderPlus, FolderTree } from 'lucide-react';
import {
  PraxisAdaptiveDialog,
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

const styles = stylex.create({
  bodyCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    maxHeight: '72vh',
    overflowY: 'auto',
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
});

const EMMET_PRESETS = [
  { label: 'Worlds>(SciFi+Fantasy)*2', expr: 'Worlds>(SciFi+Fantasy)*2' },
  { label: 'Shots>Shot$$*4>(Refs+Renders+Comp)', expr: 'Shots>Shot$$*4>(Refs+Renders+Comp)' },
  { label: 'UI>(Dark+Light)>(Icons+Components)', expr: 'UI>(Dark+Light)>(Icons+Components)' },
];

export const EmmetFolderModal: React.FC = () => {
  const open = useVaultStore((s) => s.emmetModalOpen);
  const setOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const folders = useVaultStore((s) => s.folders);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const applyDelta = useVaultStore((s) => s.applyDelta);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const addToast = useVaultStore((s) => s.addToast);

  const [expr, setExpr] = useState('Worlds>(SciFi+Fantasy)*2');
  const [parentId, setParentId] = useState<string>('');
  const [assignSelected, setAssignSelected] = useState(false);
  const [preview, setPreview] = useState<EmmetPreviewDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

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
    <PraxisAdaptiveDialog
      isOpen={open}
      onOpenChange={setOpen}
      title="Emmet Batch Virtual Folders"
    >
      <div {...stylex.props(styles.bodyCol)}>
        <PraxisText size="xs" color="secondary">
          Create nested hierarchies cleanly using <code>&gt;</code> (child), <code>+</code> (sibling),{' '}
          <code>*N</code> (repeat), <code>$</code>/<code>$$</code> (index), and <code>(...)</code> grouping.
        </PraxisText>

        <PraxisTextArea
          value={expr}
          onChange={setExpr}
          placeholder="Worlds>(SciFi+Fantasy)*2"
          rows={3}
          ariaLabel="Emmet folder expression"
        />

        <div {...stylex.props(styles.hintGrid)}>
          {EMMET_PRESETS.map((p) => (
            <PraxisButton
              key={p.label}
              label={p.label}
              variant="ghost"
              onClick={() => setExpr(p.expr)}
            />
          ))}
        </div>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <PraxisText size="xs" weight="semibold">
              Describe folders with AI
            </PraxisText>
            <PraxisTextArea
              value={aiPrompt}
              onChange={setAiPrompt}
              placeholder="e.g. Six scene folders, each with refs, renders, comps, and selects"
              rows={2}
              ariaLabel="Describe folder structure for AI"
            />
            <PraxisButton
              label={aiBusy ? 'Generating...' : 'Generate Emmet with AI'}
              variant="secondary"
              icon={<Cpu size={12} />}
              isDisabled={aiBusy || !aiPrompt.trim()}
              onClick={() => void handleAiEmmet()}
            />
            <PraxisText size="2xs" color="secondary">
              The AI must return only an Emmet expression. The live preview validates it before
              anything is created.
            </PraxisText>
          </div>
        </PraxisSurface>

        <div>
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
            maxHeight={170}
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
                Enter an expression to preview nodes.
              </PraxisText>
            )}
          </div>
        </PraxisSurface>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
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
    </PraxisAdaptiveDialog>
  );
};
