import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Folder,
  FolderPlus,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSegmented,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import {
  vaultTransport,
  type EmmetNodeDto,
  type EmmetPreviewDto,
  type FolderTreeNodeDto,
} from '../transport';
import { FolderIcon } from '../folders/folderIcons';
import { StudioDialog } from './StudioDialog';

type ModalTab = 'manage' | 'create';

interface FlatFolder {
  id: string;
  name: string;
  path: string;
  node: FolderTreeNodeDto;
}

const EMMET_TEMPLATES: Array<{ label: string; expr: string }> = [
  { label: 'Client Kit', expr: 'Brand>(Logo+Palette+Typography+Mockups)' },
  { label: 'Shot List', expr: 'Scenes>Shot$$*4>(Ref+WIP+Final)' },
  { label: 'Quarterly', expr: '2026>Q$*4>(Briefs+Assets+Exports)' },
  { label: 'UI Study', expr: 'Flows>(Onboarding+Dashboard+Settings+Modals)' },
];

function flattenFolders(nodes: FolderTreeNodeDto[], prefix = ''): FlatFolder[] {
  const out: FlatFolder[] = [];
  for (const node of nodes) {
    const path = prefix ? `${prefix} > ${node.name}` : node.name;
    out.push({ id: node.id, name: node.name, path, node });
    out.push(...flattenFolders(node.children, path));
  }
  return out;
}

function matchesSearch(path: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return path.toLowerCase().includes(q);
}

function countSubfolders(node: FolderTreeNodeDto): number {
  let total = node.children.length;
  for (const child of node.children) total += countSubfolders(child);
  return total;
}

function folderSubtreeMatches(node: FolderTreeNodeDto, query: string, path: string): boolean {
  if (matchesSearch(path, query)) return true;
  return node.children.some((child) =>
    folderSubtreeMatches(child, query, `${path} > ${child.name}`),
  );
}

const styles = stylex.create({
  shell: {
    display: 'grid',
    gridTemplateColumns: '148px 1fr',
    gap: '14px',
    minHeight: '420px',
    maxHeight: '68vh',
    fontFamily: praxisVars.fontUi,
  },
  navRail: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: praxisVars.borderSubtle,
    paddingRight: '12px',
  },
  navBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    padding: '9px 10px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    textAlign: 'left',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: praxisVars.surfaceInset,
      color: praxisVars.textPrimary,
    },
  },
  navBtnActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
  },
  paneGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.35fr) minmax(210px, 0.9fr)',
    gap: '12px',
    minWidth: 0,
    minHeight: 0,
  },
  col: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    minWidth: 0,
    minHeight: 0,
  },
  card: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    minHeight: 0,
  },
  treeScroll: {
    flex: 1,
    minHeight: '200px',
    maxHeight: '320px',
    overflowY: 'auto',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '8px',
    backgroundColor: praxisVars.surfaceInset,
    padding: '6px',
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  treeRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 6px',
    borderRadius: '6px',
    cursor: 'pointer',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  treeRowActive: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  expandBtn: {
    border: 'none',
    background: 'transparent',
    color: praxisVars.textMuted,
    padding: 0,
    width: '16px',
    height: '16px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
  },
  chipWrap: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '5px',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '3px 7px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    color: praxisVars.textPrimary,
    fontSize: '11px',
    cursor: 'pointer',
  },
  exprArea: {
    width: '100%',
    minHeight: '94px',
    resize: 'vertical',
    boxSizing: 'border-box',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontMono,
    fontSize: '12.5px',
    lineHeight: 1.5,
    padding: '9px 11px',
    outline: 'none',
    ':focus': {
      borderColor: praxisVars.accentPrimary,
    },
  },
  breadcrumbBox: {
    padding: '6px 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    fontSize: '11px',
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontMono,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  previewRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    paddingBlock: '2px',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    width: '100%',
  },
});

