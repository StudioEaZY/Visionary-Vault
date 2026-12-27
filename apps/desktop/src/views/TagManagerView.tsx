import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronDown,
  ChevronRight,
  FolderKanban,
  GitMerge,
  Layers,
  Link2,
  Palette,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from '../components/StudioDialog';
import {
  VaultContextMenu,
  type VaultMenuItem,
  type VaultQuickAction,
} from '../components/VaultContextMenu';
import { useVaultStore } from '../store/vaultStore';
import { isTauriRuntime, startPointerDrag } from '../dnd/dragDrop';
import { sharedStyles } from '../styles/shared';
import type { TagDetailDto } from '../transport';

const styles = stylex.create({
  root: {
    display: 'flex',
    height: '100%',
    minHeight: 0,
    fontFamily: praxisVars.fontUi,
    color: praxisVars.textPrimary,
  },
  leftRail: {
    width: '216px',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '10px',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    overflowY: 'auto',
  },
  railHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingInline: '4px',
    paddingBottom: '4px',
  },
  railTitle: {
    fontSize: '10.5px',
    fontWeight: 700,
    letterSpacing: '0.07em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
  },
  colRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '7px 9px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
      color: praxisVars.textPrimary,
    },
  },
  colRowActive: {
    backgroundColor: praxisVars.accentSoft,
    borderColor: praxisVars.accentPrimary,
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  colRowDrop: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  mainPane: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 14px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    flexWrap: 'wrap',
  },
  toolsPanel: {
    padding: '10px 14px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: '10px',
  },
  scrollGrid: {
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
    padding: '12px 16px 28px',
    display: 'flex',
    flexDirection: 'column',
    gap: '18px',
  },
  alphaHeader: {
    position: 'sticky',
    top: '-12px',
    zIndex: 6,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 0',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceCanvas,
  },
  alphaLetter: {
    fontSize: '14px',
    fontWeight: 700,
    color: '#eab308',
  },
  alphaCount: {
    fontSize: '10px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
  },
  pillsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
    gap: '8px',
    paddingTop: '10px',
  },
  tagPill: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    height: '32px',
    paddingInline: '11px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textPrimary,
    fontSize: '12.5px',
    cursor: 'pointer',
    userSelect: 'none',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
    },
  },
  tagPillSelected: {
    borderColor: praxisVars.accentPrimary,
    backgroundColor: praxisVars.accentSoft,
  },
  dot: {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    flexShrink: 0,
  },
  inlineEdit: {
    width: '100%',
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '12.5px',
    fontFamily: praxisVars.fontUi,
  },
  batchBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '8px 14px',
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: 'rgba(59, 130, 246, 0.3)',
  },
});

const GROUP_COLORS = ['#38bdf8', '#22c55e', '#a855f7', '#eab308', '#f97316', '#ec4899'];

function bucketForTagName(name: string): string {
  const ch = (name.trim()[0] ?? '#').toUpperCase();
  if (/[0-9]/.test(ch)) return 'Numbers';
  if (/[A-Z]/.test(ch)) return ch;
  return '#';
}

