import React, { useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { GitMerge, Link2, Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import {
  PraxisAdaptiveDialog,
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import type { TagDetailDto } from '../transport';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
  },
  headerBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  splitRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
    gap: '10px',
  },
  cardInner: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  tagGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
    gap: '10px',
  },
  inputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
});

export const TagManagerView: React.FC = () => {
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const createTag = useVaultStore((s) => s.createTag);
  const updateTag = useVaultStore((s) => s.updateTag);
  const deleteTag = useVaultStore((s) => s.deleteTag);
  const mergeTags = useVaultStore((s) => s.mergeTags);
  const linkTagParent = useVaultStore((s) => s.linkTagParent);
  const createTagGroup = useVaultStore((s) => s.createTagGroup);
  const updateFilters = useVaultStore((s) => s.updateFilters);
  const setView = useVaultStore((s) => s.setView);

  const [filterText, setFilterText] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [newTagGroupId, setNewTagGroupId] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState('#38bdf8');
  const [editingTag, setEditingTag] = useState<TagDetailDto | null>(null);
  const [editName, setEditName] = useState('');
  const [editAliases, setEditAliases] = useState('');
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [childTagId, setChildTagId] = useState('');
  const [parentTagId, setParentTagId] = useState('');

  const groupMap = useMemo(
    () => new Map(tagGroups.map((g) => [g.id, g])),
    [tagGroups],
  );
  const tagById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const filteredTags = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.slug.toLowerCase().includes(q) ||
        t.aliases.some((a) => a.toLowerCase().includes(q)),
    );
  }, [tags, filterText]);

  const groupOptions = [
    { value: '', label: 'Ungrouped' },
    ...tagGroups.map((g) => ({ value: g.id, label: g.name })),
  ];

  const tagOptions = [
    { value: '', label: 'Select tag...' },
    ...tags.map((t) => ({ value: String(t.id), label: `${t.name} (${t.count})` })),
  ];

  const openEdit = (t: TagDetailDto) => {
    setEditingTag(t);
    setEditName(t.name);
    setEditAliases(t.aliases.join(', '));
  };

  const saveEdit = async () => {
    if (!editingTag || !editName.trim()) return;
    const aliases = editAliases
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await updateTag(editingTag.id, {
      name: editName.trim(),
      aliases,
    });
    setEditingTag(null);
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.headerBar)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <Tag size={16} color={praxisVars.accentPrimary} />
          <PraxisHeading level={4}>Tag Taxonomy &amp; Aliases</PraxisHeading>
          <PraxisBadge label={`${tags.length} Tags`} variant="info" />
          <PraxisBadge label={`${tagGroups.length} Groups`} variant="neutral" />
        </div>
        <div style={{ width: 240 }}>
          <PraxisTextInput
            type="search"
            value={filterText}
            onChange={setFilterText}
            placeholder="Filter tags or aliases..."
            ariaLabel="Filter tags"
          />
        </div>
      </div>

      <div {...stylex.props(styles.splitRow)}>
        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <PraxisText size="xs" weight="semibold">
              Create Tag
            </PraxisText>
            <div {...stylex.props(styles.inputRow)}>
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
                  placeholder="New tag name..."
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
                icon={<Plus size={13} />}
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
          <div {...stylex.props(styles.cardInner)}>
            <PraxisText size="xs" weight="semibold">
              Create Tag Group
            </PraxisText>
            <div {...stylex.props(styles.inputRow)}>
              <input
                type="color"
                value={newGroupColor}
                onChange={(e) => setNewGroupColor(e.target.value)}
                aria-label="Tag group color"
                style={{ width: 32, height: 28, border: 'none', background: 'transparent' }}
              />
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={newGroupName}
                  onChange={setNewGroupName}
                  placeholder="Group name (e.g. Style, Subject)..."
                  ariaLabel="New tag group name"
                />
              </div>
              <PraxisButton
                label="Create Group"
                variant="secondary"
                isDisabled={!newGroupName.trim()}
                onClick={() => {
                  void createTagGroup(newGroupName.trim(), newGroupColor);
                  setNewGroupName('');
                }}
              />
            </div>
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <PraxisText size="xs" weight="semibold">
              Compositional Parent Inheritance (e.g. cyber-city → scifi)
            </PraxisText>
            <div {...stylex.props(styles.inputRow)}>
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
                icon={<Link2 size={13} />}
                isDisabled={!childTagId || !parentTagId || childTagId === parentTagId}
                onClick={() => {
                  void linkTagParent(Number(childTagId), Number(parentTagId));
                }}
              />
            </div>
          </div>
        </PraxisSurface>

        <PraxisSurface variant="inset" padding="sm" noise={false}>
          <div {...stylex.props(styles.cardInner)}>
            <PraxisText size="xs" weight="semibold">
              Merge Duplicate Tags
            </PraxisText>
            <div {...stylex.props(styles.inputRow)}>
              <PraxisSelect
                size="sm"
                ariaLabel="Source tag to merge"
                value={mergeSource}
                options={tagOptions}
                onChange={setMergeSource}
                fullWidth
              />
              <PraxisSelect
                size="sm"
                ariaLabel="Target surviving tag"
                value={mergeTarget}
                options={tagOptions}
                onChange={setMergeTarget}
                fullWidth
              />
              <PraxisButton
                label="Merge"
                variant="secondary"
                icon={<GitMerge size={13} />}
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

      <div {...stylex.props(styles.tagGrid)}>
        {filteredTags.map((t) => {
          const grp = t.group_id ? groupMap.get(t.group_id) : undefined;
          const accent = grp?.color ?? t.color ?? '#38bdf8';
          return (
            <PraxisSurface key={t.id} variant="panel" padding="sm">
              <div {...stylex.props(styles.cardInner)}>
                <div {...stylex.props(sharedStyles.rowBetween)}>
                  <div {...stylex.props(sharedStyles.rowCompact)} style={{ minWidth: 0 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        backgroundColor: accent,
                        flexShrink: 0,
                      }}
                    />
                    <PraxisText size="sm" weight="semibold" maxLines={1}>
                      {t.name}
                    </PraxisText>
                    <PraxisBadge label={`${t.count}`} variant="neutral" />
                  </div>
                  <div {...stylex.props(sharedStyles.rowCompact)}>
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Pencil size={12} />}
                      ariaLabel={`Edit tag ${t.name}`}
                      onClick={() => openEdit(t)}
                    />
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={12} />}
                      ariaLabel={`Delete tag ${t.name}`}
                      onClick={() => void deleteTag(t.id)}
                    />
                  </div>
                </div>

                <div {...stylex.props(sharedStyles.rowWrap)}>
                  {grp && <PraxisBadge label={grp.name} variant="info" />}
                  {t.aliases.map((a) => (
                    <PraxisBadge key={a} label={`aka ${a}`} variant="neutral" />
                  ))}
                  {t.parent_ids.map((pid) => {
                    const p = tagById.get(pid);
                    return p ? (
                      <PraxisBadge key={pid} label={`↳ ${p.name}`} variant="success" />
                    ) : null;
                  })}
                </div>

                <PraxisButton
                  label="Filter Gallery by Tag"
                  variant="ghost"
                  onClick={() => {
                    void updateFilters({ tags: [t.name] });
                    void setView('all');
                  }}
                />
              </div>
            </PraxisSurface>
          );
        })}
      </div>

      <PraxisAdaptiveDialog
        isOpen={!!editingTag}
        onOpenChange={(open) => !open && setEditingTag(null)}
        title={`Edit Tag "${editingTag?.name ?? ''}"`}
      >
        <div {...stylex.props(styles.cardInner)}>
          <PraxisTextInput
            value={editName}
            onChange={setEditName}
            placeholder="Tag name"
            ariaLabel="Edit tag name"
          />
          <PraxisTextInput
            value={editAliases}
            onChange={setEditAliases}
            placeholder="Comma-separated aliases (e.g. sci-fi, futuristic)"
            ariaLabel="Edit tag aliases"
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <PraxisButton label="Cancel" variant="ghost" onClick={() => setEditingTag(null)} />
            <PraxisButton label="Save Tag" variant="primary" onClick={() => void saveEdit()} />
          </div>
        </div>
      </PraxisAdaptiveDialog>
    </div>
  );
};