const CollapsibleTree: React.FC<{
  nodes: FolderTreeNodeDto[];
  search: string;
  mode: 'checkbox' | 'single';
  selectedSet: Set<string>;
  activeId: string;
  expanded: Set<string>;
  countWithChildren: boolean;
  onToggleExpand: (id: string) => void;
  onToggleCheck?: (id: string) => void;
  onSelectSingle?: (id: string) => void;
}> = ({
  nodes,
  search,
  mode,
  selectedSet,
  activeId,
  expanded,
  countWithChildren,
  onToggleExpand,
  onToggleCheck,
  onSelectSingle,
}) => {
  const renderLevel = (list: FolderTreeNodeDto[], depth: number, prefix: string): React.ReactNode =>
    list.map((node) => {
      const path = prefix ? `${prefix} > ${node.name}` : node.name;
      if (search.trim() && !folderSubtreeMatches(node, search, path)) {
        return null;
      }
      const hasChildren = node.children.length > 0;
      const isOpen = search.trim() ? true : expanded.has(node.id);
      const isChecked = selectedSet.has(node.id);
      const isSingleActive = mode === 'single' && activeId === node.id;

      return (
        <React.Fragment key={node.id}>
          <div
            {...stylex.props(styles.treeRow, isSingleActive && styles.treeRowActive)}
            style={{ paddingLeft: 6 + depth * 15 }}
            onClick={() => {
              if (mode === 'single') onSelectSingle?.(node.id);
              else onToggleCheck?.(node.id);
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand(node.id);
                }}
                {...stylex.props(styles.expandBtn)}
              >
                {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
            ) : (
              <span style={{ width: 16, flexShrink: 0 }} />
            )}
            {mode === 'checkbox' && (
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggleCheck?.(node.id)}
                onClick={(e) => e.stopPropagation()}
                aria-label={`Select folder ${node.name}`}
              />
            )}
            <FolderIcon name={node.icon} size={13} color={node.color ?? undefined} />
            <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              <PraxisText size="xs" maxLines={1}>
                {node.name}
              </PraxisText>
            </div>
            <span
              title={
                countWithChildren
                  ? 'Assets in this folder and its subfolders'
                  : 'Subfolders inside this folder'
              }
            >
              <PraxisText type="code" size="xs" color="secondary" tabularNums>
                {countWithChildren ? node.count : countSubfolders(node)}
              </PraxisText>
            </span>
          </div>
          {hasChildren && isOpen && renderLevel(node.children, depth + 1, path)}
        </React.Fragment>
      );
    });

  return <>{renderLevel(nodes, 0, '')}</>;
};

