import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { PraxisText, PraxisTextInput } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import type { FolderTreeNodeDto } from '../transport';

interface FlatFolder {
  id: string;
  name: string;
  path: string;
  color: string | null;
}

function flattenFolders(nodes: FolderTreeNodeDto[], prefix = '', out: FlatFolder[] = []): FlatFolder[] {
  for (const node of nodes) {
    const path = prefix ? `${prefix} / ${node.name}` : node.name;
    out.push({ id: node.id, name: node.name, path, color: node.color });
    flattenFolders(node.children, path, out);
  }
  return out;
}

const styles = stylex.create({
  col: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    fontFamily: praxisVars.fontUi,
    minWidth: 0,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: '6px',
    overflowY: 'auto',
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    minWidth: 0,
    padding: '5px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '12px',
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  pillActive: {
    backgroundColor: praxisVars.accentSoft,
    color: praxisVars.textPrimary,
    borderColor: praxisVars.accentPrimary,
    fontWeight: 600,
  },
  dot: {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    flexShrink: 0,
  },
  label: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});

export const FolderGridPicker: React.FC<{
  folders: FolderTreeNodeDto[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  includeRoot?: boolean;
  rootSelected?: boolean;
  onSelectRoot?: () => void;
  searchPlaceholder?: string;
  emptyText?: string;
  maxHeight?: number;
}> = ({
  folders,
  selectedIds,
  onChange,
  multiple = false,
  includeRoot = false,
  rootSelected = false,
  onSelectRoot,
  searchPlaceholder = 'Search folders...',
  emptyText = 'No folders match.',
  maxHeight = 280,
}) => {
  const [query, setQuery] = useState('');
  const flat = useMemo(() => flattenFolders(folders), [folders]);
  const list = useMemo(() => {
    const lower = query.trim().toLowerCase();
    const filtered = lower
      ? flat.filter((folder) => folder.path.toLowerCase().includes(lower))
      : flat;
    if (selectedIds.length === 0) return filtered;
    const selectedSet = new Set(selectedIds);
    // Always pin selected folder pill(s) to the top so nested selections stay unmistakably visible.
    const pinned = flat.filter((f) => selectedSet.has(f.id));
    const rest = filtered.filter((f) => !selectedSet.has(f.id));
    return [...pinned, ...rest];
  }, [flat, query, selectedIds]);

  const toggle = (id: string) => {
    if (!multiple) {
      onChange([id]);
      return;
    }
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((selected) => selected !== id)
        : [...selectedIds, id],
    );
  };

  return (
    <div {...stylex.props(styles.col)}>
      <PraxisTextInput
        type="search"
        value={query}
        onChange={setQuery}
        placeholder={searchPlaceholder}
        ariaLabel={searchPlaceholder}
      />
      <div {...stylex.props(styles.grid)} style={{ maxHeight }}>
        {includeRoot && (
          <button
            type="button"
            title="Root folder"
            onClick={() => {
              onChange([]);
              onSelectRoot?.();
            }}
            {...stylex.props(
              styles.pill,
              rootSelected && selectedIds.length === 0 && styles.pillActive,
            )}
          >
            <span style={{ fontWeight: 600 }}>Root folder</span>
          </button>
        )}
        {list.map((folder) => {
          const active = selectedIds.includes(folder.id);
          return (
            <button
              key={folder.id}
              type="button"
              title={folder.path}
              onClick={() => toggle(folder.id)}
              {...stylex.props(styles.pill, active && styles.pillActive)}
            >
              <span
                {...stylex.props(styles.dot)}
                style={{ backgroundColor: folder.color ?? '#94a3b8' }}
              />
              <span {...stylex.props(styles.label)}>{folder.path}</span>
            </button>
          );
        })}
      </div>
      {includeRoot ? (
        list.length === 0 && query.trim() ? (
          <PraxisText size="xs" color="secondary">
            {emptyText}
          </PraxisText>
        ) : null
      ) : list.length === 0 ? (
        <PraxisText size="xs" color="secondary">
          {emptyText}
        </PraxisText>
      ) : null}
    </div>
  );
};