export const TagManagerView: React.FC = () => {
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const createTag = useVaultStore((s) => s.createTag);
  const updateTag = useVaultStore((s) => s.updateTag);
  const deleteTag = useVaultStore((s) => s.deleteTag);
  const batchDeleteTags = useVaultStore((s) => s.batchDeleteTags);
  const mergeTags = useVaultStore((s) => s.mergeTags);
  const linkTagParent = useVaultStore((s) => s.linkTagParent);
  const createTagGroup = useVaultStore((s) => s.createTagGroup);
  const updateTagGroup = useVaultStore((s) => s.updateTagGroup);
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const setView = useVaultStore((s) => s.setView);

  const [selectedCollections, setSelectedCollections] = useState<string[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [lastClickedId, setLastClickedId] = useState<number | null>(null);
  const [filterText, setFilterText] = useState('');
  const [showTools, setShowTools] = useState(false);
  const [dropTargetCol, setDropTargetCol] = useState<string | null>(null);

  const [newTagName, setNewTagName] = useState('');
  const [newTagGroupId, setNewTagGroupId] = useState('');
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState('#38bdf8');
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [childTagId, setChildTagId] = useState('');
  const [parentTagId, setParentTagId] = useState('');

  const [inlineRenameId, setInlineRenameId] = useState<number | null>(null);
  const [inlineRenameVal, setInlineRenameVal] = useState('');

  const [editingTag, setEditingTag] = useState<TagDetailDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editAliases, setEditAliases] = useState('');
  const [editingGroup, setEditingGroup] = useState<{ id: string; name: string; color: string } | null>(null);

  const [tagCtxMenu, setTagCtxMenu] = useState<{ x: number; y: number; tag: TagDetailDto } | null>(null);
  const [grpCtxMenu, setGrpCtxMenu] = useState<{ x: number; y: number; groupId: string } | null>(null);

  const groupMap = useMemo(() => new Map(tagGroups.map((g) => [g.id, g])), [tagGroups]);

  const filteredTags = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return tags.filter((t) => {
      if (selectedCollections.length > 0) {
        const match = selectedCollections.some((col) =>
          col === '__uncategorized__' ? !t.group_id : t.group_id === col,
        );
        if (!match) return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.aliases.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [tags, selectedCollections, filterText]);

  const sortedFlatTags = useMemo(
    () => [...filteredTags].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [filteredTags],
  );

  const sections = useMemo(() => {
    const map = new Map<string, TagDetailDto[]>();
    for (const t of sortedFlatTags) {
      const key = bucketForTagName(t.name);
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    const orderedKeys = Array.from(map.keys()).sort((a, b) => {
      if (a === 'Numbers') return -1;
      if (b === 'Numbers') return 1;
      if (a === '#') return 1;
      if (b === '#') return -1;
      return a.localeCompare(b);
    });
    return orderedKeys.map((k) => ({ key: k, items: map.get(k)! }));
  }, [sortedFlatTags]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedTagIds(sortedFlatTags.map((t) => t.id));
      } else if (e.key === 'Escape') {
        setSelectedTagIds([]);
        setInlineRenameId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sortedFlatTags]);

  const selectedSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);
  const uncategorizedCount = useMemo(() => tags.filter((t) => !t.group_id).length, [tags]);

  const handleTagClick = (t: TagDetailDto, e: React.MouseEvent) => {
    if (inlineRenameId === t.id) return;
    if (e.shiftKey && lastClickedId !== null) {
      const a = sortedFlatTags.findIndex((x) => x.id === lastClickedId);
      const b = sortedFlatTags.findIndex((x) => x.id === t.id);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const range = sortedFlatTags.slice(lo, hi + 1).map((x) => x.id);
        setSelectedTagIds(Array.from(new Set([...selectedTagIds, ...range])));
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedTagIds((prev) =>
        prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id],
      );
      setLastClickedId(t.id);
      return;
    }
    setSelectedTagIds([t.id]);
    setLastClickedId(t.id);
  };

  const handleDropOnCollection = async (groupId: string | null, raw: string) => {
    try {
      const ids = JSON.parse(raw) as number[];
      if (Array.isArray(ids)) {
        for (const id of ids) {
          await updateTag(id, { group_id: groupId });
        }
      }
    } catch {
      // Ignore invalid drag payload
    } finally {
      setDropTargetCol(null);
    }
  };

  const tagMenuQuickActions = useMemo<VaultQuickAction[]>(() => {
    if (!tagCtxMenu) return [];
    const targetIds = selectedSet.has(tagCtxMenu.tag.id)
      ? selectedTagIds
      : [tagCtxMenu.tag.id];
    return [
      {
        id: 'filter-gallery',
        label: 'Filter Gallery',
        icon: <Search size={14} />,
        onClick: () => {
          void updateFilters({ tags: [tagCtxMenu.tag.name] });
          void setView('all');
        },
      },
      {
        id: 'edit-tag',
        label: 'Edit Name & Aliases',
        icon: <Pencil size={14} />,
        onClick: () => {
          setEditingTag(tagCtxMenu.tag);
          setEditName(tagCtxMenu.tag.name);
          setEditAliases(tagCtxMenu.tag.aliases.join(', '));
        },
      },
      {
        id: 'delete-tag',
        label: `Delete ${targetIds.length} Tag(s)`,
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => {
          if (targetIds.length > 1) void batchDeleteTags(targetIds);
          else void deleteTag(tagCtxMenu.tag.id);
        },
      },
    ];
  }, [tagCtxMenu, selectedSet, selectedTagIds, updateFilters, setView, batchDeleteTags, deleteTag]);

  const tagMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!tagCtxMenu) return [];
    const targetIds = selectedSet.has(tagCtxMenu.tag.id)
      ? selectedTagIds
      : [tagCtxMenu.tag.id];
    const moveSubitems: VaultMenuItem[] = [
      {
        id: 'grp-none',
        label: 'Uncategorized',
        onClick: () => {
          void Promise.all(targetIds.map((id) => updateTag(id, { group_id: null })));
        },
      },
      ...tagGroups.map((g) => ({
        id: `grp-${g.id}`,
        label: g.name,
        icon: <span style={{ width: 8, height: 8, borderRadius: 99, backgroundColor: g.color }} />,
        onClick: () => {
          void Promise.all(targetIds.map((id) => updateTag(id, { group_id: g.id })));
        },
      })),
    ];

    return [
      {
        id: 'filter',
        label: `Filter Gallery by "${tagCtxMenu.tag.name}"`,
        icon: <Search size={13} />,
        onClick: () => {
          void updateFilters({ tags: [tagCtxMenu.tag.name] });
          void setView('all');
        },
      },
      {
        id: 'edit',
        label: 'Edit Tag & Aliases...',
        icon: <Pencil size={13} />,
        onClick: () => {
          setEditingTag(tagCtxMenu.tag);
          setEditName(tagCtxMenu.tag.name);
          setEditAliases(tagCtxMenu.tag.aliases.join(', '));
        },
      },
      {
        id: 'move-grp',
        label: `Move ${targetIds.length} to Collection`,
        icon: <FolderKanban size={13} />,
        subitems: moveSubitems,
      },
      { kind: 'separator', id: 'sep-tag' },
      {
        id: 'del',
        label: `Delete ${targetIds.length > 1 ? `${targetIds.length} Tags` : 'Tag'}`,
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () => {
          if (targetIds.length > 1) void batchDeleteTags(targetIds);
          else void deleteTag(tagCtxMenu.tag.id);
        },
      },
    ];
  }, [tagCtxMenu, selectedSet, selectedTagIds, tagGroups, updateTag, updateFilters, setView, batchDeleteTags, deleteTag]);

  const groupMenuItems = useMemo<VaultMenuItem[]>(() => {
    if (!grpCtxMenu) return [];
    const grp = groupMap.get(grpCtxMenu.groupId);
    if (!grp) return [];
    return [
      {
        id: 'rename-grp',
        label: 'Edit Collection Name & Color...',
        icon: <Palette size={13} />,
        onClick: () => setEditingGroup({ id: grp.id, name: grp.name, color: grp.color }),
      },
      {
        id: 'recolor',
        label: 'Quick Color',
        icon: <Palette size={13} />,
        subitems: GROUP_COLORS.map((c) => ({
          id: `c-${c}`,
          label: c,
          icon: <span style={{ width: 9, height: 9, borderRadius: 99, backgroundColor: c }} />,
          onClick: () => void updateTagGroup(grp.id, { color: c }),
        })),
      },
    ];
  }, [grpCtxMenu, groupMap, updateTagGroup]);

  const groupOptions = [
    { value: '', label: 'Ungrouped' },
    ...tagGroups.map((g) => ({ value: g.id, label: g.name })),
  ];
  const tagOptions = [
    { value: '', label: 'Select tag...' },
    ...tags.map((t) => ({ value: String(t.id), label: `${t.name} (${t.count})` })),
  ];

  return (
    <div {...stylex.props(styles.root)}>
      <aside {...stylex.props(styles.leftRail)} aria-label="Tag collections">
        <div {...stylex.props(styles.railHeader)}>
          <span {...stylex.props(styles.railTitle)}>Collections</span>
          <PraxisBadge label={`${tagGroups.length}`} variant="neutral" />
        </div>

        <button
          type="button"
          onClick={() => setSelectedCollections([])}
          {...stylex.props(styles.colRow, selectedCollections.length === 0 && styles.colRowActive)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Layers size={13} />
            <span>All Tags</span>
          </span>
          <span style={{ fontSize: 11, opacity: 0.7 }}>{tags.length}</span>
        </button>

        <button
          type="button"
          data-vvault-drop="tag-group"
          data-vvault-drop-id="__uncategorized__"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('application/x-vvault-tags')) {
              e.preventDefault();
              setDropTargetCol('__uncategorized__');
            }
          }}
          onDragLeave={() => setDropTargetCol(null)}
          onDrop={(e) => {
            e.preventDefault();
            void handleDropOnCollection(null, e.dataTransfer.getData('application/x-vvault-tags'));
          }}
          onClick={(e) =>
            setSelectedCollections((prev) =>
              e.ctrlKey || e.metaKey
                ? prev.includes('__uncategorized__')
                  ? prev.filter((x) => x !== '__uncategorized__')
                  : [...prev, '__uncategorized__']
                : ['__uncategorized__'],
            )
          }
          {...stylex.props(
            styles.colRow,
            selectedCollections.includes('__uncategorized__') && styles.colRowActive,
            dropTargetCol === '__uncategorized__' && styles.colRowDrop,
          )}
        >
          <span>Uncategorized</span>
          <span style={{ fontSize: 11, opacity: 0.7 }}>{uncategorizedCount}</span>
        </button>

        {tagGroups.map((grp) => {
          const count = tags.filter((t) => t.group_id === grp.id).length;
          const active = selectedCollections.includes(grp.id);
          return (
            <button
              key={grp.id}
              type="button"
              data-vvault-drop="tag-group"
              data-vvault-drop-id={grp.id}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('application/x-vvault-tags')) {
                  e.preventDefault();
                  setDropTargetCol(grp.id);
                }
              }}
              onDragLeave={() => setDropTargetCol(null)}
              onDrop={(e) => {
                e.preventDefault();
                void handleDropOnCollection(
                  grp.id,
                  e.dataTransfer.getData('application/x-vvault-tags'),
                );
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setGrpCtxMenu({ x: e.clientX, y: e.clientY, groupId: grp.id });
              }}
              onClick={(e) =>
                setSelectedCollections((prev) =>
                  e.ctrlKey || e.metaKey
                    ? prev.includes(grp.id)
                      ? prev.filter((x) => x !== grp.id)
                      : [...prev, grp.id]
                    : [grp.id],
                )
              }
              {...stylex.props(
                styles.colRow,
                active && styles.colRowActive,
                dropTargetCol === grp.id && styles.colRowDrop,
              )}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span
                  {...stylex.props(styles.dot)}
                  style={{ backgroundColor: grp.color || '#38bdf8' }}
                />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {grp.name}
                </span>
              </span>
              <span style={{ fontSize: 11, opacity: 0.7 }}>{count}</span>
            </button>
          );
        })}

        <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${praxisVars.borderSubtle}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input
              type="color"
              value={newGroupColor}
              onChange={(e) => setNewGroupColor(e.target.value)}
              aria-label="New group color"
              style={{ width: 26, height: 24, border: 'none', background: 'transparent', padding: 0 }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <PraxisTextInput
                value={newGroupName}
                onChange={setNewGroupName}
                onEnter={() => {
                  if (newGroupName.trim()) {
                    void createTagGroup(newGroupName.trim(), newGroupColor);
                    setNewGroupName('');
                  }
                }}
                placeholder="New group..."
                ariaLabel="New collection name"
              />
            </div>
          </div>
          <PraxisButton
            label="Add Collection"
            variant="secondary"
            icon={<Plus size={12} />}
            isDisabled={!newGroupName.trim()}
            onClick={() => {
              void createTagGroup(newGroupName.trim(), newGroupColor);
              setNewGroupName('');
            }}
          />
        </div>
      </aside>

      <div {...stylex.props(styles.mainPane)}>
        <div {...stylex.props(styles.topBar)}>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisText size="sm" weight="semibold">
              {filteredTags.length} Tags
            </PraxisText>
            <PraxisButton
              label="New Tag"
              variant="primary"
              icon={<Plus size={12} />}
              onClick={() => setQuickCreateOpen((v) => !v)}
            />
            <PraxisButton
              label="Taxonomy Tools"
              variant="ghost"
              icon={showTools ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              onClick={() => setShowTools((v) => !v)}
            />
          </div>
          <div {...stylex.props(sharedStyles.rowCompact)}>
            {quickCreateOpen && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ width: 170 }}>
                  <PraxisTextInput
                    value={newTagName}
                    onChange={setNewTagName}
                    onEnter={() => {
                      const clean = newTagName.trim();
                      if (clean) {
                        void createTag(clean, newTagGroupId || selectedCollections[0]?.replace('__uncategorized__', '') || null, null);
                        setNewTagName('');
                      }
                    }}
                    placeholder="Tag name + Enter..."
                    ariaLabel="Quick create tag name"
                  />
                </div>
                <PraxisSelect
                  size="sm"
                  ariaLabel="Quick create tag group"
                  value={newTagGroupId}
                  options={groupOptions}
                  onChange={setNewTagGroupId}
                />
                <PraxisButton
                  label="Add"
                  variant="secondary"
                  isDisabled={!newTagName.trim()}
                  onClick={() => {
                    const clean = newTagName.trim();
                    if (clean) {
                      void createTag(clean, newTagGroupId || selectedCollections[0]?.replace('__uncategorized__', '') || null, null);
                      setNewTagName('');
                    }
                  }}
                />
              </div>
            )}
            <div style={{ width: 220 }}>
              <PraxisTextInput
                type="search"
                value={filterText}
                onChange={setFilterText}
                placeholder="Filter tags or aliases..."
                ariaLabel="Filter tags"
              />
            </div>
          </div>
        </div>

        {selectedTagIds.length > 0 && (
          <div {...stylex.props(styles.batchBar)}>
            <PraxisText size="xs" weight="semibold">
              {selectedTagIds.length} tag{selectedTagIds.length > 1 ? 's' : ''} selected
            </PraxisText>
            <div {...stylex.props(sharedStyles.rowCompact)}>
              {tagGroups.length > 0 && (
                <PraxisSelect
                  size="sm"
                  ariaLabel="Batch assign collection"
                  value=""
                  options={[{ value: '', label: 'Move to Collection...' }, ...groupOptions.slice(1)]}
                  onChange={(gid) => {
                    if (!gid) return;
                    void Promise.all(selectedTagIds.map((id) => updateTag(id, { group_id: gid })));
                  }}
                />
              )}
              <PraxisButton
                label="Delete Selected"
                variant="secondary"
                icon={<Trash2 size={12} />}
                onClick={() => {
                  void batchDeleteTags(selectedTagIds);
                  setSelectedTagIds([]);
                }}
              />
              <PraxisButton label="Clear" variant="ghost" onClick={() => setSelectedTagIds([])} />
            </div>
          </div>
        )}

        {showTools && (
          <div {...stylex.props(styles.toolsPanel)}>
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisText size="xs" weight="semibold">
                  Create Tag
                </PraxisText>
                <div style={{ display: 'flex', gap: 6 }}>
                  <div style={{ flex: 1 }}>
                    <PraxisTextInput
                      value={newTagName}
                      onChange={setNewTagName}
                      onEnter={() => {
                        if (newTagName.trim()) {
                          void createTag(newTagName.trim(), newTagGroupId || null, null);
                          setNewTagName('');
                        }
                      }}
                      placeholder="New tag..."
                      ariaLabel="New tag name"
                    />
                  </div>
                  <PraxisSelect
                    size="sm"
                    ariaLabel="Tag group"
                    value={newTagGroupId}
                    options={groupOptions}
                    onChange={setNewTagGroupId}
                  />
                  <PraxisButton
                    label="Add"
                    variant="primary"
                    isDisabled={!newTagName.trim()}
                    onClick={() => {
                      void createTag(newTagName.trim(), newTagGroupId || null, null);
                      setNewTagName('');
                    }}
                  />
                </div>
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisText size="xs" weight="semibold">
                  Parent Inheritance
                </PraxisText>
                <div style={{ display: 'flex', gap: 6 }}>
                  <PraxisSelect
                    size="sm"
                    ariaLabel="Child tag"
                    value={childTagId}
                    options={tagOptions}
                    onChange={setChildTagId}
                    fullWidth
                  />
                  <PraxisSelect
                    size="sm"
                    ariaLabel="Parent tag"
                    value={parentTagId}
                    options={tagOptions}
                    onChange={setParentTagId}
                    fullWidth
                  />
                  <PraxisButton
                    label="Link"
                    variant="secondary"
                    icon={<Link2 size={12} />}
                    isDisabled={!childTagId || !parentTagId || childTagId === parentTagId}
                    onClick={() => void linkTagParent(Number(childTagId), Number(parentTagId))}
                  />
                </div>
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisText size="xs" weight="semibold">
                  Merge Duplicate Tags
                </PraxisText>
                <div style={{ display: 'flex', gap: 6 }}>
                  <PraxisSelect
                    size="sm"
                    ariaLabel="Source tag"
                    value={mergeSource}
                    options={tagOptions}
                    onChange={setMergeSource}
                    fullWidth
                  />
                  <PraxisSelect
                    size="sm"
                    ariaLabel="Target tag"
                    value={mergeTarget}
                    options={tagOptions}
                    onChange={setMergeTarget}
                    fullWidth
                  />
                  <PraxisButton
                    label="Merge"
                    variant="secondary"
                    icon={<GitMerge size={12} />}
                    isDisabled={!mergeSource || !mergeTarget || mergeSource === mergeTarget}
                    onClick={() => {
                      void mergeTags(Number(mergeSource), Number(mergeTarget));
                      setMergeSource('');
                    }}
                  />
                </div>
              </div>
            </PraxisSurface>
          </div>
        )}

        <div {...stylex.props(styles.scrollGrid)}>
          {sections.map((sec) => (
            <section key={sec.key}>
              <div {...stylex.props(styles.alphaHeader)}>
                <span {...stylex.props(styles.alphaLetter)}>{sec.key}</span>
                <span {...stylex.props(styles.alphaCount)}>{sec.items.length} ITEMS</span>
              </div>
              <div {...stylex.props(styles.pillsGrid)}>
                {sec.items.map((t) => {
                  const grp = t.group_id ? groupMap.get(t.group_id) : undefined;
                  const dotColor = grp?.color ?? t.color;
                  const isSelected = selectedSet.has(t.id);
                  const isRenaming = inlineRenameId === t.id;
                  return (
                    <div
                      key={t.id}
                      draggable={!isRenaming && !isTauriRuntime()}
                      onPointerDown={(e) => {
                        if (isRenaming) return;
                        if ((e.target as HTMLElement).closest('button,input')) return;
                        const dragIds = selectedSet.has(t.id) ? selectedTagIds : [t.id];
                        startPointerDrag(e, {
                          kind: 'tags',
                          ids: dragIds,
                          title: `${dragIds.length} ${dragIds.length === 1 ? 'tag' : 'tags'}`,
                        });
                      }}
                      onDragStart={(e) => {
                        const dragIds = selectedSet.has(t.id) ? selectedTagIds : [t.id];
                        e.dataTransfer.setData('application/x-vvault-tags', JSON.stringify(dragIds));
                      }}
                      onClick={(e) => handleTagClick(t, e)}
                      onDoubleClick={() => {
                        setInlineRenameId(t.id);
                        setInlineRenameVal(t.name);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setTagCtxMenu({ x: e.clientX, y: e.clientY, tag: t });
                      }}
                      title={
                        t.aliases.length > 0 ? `Aliases: ${t.aliases.join(', ')}` : `${t.count} items`
                      }
                      {...stylex.props(styles.tagPill, isSelected && styles.tagPillSelected)}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 7,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        {dotColor && (
                          <span {...stylex.props(styles.dot)} style={{ backgroundColor: dotColor }} />
                        )}
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            value={inlineRenameVal}
                            onChange={(e) => setInlineRenameVal(e.target.value)}
                            onBlur={() => {
                              if (inlineRenameVal.trim() && inlineRenameVal.trim() !== t.name) {
                                void updateTag(t.id, { name: inlineRenameVal.trim() });
                              }
                              setInlineRenameId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                if (inlineRenameVal.trim() && inlineRenameVal.trim() !== t.name) {
                                  void updateTag(t.id, { name: inlineRenameVal.trim() });
                                }
                                setInlineRenameId(null);
                              } else if (e.key === 'Escape') {
                                setInlineRenameId(null);
                              }
                            }}
                            {...stylex.props(styles.inlineEdit)}
                          />
                        ) : (
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {t.name}
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 11, color: praxisVars.textMuted }}>{t.count}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>

      <VaultContextMenu
        open={Boolean(tagCtxMenu)}
        x={tagCtxMenu?.x ?? 0}
        y={tagCtxMenu?.y ?? 0}
        onClose={() => setTagCtxMenu(null)}
        quickActions={tagMenuQuickActions}
        items={tagMenuItems}
      />

      <VaultContextMenu
        open={Boolean(grpCtxMenu)}
        x={grpCtxMenu?.x ?? 0}
        y={grpCtxMenu?.y ?? 0}
        onClose={() => setGrpCtxMenu(null)}
        items={groupMenuItems}
      />

      <StudioDialog
        isOpen={Boolean(editingTag)}
        onOpenChange={(open) => !open && setEditingTag(null)}
        title={`Edit Tag "${editingTag?.name ?? ''}"`}
        width="min(460px, 92vw)"
        footer={
          <>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setEditingTag(null)} />
            <PraxisButton
              label="Save Tag"
              variant="primary"
              onClick={() => {
                if (!editingTag || !editName.trim()) return;
                const aliases = editAliases
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                void updateTag(editingTag.id, { name: editName.trim(), aliases });
                setEditingTag(null);
              }}
            />
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PraxisTextInput
            value={editName}
            onChange={setEditName}
            placeholder="Tag name"
            ariaLabel="Edit tag name"
          />
          <PraxisTextInput
            value={editAliases}
            onChange={setEditAliases}
            placeholder="Comma-separated aliases..."
            ariaLabel="Edit tag aliases"
          />
        </div>
      </StudioDialog>

      <StudioDialog
        isOpen={Boolean(editingGroup)}
        onOpenChange={(open) => !open && setEditingGroup(null)}
        title="Edit Collection"
        width="min(420px, 92vw)"
        footer={
          <>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setEditingGroup(null)} />
            <PraxisButton
              label="Save"
              variant="primary"
              onClick={() => {
                if (!editingGroup || !editingGroup.name.trim()) return;
                void updateTagGroup(editingGroup.id, {
                  name: editingGroup.name.trim(),
                  color: editingGroup.color,
                });
                setEditingGroup(null);
              }}
            />
          </>
        }
      >
        {editingGroup && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="color"
              value={editingGroup.color}
              onChange={(e) => setEditingGroup({ ...editingGroup, color: e.target.value })}
              aria-label="Collection color"
            />
            <div style={{ flex: 1 }}>
              <PraxisTextInput
                value={editingGroup.name}
                onChange={(name) => setEditingGroup({ ...editingGroup, name })}
                ariaLabel="Collection name"
              />
            </div>
          </div>
        )}
      </StudioDialog>
    </div>
  );
};
