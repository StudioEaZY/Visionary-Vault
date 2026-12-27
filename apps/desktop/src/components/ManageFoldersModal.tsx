import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Cpu, FolderPlus, Plus, RotateCcw, Search } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { vaultTransport, type FolderTreeNodeDto } from '../transport';
import { FolderIcon } from '../folders/folderIcons';
import { FolderGridPicker } from './FolderGridPicker';
import { StudioDialog } from './StudioDialog';

interface FlatFolder {
  id: string;
  name: string;
  path: string;
  node: FolderTreeNodeDto;
}

interface EmmetPreview {
  nodes: Array<{ name: string; children: Array<{ name: string; children: unknown[] }> }>;
  analysis: { new_count: number; existing_count: number; total_count: number };
}

function renderEmmetTree(nodes: Array<{ name: string; children: unknown[] }>, depth = 0): React.ReactNode {
  return nodes.map((node, idx) => (
    <React.Fragment key={`${depth}-${idx}-${node.name}`}>
      <div
        style={{
          paddingLeft: depth * 14,
          fontSize: 11.5,
          color: praxisVars.textPrimary,
          display: 'flex',
          alignItems: 'center',
          gap: 5,
        }}
      >
        <FolderIcon name="folder" size={11} color={praxisVars.accentPrimary} />
        <span>{node.name}</span>
      </div>
      {Array.isArray(node.children) && node.children.length > 0 &&
        renderEmmetTree(node.children as Array<{ name: string; children: unknown[] }>, depth + 1)}
    </React.Fragment>
  ));
}

function flattenFolders(nodes: FolderTreeNodeDto[], prefix = ''): FlatFolder[] {
  const out: FlatFolder[] = [];
  for (const node of nodes) {
    const path = prefix ? `${prefix}/${node.name}` : node.name;
    out.push({ id: node.id, name: node.name, path, node });
    out.push(...flattenFolders(node.children, path));
  }
  return out;
}

function fuzzyPathMatch(path: string, query: string): boolean {
  const source = path.toLowerCase().replace(/\s+/g, '');
  const needle = query.toLowerCase().replace(/\s+/g, '');
  if (!needle) return true;
  let cursor = 0;
  for (const char of source) {
    if (char === needle[cursor]) cursor += 1;
    if (cursor === needle.length) return true;
  }
  return needle.length === 0;
}

const isEmmetExpression = (value: string) => /[>+*()]/.test(value);

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    minHeight: 0,
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: '7px',
  },
  between: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  panel: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '8px',
    backgroundColor: 'rgba(255,255,255,0.025)',
    padding: '8px',
  },
  tree: {
    maxHeight: '300px',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    borderRadius: '8px',
    padding: '5px',
  },
  rowItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 6px',
    borderRadius: '5px',
    cursor: 'pointer',
    ':hover': { backgroundColor: 'rgba(255,255,255,0.05)' },
  },
  hint: {
    fontSize: '10px',
    lineHeight: 1.45,
    color: praxisVars.textMuted,
  },
  suggestions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '5px',
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    width: '100%',
  },
});

function FolderTreeRows({
  nodes,
  depth,
  selected,
  onToggle,
}: {
  nodes: FolderTreeNodeDto[];
  depth: number;
  selected: Set<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => (
        <React.Fragment key={node.id}>
          <label
            {...stylex.props(styles.rowItem)}
            style={{ paddingLeft: 6 + depth * 16 }}
          >
            <input
              type="checkbox"
              checked={selected.has(node.id)}
              onChange={() => onToggle(node.id)}
              aria-label={`Select folder ${node.name}`}
            />
            <FolderIcon name={node.icon} size={13} color={node.color ?? undefined} />
            <PraxisText size="xs" maxLines={1}>
              {node.name}
            </PraxisText>
            <PraxisText size="xs" color="secondary">
              {node.count}
            </PraxisText>
          </label>
          {node.children.length > 0 && (
            <FolderTreeRows
              nodes={node.children}
              depth={depth + 1}
              selected={selected}
              onToggle={onToggle}
            />
          )}
        </React.Fragment>
      ))}
    </>
  );
}

const EMMET_TEMPLATES: Array<{ label: string; expr: string }> = [
  { label: 'Client Kit', expr: 'Brand>(Logo+Palette+Typography+Mockups)' },
  { label: 'Shot List', expr: 'Scenes>Shot$$*4>(Ref+WIP+Final)' },
  { label: 'Quarterly', expr: '2026>Q$*4>(Briefs+Assets+Exports)' },
  { label: 'UI Study', expr: 'Flows>(Onboarding+Dashboard+Settings+Modals)' },
];

