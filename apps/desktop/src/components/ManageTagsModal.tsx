import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Check, ChevronDown, ChevronRight, Plus, Search } from 'lucide-react';
import { PraxisButton, PraxisText } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from './StudioDialog';
import { vaultTransport, type EntryDetailDto } from '../transport';
import { useVaultStore } from '../store/vaultStore';

const styles = stylex.create({
  searchShell: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    height: '40px',
    paddingInline: '14px',
    borderRadius: '999px',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: '#eab308',
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    boxShadow: '0 0 0 2px rgba(234, 179, 8, 0.12)',
  },
  searchInput: {
    flex: 1,
    border: 'none',
    outline: 'none',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    fontSize: '13px',
    fontFamily: praxisVars.fontUi,
  },
  batchBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '8px 12px',
    borderRadius: '8px',
    backgroundColor: 'rgba(234, 179, 8, 0.1)',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(234, 179, 8, 0.3)',
  },
  sectionsScroll: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    maxHeight: '420px',
    overflowY: 'auto',
    paddingRight: '2px',
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
    paddingBottom: '8px',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    padding: '8px 2px',
    border: 'none',
    backgroundColor: 'transparent',
    cursor: 'pointer',
    textAlign: 'left',
  },
  sectionTitle: {
    fontSize: '11px',
    fontWeight: 700,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
  },
  chipsWrap: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '7px',
    paddingTop: '4px',
    paddingBottom: '4px',
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    paddingInline: '12px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.09)',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    color: praxisVars.textSecondary,
    fontSize: '12.5px',
    cursor: 'pointer',
    ':hover': {
      backgroundColor: 'rgba(255, 255, 255, 0.12)',
      color: praxisVars.textPrimary,
    },
  },
  pillSelected: {
    borderColor: '#eab308',
    backgroundColor: 'rgba(234, 179, 8, 0.18)',
    color: praxisVars.textPrimary,
    fontWeight: 600,
  },
  dot: {
    width: '8px',
    height: '8px',
    borderRadius: '999px',
    flexShrink: 0,
  },
});