function renderPreviewNodes(
  nodes: EmmetNodeDto[],
  existingPaths: Set<string>,
  parentPath: string,
  depth = 0,
): React.ReactNode {
  return nodes.map((node, idx) => {
    const full = parentPath ? `${parentPath}/${node.name.toLowerCase()}` : node.name.toLowerCase();
    const exists = existingPaths.has(full);
    return (
      <React.Fragment key={`${depth}-${idx}-${node.name}`}>
        <div {...stylex.props(styles.previewRow)} style={{ paddingLeft: depth * 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Folder size={12} color={praxisVars.accentPrimary} />
            <PraxisText size="xs" maxLines={1}>
              {node.name}
            </PraxisText>
          </div>
          <PraxisBadge label={exists ? 'Existing' : 'New'} variant={exists ? 'neutral' : 'success'} />
        </div>
        {node.children.length > 0 && renderPreviewNodes(node.children, existingPaths, full, depth + 1)}
      </React.Fragment>
    );
  });
}

export const ManageFoldersModal: React.FC = () => {
  const manageOpen = useVaultStore((s) => s.manageFoldersModalOpen);
  const emmetOpen = useVaultStore((s) => s.emmetModalOpen);
  const setManageOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const setEmmetOpen = useVaultStore((s) => s.setEmmetModalOpen);
  const defaultParentId = useVaultStore((s) => s.emmetParentId);
  const folders = useVaultStore((s) => s.folders);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const applyFolderAssignments = useVaultStore((s) => s.applyFolderAssignments);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const applyDelta = useVaultStore((s) => s.applyDelta);
  const fetchWindow = useVaultStore((s) => s.fetchWindow);
  const addToast = useVaultStore((s) => s.addToast);

  const isOpen = manageOpen || emmetOpen;
  const [tab, setTab] = useState<ModalTab>('manage');

  // Shared tree expansion state
  const [expandedManage, setExpandedManage] = useState<Set<string>>(new Set());
  const [expandedCreate, setExpandedCreate] = useState<Set<string>>(new Set());

  // Manage tab state
  const [manageQuery, setManageQuery] = useState('');
  const [countMode, setCountMode] = useState<'with_children' | 'direct'>('direct');
  const [selectedFolderSet, setSelectedFolderSet] = useState<Set<string>>(new Set());
  const [initialAssignments, setInitialAssignments] = useState<string[]>([]);
  const [aiSuggestions, setAiSuggestions] = useState<
    Array<{ folder_id: string | null; name: string; path?: string; is_new?: boolean }>
  >([]);
  const [aiSuggestBusy, setAiSuggestBusy] = useState(false);

  // Create tab state
  const [expr, setExpr] = useState('');
  const [parentId, setParentId] = useState('');
  const [createSearch, setCreateSearch] = useState('');
  const [assignOnCreate, setAssignOnCreate] = useState(false);
  const [preview, setPreview] = useState<EmmetPreviewDto | null>(null);
  const [emmetError, setEmmetError] = useState<string | null>(null);
  const [nlBusy, setNlBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const exprRef = useRef<HTMLTextAreaElement>(null);
  const loadSeq = useRef(0);

  const closeAll = () => {
    setManageOpen(false);
    setEmmetOpen(false);
  };

  const flat = useMemo(() => flattenFolders(folders), [folders]);
  const folderById = useMemo(() => new Map(flat.map((f) => [f.id, f])), [flat]);

  // Existing path set under selected parent for accurate New vs Existing badges in Create preview.
  const existingPathSet = useMemo(() => {
    const set = new Set<string>();
    const walk = (nodes: FolderTreeNodeDto[], prefix: string) => {
      for (const n of nodes) {
        const cur = prefix ? `${prefix}/${n.name.toLowerCase()}` : n.name.toLowerCase();
        set.add(cur);
        if (n.children.length > 0) walk(n.children, cur);
      }
    };
    if (!parentId) {
      walk(folders, '');
    } else {
      const target = folderById.get(parentId);
      if (target) walk(target.node.children, '');
    }
    return set;
  }, [folders, parentId, folderById]);

  useEffect(() => {
    if (!isOpen) return;
    setTab(emmetOpen && !manageOpen ? 'create' : 'manage');
    setManageQuery('');
    setCreateSearch('');
    setExpr('');
    setPreview(null);
    setEmmetError(null);
    setParentId(defaultParentId ?? '');
    setAssignOnCreate(selectedIds.length > 0 && emmetOpen);
    const cacheKey =
      selectedIds.length === 1 && selectedDetail
        ? `${selectedDetail.id}:${selectedDetail.modified_at}`
        : null;
    const cachedFolders = cacheKey
      ? useVaultStore.getState().aiFolderSuggestionsCache[cacheKey]
      : undefined;
    setAiSuggestions(cachedFolders ?? []);
    const topIds = new Set(folders.map((f) => f.id));
    setExpandedManage(topIds);
    setExpandedCreate(topIds);

    const seq = ++loadSeq.current;
    void (async () => {
      if (selectedIds.length === 0) {
        setInitialAssignments([]);
        setSelectedFolderSet(new Set());
        return;
      }
      try {
        const res = await vaultTransport.query<{
          assignments: Array<{ entry_id: number; folder_ids: string[] }>;
        }>('folder.batch_assignments', { entry_ids: selectedIds });
        const union = Array.from(new Set(res.assignments.flatMap((a) => a.folder_ids)));
        if (seq === loadSeq.current) {
          setInitialAssignments(union);
          setSelectedFolderSet(new Set(union));
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      }
    })();
  }, [isOpen, emmetOpen, manageOpen, defaultParentId, selectedIds, folders, addToast]);

  useEffect(() => {
    if (!isOpen || tab !== 'create') return;
    const trimmed = expr.trim();
    if (!trimmed) {
      setPreview(null);
      setEmmetError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void vaultTransport
        .query<EmmetPreviewDto>('folder.emmet_preview', { expr: trimmed })
        .then((res) => {
          setPreview(res);
          setEmmetError(null);
        })
        .catch((err) => {
          setPreview(null);
          setEmmetError(err instanceof Error ? err.message : String(err));
        });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [isOpen, tab, expr]);

  const toggleExpand = (which: 'manage' | 'create', id: string) => {
    const setter = which === 'manage' ? setExpandedManage : setExpandedCreate;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolderCheck = (id: string) => {
    setSelectedFolderSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSuggestFolders = async () => {
    if (selectedIds.length === 0) return;
    setAiSuggestBusy(true);
    try {
      const res = await aiSuggestFolders(selectedIds[0]);
      setAiSuggestions(res);
      const cacheKey =
        selectedIds.length === 1 && selectedDetail
          ? `${selectedDetail.id}:${selectedDetail.modified_at}`
          : null;
      if (cacheKey) {
        useVaultStore.getState().setAiFolderSuggestionsCache(cacheKey, res);
      }
    } finally {
      setAiSuggestBusy(false);
    }
  };

  const handleApplyAssignments = async () => {
    if (selectedIds.length === 0) {
      closeAll();
      return;
    }
    setBusy(true);
    try {
      const addFolderIds = Array.from(selectedFolderSet).filter(
        (id) => !initialAssignments.includes(id),
      );
      const removeFolderIds = initialAssignments.filter((id) => !selectedFolderSet.has(id));
      if (addFolderIds.length > 0 || removeFolderIds.length > 0) {
        await applyFolderAssignments(selectedIds, addFolderIds, removeFolderIds);
      }
      closeAll();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateEmmetWithAi = async () => {
    const prompt = expr.trim();
    if (!prompt) {
      addToast('Describe the folder structure you want first', 'info');
      return;
    }
    setNlBusy(true);
    setEmmetError(null);
    try {
      const res = await vaultTransport.query<{ emmet?: string }>('ai.emmet_from_prompt', {
        prompt,
      });
      if (!res.emmet) throw new Error('AI returned an empty Emmet expression');
      setExpr(res.emmet);
      addToast('Generated validated Emmet expression', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEmmetError(msg);
      addToast(msg, 'error');
    } finally {
      setNlBusy(false);
    }
  };

  const handleCreateApply = async () => {
    const trimmed = expr.trim();
    if (!trimmed || emmetError || !preview) return;
    setBusy(true);
    try {
      const outcome = await vaultTransport.dispatch<{ created_ids?: string[] }>(
        'folder.emmet_apply',
        {
          expr: trimmed,
          parent_id: parentId || null,
          assign_entry_ids: assignOnCreate ? selectedIds : [],
        },
      );
      await applyDelta(outcome.delta);
      await fetchWindow(0, true);
      const count = outcome.payload.created_ids?.length ?? preview.analysis.total_count;
      addToast(`Created/merged ${count} folder(s)`, 'success');
      closeAll();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const parentBreadcrumb = parentId
    ? `Vault > ${folderById.get(parentId)?.path ?? parentId}`
    : 'Vault (Root)';

  const selectionLabel =
    selectedIds.length === 0
      ? 'No items selected'
      : selectedIds.length === 1
        ? '1 item selected'
        : `${selectedIds.length} items selected`;

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={(next) => {
        if (!next) closeAll();
      }}
      title="Folders"
      subtitle={selectionLabel}
      width="min(820px, 95vw)"
      footer={
        tab === 'manage' ? (
          <div {...stylex.props(styles.footer)}>
            <PraxisText size="xs" color="secondary">
              {selectedFolderSet.size} folder{selectedFolderSet.size === 1 ? '' : 's'} selected
            </PraxisText>
            <div style={{ display: 'flex', gap: 8 }}>
              <PraxisButton
                label="Reset"
                variant="ghost"
                icon={<RotateCcw size={12} />}
                onClick={() => setSelectedFolderSet(new Set(initialAssignments))}
              />
              <PraxisButton
                label={selectedIds.length > 1 ? `Assign to ${selectedIds.length} items` : 'Assign to item'}
                variant="primary"
                isDisabled={busy || selectedIds.length === 0}
                onClick={() => void handleApplyAssignments()}
              />
            </div>
          </div>
        ) : (
          <div {...stylex.props(styles.footer)}>
            {selectedIds.length > 0 ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={assignOnCreate}
                  onChange={(e) => setAssignOnCreate(e.target.checked)}
                />
                <span>
                  Assign to selected {selectedIds.length === 1 ? 'item' : `${selectedIds.length} items`}
                </span>
              </label>
            ) : (
              <PraxisText size="xs" color="secondary">
                Ctrl+Enter to create
              </PraxisText>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <PraxisButton label="Cancel" variant="ghost" onClick={closeAll} />
              <PraxisButton
                label={
                  preview && preview.analysis.new_count > 0
                    ? `Create ${preview.analysis.new_count} folder${preview.analysis.new_count === 1 ? '' : 's'}`
                    : 'Create Folders'
                }
                variant="primary"
                icon={<FolderPlus size={13} />}
                isDisabled={busy || !preview || Boolean(emmetError) || preview.nodes.length === 0}
                onClick={() => void handleCreateApply()}
              />
            </div>
          </div>
        )
      }
    >
      <div {...stylex.props(styles.shell)}>
        <nav {...stylex.props(styles.navRail)} aria-label="Folder modal sections">
          <button
            type="button"
            onClick={() => setTab('manage')}
            {...stylex.props(styles.navBtn, tab === 'manage' && styles.navBtnActive)}
          >
            <Folder size={15} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <PraxisText size="xs" weight="semibold">
                Manage
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Assign folders
              </PraxisText>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setTab('create')}
            {...stylex.props(styles.navBtn, tab === 'create' && styles.navBtnActive)}
          >
            <FolderPlus size={15} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <PraxisText size="xs" weight="semibold">
                Create
              </PraxisText>
              <PraxisText size="xs" color="secondary">
                Build structure
              </PraxisText>
            </div>
          </button>
        </nav>

        {tab === 'manage' ? (
          <div {...stylex.props(styles.paneGrid)}>
            <div {...stylex.props(styles.col)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ flex: 1 }}>
                  <PraxisTextInput
                    type="search"
                    value={manageQuery}
                    onChange={setManageQuery}
                    placeholder="Search folders..."
                    ariaLabel="Search folders"
                  />
                </div>
                <PraxisSegmented<'with_children' | 'direct'>
                  ariaLabel="Folder counter mode"
                  value={countMode}
                  onChange={setCountMode}
                  options={[
                    { value: 'direct', label: 'Folders only' },
                    { value: 'with_children', label: 'Assets' },
                  ]}
                />
              </div>
              <div {...stylex.props(styles.treeScroll)}>
                {folders.length === 0 ? (
                  <PraxisText size="xs" color="secondary">
                    No folders yet. Switch to Create to build your folder tree.
                  </PraxisText>
                ) : (
                  <CollapsibleTree
                    nodes={folders}
                    search={manageQuery}
                    mode="checkbox"
                    selectedSet={selectedFolderSet}
                    activeId=""
                    expanded={expandedManage}
                    countWithChildren={countMode === 'with_children'}
                    onToggleExpand={(id) => toggleExpand('manage', id)}
                    onToggleCheck={toggleFolderCheck}
                  />
                )}
              </div>
            </div>

            <div {...stylex.props(styles.col)}>
              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Selection
                </PraxisText>
                {selectedIds.length === 1 && selectedDetail ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <img
                      src={vaultTransport.resolveThumbUrl(selectedDetail.id, '')}
                      alt={selectedDetail.title}
                      style={{
                        width: 44,
                        height: 44,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: `1px solid ${praxisVars.borderSubtle}`,
                        backgroundColor: praxisVars.surfacePanel,
                      }}
                    />
                    <div style={{ minWidth: 0 }}>
                      <PraxisText size="xs" weight="semibold" maxLines={1}>
                        {selectedDetail.title}
                      </PraxisText>
                      <PraxisText type="code" size="xs" color="secondary">
                        {selectedDetail.ext.toUpperCase()}
                      </PraxisText>
                    </div>
                  </div>
                ) : (
                  <PraxisText size="xs" color="secondary">
                    {selectionLabel}
                  </PraxisText>
                )}
              </div>

              <div {...stylex.props(styles.card)}>
                <PraxisText size="xs" weight="semibold">
                  Assigning ({selectedFolderSet.size})
                </PraxisText>
                <div {...stylex.props(styles.chipWrap)}>
                  {selectedFolderSet.size === 0 ? (
                    <PraxisText size="xs" color="secondary">
                      None selected
                    </PraxisText>
                  ) : (
                    Array.from(selectedFolderSet).map((fid) => (
                      <button
                        key={fid}
                        type="button"
                        onClick={() => toggleFolderCheck(fid)}
                        {...stylex.props(styles.chip)}
                      >
                        <Folder size={10} />
                        <span>{folderById.get(fid)?.name ?? fid}</span>
                        <X size={10} />
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div {...stylex.props(styles.card)}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Cpu size={12} />
                    <PraxisText size="xs" weight="semibold">
                      Suggested
                    </PraxisText>
                  </div>
                  <PraxisButton
                    label={aiSuggestBusy ? 'Thinking...' : 'Suggest'}
                    variant="ghost"
                    isDisabled={aiSuggestBusy || selectedIds.length === 0}
                    onClick={() => void handleSuggestFolders()}
                  />
                </div>
                <div {...stylex.props(styles.chipWrap)}>
                  {aiSuggestions.length === 0 ? (
                    <PraxisText size="xs" color="secondary">
                      Run Suggest for AI folder recommendations.
                    </PraxisText>
                  ) : (
                    aiSuggestions.map((s, idx) => (
                      <button
                        key={s.folder_id ?? `new-${s.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          if (s.folder_id) {
                            setSelectedFolderSet((prev) => new Set(prev).add(s.folder_id!));
                          } else {
                            setExpr((prev) => (prev.trim() ? `${prev.trim()}+${s.name}` : s.name));
                            setTab('create');
                            setAssignOnCreate(true);
                          }
                        }}
                        {...stylex.props(styles.chip)}
                        title={s.folder_id ? 'Existing folder' : 'New folder (opens Create tab)'}
                      >
                        <Folder size={10} />
                        <span>{s.folder_id ? s.name : `+ ${s.name}`}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div {...stylex.props(styles.paneGrid)}>
            <div {...stylex.props(styles.col)}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">
                    Folder structure
                  </PraxisText>
                  <PraxisBadge label="Emmet" variant="info" />
                </div>
                <PraxisButton
                  label={nlBusy ? 'Generating...' : 'Generate with AI'}
                  variant="secondary"
                  icon={<Cpu size={12} />}
                  isDisabled={nlBusy || !expr.trim()}
                  onClick={() => void handleGenerateEmmetWithAi()}
                />
              </div>

              <textarea
                ref={exprRef}
                value={expr}
                onChange={(e) => setExpr(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateApply();
                  }
                }}
                placeholder="Flows>(Onboarding+Dashboard+Settings+Modals)"
                aria-label="Emmet folder structure expression"
                {...stylex.props(styles.exprArea)}
              />

              <PraxisText size="xs" color="secondary">
                Syntax: <code>&gt;</code> (child), <code>+</code> (sibling), <code>*N</code>{' '}
                (repeat), <code>$</code>/<code>$$</code> (index), and <code>(...)</code> grouping.
              </PraxisText>

              <div {...stylex.props(styles.chipWrap)}>
                {EMMET_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => {
                      setExpr(tpl.expr);
                      exprRef.current?.focus();
                    }}
                    {...stylex.props(styles.chip)}
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>

              <div {...stylex.props(styles.card)} style={{ flex: 1, overflowY: 'auto' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <PraxisText size="xs" weight="semibold">
                    Preview
                  </PraxisText>
                  {preview && (
                    <div style={{ display: 'flex', gap: 4 }}>
                      <PraxisBadge label={`${preview.analysis.total_count} total`} variant="neutral" />
                      <PraxisBadge label={`${preview.analysis.new_count} new`} variant="success" />
                      <PraxisBadge label={`${preview.analysis.existing_count} existing`} variant="warning" />
                    </div>
                  )}
                </div>
                {emmetError ? (
                  <PraxisText size="xs" color="secondary">
                    {emmetError}
                  </PraxisText>
                ) : preview && preview.nodes.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {renderPreviewNodes(preview.nodes, existingPathSet, '')}
                  </div>
                ) : (
                  <PraxisText size="xs" color="secondary">
                    Enter an Emmet expression or natural language prompt above.
                  </PraxisText>
                )}
              </div>
            </div>

            <div {...stylex.props(styles.col)}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <PraxisText size="xs" weight="semibold">
                  Create Under
                </PraxisText>
                {parentId && (
                  <PraxisButton label="Root" variant="ghost" onClick={() => setParentId('')} />
                )}
              </div>
              <div {...stylex.props(styles.breadcrumbBox)} title={parentBreadcrumb}>
                {parentBreadcrumb}
              </div>
              <PraxisTextInput
                type="search"
                value={createSearch}
                onChange={setCreateSearch}
                placeholder="Search parent folders..."
                ariaLabel="Search parent folders"
              />
              <div {...stylex.props(styles.treeScroll)}>
                <div
                  {...stylex.props(styles.treeRow, parentId === '' && styles.treeRowActive)}
                  onClick={() => setParentId('')}
                >
                  <span style={{ width: 16 }} />
                  <Folder size={13} color={praxisVars.accentPrimary} />
                  <PraxisText size="xs" weight="semibold">
                    Vault (Root)
                  </PraxisText>
                </div>
                <CollapsibleTree
                  nodes={folders}
                  search={createSearch}
                  mode="single"
                  selectedSet={new Set()}
                  activeId={parentId}
                  expanded={expandedCreate}
                  countWithChildren={countMode === 'with_children'}
                  onToggleExpand={(id) => toggleExpand('create', id)}
                  onSelectSingle={(id) => setParentId(id)}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </StudioDialog>
  );
};