export const ManageFoldersModal: React.FC = () => {
  const open = useVaultStore((s) => s.manageFoldersModalOpen);
  const setOpen = useVaultStore((s) => s.setManageFoldersModalOpen);
  const defaultParentId = useVaultStore((s) => s.emmetParentId);
  const folders = useVaultStore((s) => s.folders);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const applyFolderAssignments = useVaultStore((s) => s.applyFolderAssignments);
  const aiSuggestFolders = useVaultStore((s) => s.aiSuggestFolders);
  const addToast = useVaultStore((s) => s.addToast);
  const applyDelta = useVaultStore((s) => s.applyDelta);

  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [initial, setInitial] = useState<string[]>([]);
  const [createParentId, setCreateParentId] = useState('');
  const [parentPickerOpen, setParentPickerOpen] = useState(false);
  const [emmetPreview, setEmmetPreview] = useState<EmmetPreview | null>(null);
  const [emmetError, setEmmetError] = useState<string | null>(null);
  const [nlBusy, setNlBusy] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<
    Array<{ folder_id: string | null; name: string; path?: string; is_new?: boolean }>
  >([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const loadSeq = useRef(0);

  const flat = useMemo(() => flattenFolders(folders), [folders]);
  const searchResults = useMemo(
    () => (query.trim() ? flat.filter((folder) => fuzzyPathMatch(folder.path, query.trim())) : []),
    [flat, query],
  );
  const selectedPathMap = useMemo(() => new Map(flat.map((f) => [f.id, f.path])), [flat]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCreateParentId(defaultParentId ?? '');
    setParentPickerOpen(false);
    setEmmetPreview(null);
    setEmmetError(null);
    setAiSuggestions([]);
    setBusy(true);
    const seq = ++loadSeq.current;
    void (async () => {
      try {
        if (selectedIds.length === 0) {
          setInitial([]);
          setSelected(new Set());
        } else {
          const result = await vaultTransport.query<{
            assignments: Array<{ entry_id: number; folder_ids: string[] }>;
          }>('folder.batch_assignments', { entry_ids: selectedIds });
          const union = Array.from(
            new Set(result.assignments.flatMap((assignment) => assignment.folder_ids)),
          );
          if (seq === loadSeq.current) {
            setInitial(union);
            setSelected(new Set(union));
          }
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        if (seq === loadSeq.current) setBusy(false);
      }
    })();
  }, [open, selectedIds, addToast, defaultParentId]);

  useEffect(() => {
    if (!open || !query.trim() || !isEmmetExpression(query)) {
      setEmmetPreview(null);
      setEmmetError(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void vaultTransport
        .query<EmmetPreview>('folder.emmet_preview', { expr: query.trim() })
        .then((res) => {
          setEmmetPreview(res);
          setEmmetError(null);
        })
        .catch((err) => {
          setEmmetPreview(null);
          setEmmetError(err instanceof Error ? err.message : String(err));
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const handleNlToEmmet = async () => {
    const prompt = query.trim();
    if (!prompt) {
      addToast('Describe the folder structure you want first', 'info');
      return;
    }
    setNlBusy(true);
    setEmmetError(null);
    try {
      const res = await vaultTransport.query<{ emmet: string }>('ai.emmet_from_prompt', {
        prompt,
      });
      if (res.emmet) {
        setQuery(res.emmet);
        addToast('Generated Emmet expression from natural language', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEmmetError(msg);
      addToast(msg, 'error');
    } finally {
      setNlBusy(false);
    }
  };

  const toggleFolder = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createPath = async (pathText: string, parentId: string | null): Promise<string[]> => {
    const segments = pathText
      .split('/')
      .map((segment) => segment.trim())
      .filter(Boolean);
    if (segments.length === 0) return [];
    let currentParent = parentId;
    const created: string[] = [];
    for (const segment of segments) {
      const outcome = await vaultTransport.dispatch<{ folder_id: string }>('folder.create', {
        name: segment,
        parent_id: currentParent,
      });
      const folderId = outcome.payload.folder_id;
      created.push(folderId);
      currentParent = folderId;
      await applyDelta(outcome.delta);
    }
    return created;
  };

  const handleCreate = async () => {
    const expression = query.trim();
    if (!expression) return;
    setBusy(true);
    try {
      if (isEmmetExpression(expression)) {
        const outcome = await vaultTransport.dispatch<{
          created_folder_ids: string[];
          leaf_folder_ids: string[];
        }>('folder.emmet_apply', {
          expr: expression,
          parent_id: createParentId || null,
          assign_entry_ids: [],
        });
        await applyDelta(outcome.delta);
        const leaves = new Set(outcome.payload.leaf_folder_ids);
        setSelected((prev) => new Set([...prev, ...leaves]));
        addToast(`Created ${outcome.payload.created_folder_ids.length} folder(s)`, 'success');
        setEmmetPreview(null);
        setQuery('');
        return;
      }
      const created = await createPath(expression, createParentId || null);
      if (created.length === 0) return;
      const leaf = created[created.length - 1];
      setSelected((prev) => new Set([...prev, leaf]));
      addToast(`Created "${expression}"`, 'success');
      setQuery('');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAiSuggest = async () => {
    if (selectedIds.length === 0) {
      addToast('Select an asset before asking for folder suggestions', 'info');
      return;
    }
    setAiBusy(true);
    try {
      const suggestions = await aiSuggestFolders(selectedIds[0]);
      setAiSuggestions(suggestions);
      if (suggestions.length === 0) addToast('AI returned no folder suggestions', 'info');
    } finally {
      setAiBusy(false);
    }
  };

  const handleApply = async () => {
    if (selectedIds.length === 0) return;
    const initialSet = new Set(initial);
    const add = Array.from(selected).filter((id) => !initialSet.has(id));
    const remove = initial.filter((id) => !selected.has(id));
    if (add.length === 0 && remove.length === 0) {
      addToast('Folder assignments are unchanged', 'info');
      return;
    }
    setBusy(true);
    try {
      await applyFolderAssignments(selectedIds, add, remove);
      addToast(`Updated folders for ${selectedIds.length} item(s)`, 'success');
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const applyNewSuggestionPath = async (path: string) => {
    setBusy(true);
    try {
      const created = await createPath(path, null);
      const leaf = created[created.length - 1];
      if (leaf) setSelected((prev) => new Set([...prev, leaf]));
      addToast(`Created "${path}"`, 'success');
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    setSelected(new Set(initial));
    setQuery('');
    setEmmetPreview(null);
  };

  return (
    <StudioDialog
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) setOpen(false);
      }}
      title={selectedIds.length > 0 ? `Manage Folders · ${selectedIds.length} item(s)` : 'Manage Folders'}
      subtitle="Search full paths, tick folders, create nested folders, and apply the result to the selection."
      width="min(640px, 92vw)"
      footer={
        <div {...stylex.props(styles.footer)}>
          <PraxisText size="xs" color="secondary">
            {selected.size} selected
            {selectedIds.length === 0 ? ' · select assets to assign folders' : ''}
          </PraxisText>
          <div {...stylex.props(styles.row)}>
            <PraxisButton label="Reset" variant="ghost" icon={<RotateCcw size={12} />} onClick={handleReset} />
            <PraxisButton label="Close" variant="ghost" onClick={() => setOpen(false)} />
            <PraxisButton
              label="Apply"
              variant="primary"
              isDisabled={busy || selectedIds.length === 0}
              onClick={() => void handleApply()}
            />
          </div>
        </div>
      }
    >
      <div {...stylex.props(styles.root)}>
        <div {...stylex.props(styles.row)}>
          <div style={{ flex: 1 }}>
            <PraxisTextInput
              value={query}
              onChange={setQuery}
              onEnter={() => void handleCreate()}
              placeholder="Search folders, type Emmet (Brand>(Logo+Web)), or describe in plain English..."
              ariaLabel="Search folders, Emmet expression, or natural language prompt"
              leadingIcon={<Search size={13} />}
            />
          </div>
          <PraxisButton
            label={nlBusy ? 'Drafting...' : 'AI Emmet'}
            variant="ghost"
            icon={<Cpu size={12} />}
            isDisabled={nlBusy || !query.trim()}
            onClick={() => void handleNlToEmmet()}
          />
          <PraxisButton
            label={
              emmetPreview
                ? `Create ${emmetPreview.analysis.total_count}`
                : query.trim()
                  ? 'Create'
                  : 'New Folder'
            }
            variant="secondary"
            icon={<FolderPlus size={12} />}
            isDisabled={busy || !query.trim()}
            onClick={() => void handleCreate()}
          />
        </div>

        <div {...stylex.props(styles.hint)}>
          Syntax: {'>'} (child), + (sibling), *N (repeat), $/$$ (index), and (...) grouping.
        </div>

        <div {...stylex.props(styles.suggestions)}>
          {EMMET_TEMPLATES.map((tpl) => (
            <PraxisButton
              key={tpl.label}
              label={tpl.label}
              variant="ghost"
              icon={<Plus size={11} />}
              onClick={() => setQuery(tpl.expr)}
            />
          ))}
        </div>

        {emmetError && (
          <PraxisText size="xs" color="accent">
            {emmetError}
          </PraxisText>
        )}

        <div {...stylex.props(styles.between)}>
          <div {...stylex.props(styles.row)}>
            <PraxisText size="xs" color="secondary">
              Create under
            </PraxisText>
            <PraxisButton
              label={
                createParentId
                  ? selectedPathMap.get(createParentId) ?? createParentId
                  : 'Root folder'
              }
              variant="secondary"
              icon={<FolderIcon name="folder" size={12} />}
              onClick={() => setParentPickerOpen((value) => !value)}
            />
          </div>
          {createParentId && (
            <PraxisButton
              label="Clear parent"
              variant="ghost"
              onClick={() => setCreateParentId('')}
            />
          )}
        </div>
        {parentPickerOpen && (
          <FolderGridPicker
            folders={folders}
            selectedIds={createParentId ? [createParentId] : []}
            onChange={(ids) => {
              setCreateParentId(ids[0] ?? '');
              setParentPickerOpen(false);
            }}
            includeRoot
            rootSelected={!createParentId}
            onSelectRoot={() => {
              setCreateParentId('');
              setParentPickerOpen(false);
            }}
            searchPlaceholder="Search parent folders..."
            maxHeight={170}
          />
        )}

        {emmetPreview && (
          <div {...stylex.props(styles.panel)}>
            <div {...stylex.props(styles.row)} style={{ marginBottom: 6 }}>
              <PraxisText size="xs" weight="semibold">
                Emmet preview
              </PraxisText>
              <PraxisBadge label={`${emmetPreview.analysis.total_count} total`} variant="neutral" />
              <PraxisBadge label={`${emmetPreview.analysis.new_count} new`} variant="success" />
              <PraxisBadge label={`${emmetPreview.analysis.existing_count} existing`} variant="warning" />
            </div>
            <div style={{ maxHeight: 140, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
              {renderEmmetTree(emmetPreview.nodes)}
            </div>
          </div>
        )}

        {query.trim() && !isEmmetExpression(query) ? (
          <div {...stylex.props(styles.tree)}>
            {searchResults.length === 0 ? (
              <div {...stylex.props(styles.hint)}>
                No folders match. Use Create to add “{query.trim()}” under the selected parent.
              </div>
            ) : (
              searchResults.map((folder) => (
                <label key={folder.id} {...stylex.props(styles.rowItem)}>
                  <input
                    type="checkbox"
                    checked={selected.has(folder.id)}
                    onChange={() => toggleFolder(folder.id)}
                    aria-label={`Select folder ${folder.path}`}
                  />
                  <FolderIcon name={folder.node.icon} size={13} color={folder.node.color ?? undefined} />
                  <PraxisText size="xs" maxLines={1}>
                    {folder.path}
                  </PraxisText>
                  <PraxisBadge label={`${folder.node.count}`} variant="neutral" />
                </label>
              ))
            )}
          </div>
        ) : (
          <div {...stylex.props(styles.tree)}>
            {folders.length === 0 ? (
              <div {...stylex.props(styles.hint)}>No folders yet. Create one to get started.</div>
            ) : (
              <FolderTreeRows nodes={folders} depth={0} selected={selected} onToggle={toggleFolder} />
            )}
          </div>
        )}

        <div {...stylex.props(styles.panel)}>
          <div {...stylex.props(styles.between)}>
            <div {...stylex.props(styles.row)}>
              <Cpu size={13} />
              <PraxisText size="xs" weight="semibold">
                AI folder suggestions
              </PraxisText>
            </div>
            <PraxisButton
              label={aiBusy ? 'Thinking…' : 'Suggest with AI'}
              variant="secondary"
              isDisabled={aiBusy || selectedIds.length === 0}
              onClick={() => void handleAiSuggest()}
            />
          </div>
          {aiSuggestions.length > 0 && (
            <div {...stylex.props(styles.suggestions)}>
              {aiSuggestions.map((suggestion, index) => (
                <PraxisButton
                  key={`${suggestion.folder_id ?? suggestion.path ?? suggestion.name}-${index}`}
                  label={suggestion.is_new ? `Create ${suggestion.path ?? suggestion.name}` : suggestion.path ?? suggestion.name}
                  variant="ghost"
                  icon={<Plus size={11} />}
                  onClick={() => {
                    if (suggestion.folder_id) {
                      setSelected((prev) => new Set([...prev, suggestion.folder_id as string]));
                    } else {
                      void applyNewSuggestionPath(suggestion.path ?? suggestion.name);
                    }
                  }}
                />
              ))}
            </div>
          )}
          {aiSuggestions.length === 0 && (
            <div {...stylex.props(styles.hint)}>
              Suggestions are generated by the configured AI provider. Select a folder chip to tick it, or create a new suggested path.
            </div>
          )}
        </div>

        {initial.length > 0 && (
          <div {...stylex.props(styles.hint)}>
            Applying makes the selected folders the shared assignment for these items. Folders already present outside this tree (for example trashed folders) are preserved.
            {Array.from(selected).some((id) => !selectedPathMap.has(id)) && ' Hidden folder assignments remain selected.'}
          </div>
        )}
      </div>
    </StudioDialog>
  );
};