function parseBatchTagNames(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export const ManageTagsModal: React.FC = () => {
  const isOpen = useVaultStore((s) => s.manageTagsModalOpen);
  const setOpen = useVaultStore((s) => s.setManageTagsModalOpen);
  const tags = useVaultStore((s) => s.tags);
  const tagGroups = useVaultStore((s) => s.tagGroups);
  const recentTags = useVaultStore((s) => s.recentTags);
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const selectedDetail = useVaultStore((s) => s.selectedDetail);
  const assignTags = useVaultStore((s) => s.assignTags);
  const unassignTags = useVaultStore((s) => s.unassignTags);
  const createTag = useVaultStore((s) => s.createTag);
  const createAndAssignTag = useVaultStore((s) => s.createAndAssignTag);
  const aiSuggestTags = useVaultStore((s) => s.aiSuggestTags);

  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    recommended: false,
    recent: true,
    uncategorized: false,
  });
  const [checkedNames, setCheckedNames] = useState<Set<string>>(new Set());
  const [aiTags, setAiTags] = useState<string[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  const initialNames = useMemo(() => {
    if (selectedIds.length === 1 && selectedDetail) {
      return new Set(selectedDetail.tags.map((t) => t.name));
    }
    return new Set<string>();
  }, [selectedIds.length, selectedDetail]);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setCheckedNames(new Set(initialNames));
    const cacheKey =
      selectedIds.length === 1 && selectedDetail
        ? `${selectedDetail.id}:${selectedDetail.modified_at}`
        : null;
    const cachedTags = cacheKey
      ? useVaultStore.getState().aiTagSuggestionsCache[cacheKey]
      : undefined;
    setAiTags(cachedTags ?? []);
    if (selectedIds.length > 1) {
      let alive = true;
      void vaultTransport
        .query<EntryDetailDto[] | { details?: EntryDetailDto[] }>('entry.get_details_batch', {
          entry_ids: selectedIds.slice(0, 200),
        })
        .then((res) => {
          if (!alive) return;
          const list = Array.isArray(res) ? res : res.details ?? [];
          const union = new Set<string>();
          for (const item of list) {
            for (const tag of item.tags ?? []) union.add(tag.name);
          }
          setCheckedNames(union);
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }
  }, [isOpen, initialNames, selectedIds]);

  const tagByName = useMemo(() => {
    const map = new Map<string, (typeof tags)[number]>();
    for (const t of tags) {
      map.set(t.name.toLowerCase(), t);
    }
    return map;
  }, [tags]);

  const groupMap = useMemo(() => new Map(tagGroups.map((g) => [g.id, g])), [tagGroups]);

  const qLower = query.trim().toLowerCase();
  const parsedBatch = useMemo(() => parseBatchTagNames(query), [query]);
  const missingBatchNames = useMemo(
    () => parsedBatch.filter((name) => !tagByName.has(name.toLowerCase())),
    [parsedBatch, tagByName],
  );

  const filteredTags = useMemo(() => {
    if (!qLower) return tags;
    return tags.filter(
      (t) =>
        t.name.toLowerCase().includes(qLower) ||
        t.aliases.some((a) => a.toLowerCase().includes(qLower)),
    );
  }, [tags, qLower]);

  const recommendedTags = useMemo(() => {
    const words = (selectedDetail?.title ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3);
    const matches = tags.filter(
      (t) =>
        !checkedNames.has(t.name) &&
        words.some((w) => t.name.toLowerCase().includes(w)),
    );
    if (matches.length > 0) return matches.slice(0, 8);
    return [...tags].sort((a, b) => b.count - a.count).slice(0, 8);
  }, [tags, selectedDetail?.title, checkedNames]);

  const recentResolved = useMemo(() => {
    if (recentTags.length > 0) {
      return recentTags
        .map((name) => tagByName.get(name.toLowerCase()))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
    }
    return [...tags].sort((a, b) => b.count - a.count).slice(0, 6);
  }, [recentTags, tagByName, tags]);

  const toggleName = (name: string) => {
    setCheckedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleBatchCreateAndSelect = async () => {
    if (parsedBatch.length === 0) return;
    setBusy(true);
    try {
      for (const name of missingBatchNames) {
        await createTag(name, null, null);
      }
      setCheckedNames((prev) => {
        const next = new Set(prev);
        parsedBatch.forEach((n) => next.add(n));
        return next;
      });
      setQuery('');
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async () => {
    if (selectedIds.length === 0) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      const toAddIds: number[] = [];
      const toCreateNames: string[] = [];
      for (const name of checkedNames) {
        if (initialNames.has(name)) continue;
        const found = tagByName.get(name.toLowerCase());
        if (found) toAddIds.push(found.id);
        else toCreateNames.push(name);
      }

      const toRemoveIds: number[] = [];
      if (selectedIds.length === 1 && selectedDetail) {
        for (const t of selectedDetail.tags) {
          if (!checkedNames.has(t.name)) toRemoveIds.push(t.id);
        }
      }

      if (toAddIds.length > 0) await assignTags(selectedIds, toAddIds);
      for (const name of toCreateNames) {
        await createAndAssignTag(selectedIds, name);
      }
      if (toRemoveIds.length > 0) await unassignTags(selectedIds, toRemoveIds);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const toggleSection = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? false) }));

  const renderChip = (t: (typeof tags)[number]) => {
    const selected = checkedNames.has(t.name);
    const grp = t.group_id ? groupMap.get(t.group_id) : undefined;
    const dotColor = grp?.color ?? t.color;
    return (
      <button
        key={t.id}
        type="button"
        onClick={() => toggleName(t.name)}
        {...stylex.props(styles.pill, selected && styles.pillSelected)}
      >
        {dotColor && <span {...stylex.props(styles.dot)} style={{ backgroundColor: dotColor }} />}
        <span>{t.name}</span>
        {selected && <Check size={12} color="#eab308" />}
      </button>
    );
  };

  const uncategorized = filteredTags.filter((t) => !t.group_id);

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={setOpen}
      title="Manage Tags"
      subtitle={
        selectedIds.length > 0
          ? `Assigning tags across ${selectedIds.length} selected item${selectedIds.length > 1 ? 's' : ''}`
          : 'Browse or multi-create tags using commas or semicolons'
      }
      width="min(520px, 92vw)"
      footer={
        <>
          <PraxisButton label="Cancel" variant="ghost" onClick={() => setOpen(false)} />
          <PraxisButton
            label="Apply"
            variant="primary"
            isDisabled={busy}
            onClick={() => void handleApply()}
          />
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div {...stylex.props(styles.searchShell)}>
          <Search size={14} color={praxisVars.textMuted} />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && parsedBatch.length > 0) {
                e.preventDefault();
                void handleBatchCreateAndSelect();
              }
            }}
            placeholder="Search or create tag(s)... (comma or ; for batch)"
            aria-label="Search or create tags"
            {...stylex.props(styles.searchInput)}
          />
        </div>

        {missingBatchNames.length > 0 && (
          <div {...stylex.props(styles.batchBar)}>
            <PraxisText size="xs">
              Create {missingBatchNames.length} new tag{missingBatchNames.length > 1 ? 's' : ''}:{' '}
              <strong>{missingBatchNames.join(', ')}</strong>
            </PraxisText>
            <PraxisButton
              label={missingBatchNames.length > 1 ? 'Batch Create' : 'Create & Select'}
              variant="primary"
              icon={<Plus size={12} />}
              isDisabled={busy}
              onClick={() => void handleBatchCreateAndSelect()}
            />
          </div>
        )}

        <div {...stylex.props(styles.sectionsScroll)}>
          {!qLower && (
            <>
              <div {...stylex.props(styles.section)}>
                <div {...stylex.props(styles.sectionHeader)}>
                  <span {...stylex.props(styles.sectionTitle)} style={{ color: praxisVars.textMuted }}>
                    AI SUGGESTIONS
                  </span>
                  <PraxisButton
                    label={aiBusy ? 'Thinking…' : 'Suggest with AI'}
                    variant="ghost"
                    isDisabled={aiBusy || selectedIds.length === 0}
                    onClick={() => {
                      setAiBusy(true);
                      void aiSuggestTags(selectedIds[0])
                        .then((tags) => {
                          setAiTags(tags);
                          const cacheKey =
                            selectedIds.length === 1 && selectedDetail
                              ? `${selectedDetail.id}:${selectedDetail.modified_at}`
                              : null;
                          if (cacheKey) {
                            useVaultStore.getState().setAiTagSuggestionsCache(cacheKey, tags);
                          }
                        })
                        .finally(() => setAiBusy(false));
                    }}
                  />
                </div>
                {aiTags.length > 0 && (
                  <div {...stylex.props(styles.chipsWrap)}>
                    {aiTags.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => toggleName(name)}
                        {...stylex.props(styles.pill, checkedNames.has(name) && styles.pillSelected)}
                      >
                        <span>+ #{name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div {...stylex.props(styles.section)}>
                <button
                  type="button"
                  onClick={() => toggleSection('recommended')}
                  {...stylex.props(styles.sectionHeader)}
                >
                  <span {...stylex.props(styles.sectionTitle)} style={{ color: praxisVars.textMuted }}>
                    RECOMMENDED
                  </span>
                  {expanded.recommended ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {expanded.recommended && (
                  <div {...stylex.props(styles.chipsWrap)}>{recommendedTags.map(renderChip)}</div>
                )}
              </div>

              <div {...stylex.props(styles.section)}>
                <button
                  type="button"
                  onClick={() => toggleSection('recent')}
                  {...stylex.props(styles.sectionHeader)}
                >
                  <span {...stylex.props(styles.sectionTitle)} style={{ color: praxisVars.textMuted }}>
                    RECENT
                  </span>
                  {expanded.recent ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {expanded.recent && (
                  <div {...stylex.props(styles.chipsWrap)}>{recentResolved.map(renderChip)}</div>
                )}
              </div>
            </>
          )}

          {tagGroups.map((grp) => {
            const grpTags = filteredTags.filter((t) => t.group_id === grp.id);
            const openSection = qLower ? grpTags.length > 0 : Boolean(expanded[`grp-${grp.id}`]);
            return (
              <div key={grp.id} {...stylex.props(styles.section)}>
                <button
                  type="button"
                  onClick={() => toggleSection(`grp-${grp.id}`)}
                  {...stylex.props(styles.sectionHeader)}
                >
                  <span
                    {...stylex.props(styles.sectionTitle)}
                    style={{ color: grp.color || praxisVars.accentPrimary }}
                  >
                    {grp.name} ({grpTags.length})
                  </span>
                  {openSection ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {openSection && (
                  <div {...stylex.props(styles.chipsWrap)}>
                    {grpTags.length === 0 ? (
                      <PraxisText size="xs" color="secondary">
                        No tags in group yet
                      </PraxisText>
                    ) : (
                      grpTags.map(renderChip)
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <div {...stylex.props(styles.section)}>
            <button
              type="button"
              onClick={() => toggleSection('uncategorized')}
              {...stylex.props(styles.sectionHeader)}
            >
              <span {...stylex.props(styles.sectionTitle)} style={{ color: praxisVars.textMuted }}>
                UNCATEGORIZED ({uncategorized.length})
              </span>
              {(qLower ? uncategorized.length > 0 : expanded.uncategorized) ? (
                <ChevronDown size={14} />
              ) : (
                <ChevronRight size={14} />
              )}
            </button>
            {(qLower ? uncategorized.length > 0 : expanded.uncategorized) && (
              <div {...stylex.props(styles.chipsWrap)}>{uncategorized.map(renderChip)}</div>
            )}
          </div>
        </div>
      </div>
    </StudioDialog>
  );
};
