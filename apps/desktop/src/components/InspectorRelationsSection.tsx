import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ArrowLeftRight,
  ArrowRight,
  GitBranch,
  Layers,
  Link2,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  PraxisBadge,
  PraxisSegmented,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type EntryCardDto, type EntryDetailDto, type RelationKind, type SequenceDto } from '../transport';
import {
  parseRelationMetaLabel,
  RELATION_TYPES,
  resolveRelationPeer,
} from '../relations/relationHelpers';

export interface InspectorRelationsSectionProps {
  detail: EntryDetailDto;
  onOpenLightbox: (entryId: number) => void;
  onReloadDetail: (entryId: number) => Promise<void>;
  onAddToast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  portableCount?: number;
  onPortImplicit?: () => void;
  portingBusy?: boolean;
  compact?: boolean;
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  group: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  groupHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
  },
  groupTitle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '12px',
    fontWeight: 600,
    color: praxisVars.textPrimary,
  },
  actionLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '2px 7px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    fontSize: '11px',
    fontWeight: 600,
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      backgroundColor: praxisVars.surfaceElevated,
      borderColor: praxisVars.borderStrong,
    },
  },
  seqStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    overflowX: 'auto',
    paddingBottom: '2px',
  },
  seqCard: {
    position: 'relative',
    flexShrink: 0,
    width: '62px',
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    padding: '3px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    cursor: 'pointer',
    textAlign: 'left',
    ':hover': {
      borderColor: praxisVars.accentPrimary,
    },
  },
  seqCardActive: {
    borderColor: '#6366f1',
    boxShadow: '0 0 0 1px rgba(99, 102, 241, 0.5)',
  },
  seqThumb: {
    width: '100%',
    height: '40px',
    borderRadius: '4px',
    objectFit: 'cover',
    display: 'block',
    backgroundColor: praxisVars.surfaceInset,
  },
  seqIdx: {
    position: 'absolute',
    top: '5px',
    left: '5px',
    fontSize: '9.5px',
    fontWeight: 700,
    paddingInline: '4px',
    borderRadius: '999px',
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    color: '#f8fafc',
  },
  seqName: {
    fontSize: '10px',
    color: praxisVars.textSecondary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    width: '100%',
  },
  pillRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '4px 6px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
  },
  pillJump: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    borderWidth: 0,
    backgroundColor: 'transparent',
    padding: 0,
    cursor: 'pointer',
    textAlign: 'left',
    minWidth: 0,
    flex: 1,
    color: praxisVars.textPrimary,
  },
  miniThumb: {
    width: '30px',
    height: '30px',
    borderRadius: '5px',
    objectFit: 'cover',
    flexShrink: 0,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
  },
  refGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
  },
  refTile: {
    position: 'relative',
    width: '54px',
    height: '54px',
    borderRadius: '7px',
    overflow: 'hidden',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfacePanel,
    cursor: 'pointer',
    padding: 0,
  },
  refImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  refRemove: {
    position: 'absolute',
    top: '2px',
    right: '2px',
    width: '16px',
    height: '16px',
    borderRadius: '999px',
    borderWidth: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
    color: '#f8fafc',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
  },
  pickerBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '8px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfacePanel,
  },
  searchResults: {
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
    maxHeight: '170px',
    overflowY: 'auto',
  },
  searchItem: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '4px 6px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: praxisVars.textPrimary,
    cursor: 'pointer',
    textAlign: 'left',
    fontSize: '12px',
    ':hover': {
      backgroundColor: praxisVars.surfaceElevated,
      borderColor: praxisVars.borderSubtle,
    },
  },
});

export const InspectorRelationsSection: React.FC<InspectorRelationsSectionProps> = ({
  detail,
  onOpenLightbox,
  onReloadDetail,
  onAddToast,
  portableCount = 0,
  onPortImplicit,
  portingBusy = false,
  compact = false,
}) => {
  const [sequence, setSequence] = useState<SequenceDto | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerKind, setPickerKind] = useState<RelationKind>('reference');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EntryCardDto[]>([]);
  const searchTimerRef = useRef<number | null>(null);

  const grouped = useMemo(() => {
    const seqRels: ReturnType<typeof resolveRelationPeer>[] = [];
    const sourceRels: Array<{ relId: number; meta: string | null; raw: typeof detail.relations[number]; peer: ReturnType<typeof resolveRelationPeer> }> = [];
    const refRels: Array<{ relId: number; meta: string | null; raw: typeof detail.relations[number]; peer: ReturnType<typeof resolveRelationPeer> }> = [];
    for (const rel of detail.relations) {
      const peer = resolveRelationPeer(rel, detail.id);
      const meta = parseRelationMetaLabel(rel.metadata_json);
      if (peer.relationKind === 'sequence') {
        seqRels.push(peer);
      } else if (peer.relationKind === 'source_variant') {
        sourceRels.push({ relId: rel.id, meta, raw: rel, peer });
      } else {
        refRels.push({ relId: rel.id, meta, raw: rel, peer });
      }
    }
    return { seqRels, sourceRels, refRels };
  }, [detail.id, detail.relations]);

  useEffect(() => {
    let alive = true;
    if (grouped.seqRels.length === 0) {
      setSequence(null);
      return;
    }
    void vaultTransport
      .query<SequenceDto>('relation.get_sequence', { entry_id: detail.id })
      .then((res) => {
        if (alive) setSequence(res && res.items.length > 0 ? res : null);
      })
      .catch(() => {
        if (alive) setSequence(null);
      });
    return () => {
      alive = false;
    };
  }, [detail.id, grouped.seqRels.length, detail.relations.length]);

  useEffect(() => {
    if (!pickerOpen) return;
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => {
      void vaultTransport
        .query<{ window: EntryCardDto[] }>('search.window', {
          text: query.trim() || undefined,
          offset: 0,
          limit: 12,
        })
        .then((res) => {
          setResults((res.window ?? []).filter((c) => c.id !== detail.id));
        })
        .catch(() => setResults([]));
    }, 150);
    return () => {
      if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    };
  }, [pickerOpen, query, detail.id]);

  const linkEntry = async (target: EntryCardDto) => {
    try {
      if (pickerKind === 'sequence') {
        const curIds = sequence?.items.map((it) => it.id) ?? [detail.id];
        const nextIds = curIds.includes(target.id) ? curIds : [...curIds, target.id];
        await vaultTransport.dispatch('relation.chain_sequence', {
          entry_ids: nextIds,
          label: sequence?.label ?? undefined,
          replace_existing: true,
        });
        onAddToast(`Added "${target.title}" to Sequence`, 'success');
      } else if (pickerKind === 'source_variant') {
        await vaultTransport.dispatch('relation.add', {
          subject_kind: 'entry',
          subject_id: String(detail.id),
          predicate: 'derived_from',
          object_kind: 'entry',
          object_id: String(target.id),
        });
        onAddToast(`Linked "${target.title}" as Source`, 'success');
      } else {
        await vaultTransport.dispatch('relation.add', {
          subject_kind: 'entry',
          subject_id: String(detail.id),
          predicate: 'references',
          object_kind: 'entry',
          object_id: String(target.id),
        });
        onAddToast(`Connected "${target.title}" as Reference`, 'success');
      }
      setQuery('');
      setPickerOpen(false);
      await onReloadDetail(detail.id);
    } catch (err) {
      onAddToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const removeRel = async (relationId: number) => {
    try {
      await vaultTransport.dispatch('relation.remove', { relation_id: relationId });
      await onReloadDetail(detail.id);
    } catch (err) {
      onAddToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const swapSourceDirection = async (rel: typeof detail.relations[number]) => {
    try {
      await vaultTransport.dispatch('relation.remove', { relation_id: rel.id });
      await vaultTransport.dispatch('relation.add', {
        subject_kind: rel.object_kind,
        subject_id: rel.object_id,
        predicate: 'derived_from',
        object_kind: rel.subject_kind,
        object_id: rel.subject_id,
      });
      onAddToast('Swapped Source / Variant direction', 'info');
      await onReloadDetail(detail.id);
    } catch (err) {
      onAddToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const reorderSequence = async (fromIdx: number, toIdx: number) => {
    if (!sequence || fromIdx === toIdx) return;
    const ids = sequence.items.map((it) => it.id);
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    try {
      await vaultTransport.dispatch('relation.chain_sequence', {
        entry_ids: ids,
        label: sequence.label ?? undefined,
        replace_existing: true,
      });
      await onReloadDetail(detail.id);
    } catch (err) {
      onAddToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const openPickerFor = (kind: RelationKind) => {
    setPickerKind(kind);
    setPickerOpen(true);
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.groupHead)}>
        <span {...stylex.props(styles.groupTitle)}>
          <GitBranch size={13} color={praxisVars.textMuted} />
          Relations
          <PraxisBadge label={`${detail.relations.length}`} variant="neutral" />
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            {...stylex.props(styles.actionLink)}
          >
            <Plus size={11} />
            <span>Add</span>
          </button>
          {portableCount > 0 && onPortImplicit && (
            <button
              type="button"
              disabled={portingBusy}
              onClick={onPortImplicit}
              {...stylex.props(styles.actionLink)}
            >
              <Link2 size={11} />
              <span>{portingBusy ? 'Porting...' : `Auto (${portableCount})`}</span>
            </button>
          )}
        </div>
      </div>

      {pickerOpen && (
        <div {...stylex.props(styles.pickerBox)}>
          <PraxisSegmented<RelationKind>
            value={pickerKind}
            onChange={setPickerKind}
            options={[
              { value: 'sequence', label: 'Sequence' },
              { value: 'source_variant', label: 'Source' },
              { value: 'reference', label: 'Ref' },
            ]}
          />
          <PraxisTextInput
            value={query}
            onChange={setQuery}
            placeholder="Search asset by name, tag, or note..."
            ariaLabel="Search asset to link"
            clearable
          />
          <div {...stylex.props(styles.searchResults)}>
            {results.length === 0 ? (
              <PraxisText size="xs" color="secondary">
                No matching assets found.
              </PraxisText>
            ) : (
              results.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void linkEntry(c)}
                  {...stylex.props(styles.searchItem)}
                >
                  <img
                    src={vaultTransport.resolveThumbUrl(c.id, c.thumb_key)}
                    alt={c.title}
                    {...stylex.props(styles.miniThumb)}
                  />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.title}
                  </span>
                  <span style={{ fontSize: 10, opacity: 0.65 }}>{c.ext.toUpperCase()}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* 1. Sequence Strip */}
      {(!compact || (sequence && sequence.items.length > 0)) && (
        <div {...stylex.props(styles.group)}>
          <div {...stylex.props(styles.groupHead)}>
            <span {...stylex.props(styles.groupTitle)}>
              <ArrowRight size={12} color={RELATION_TYPES.sequence.color} />
              Sequence {sequence?.items.length ? `(${sequence.items.length})` : ''}
              {sequence?.label ? (
                <PraxisText size="xs" color="secondary">
                  · {sequence.label}
                </PraxisText>
              ) : null}
            </span>
            <div style={{ display: 'flex', gap: 4 }}>
              {sequence && sequence.items.length > 1 && (
                <button
                  type="button"
                  onClick={() => onOpenLightbox(detail.id)}
                  {...stylex.props(styles.actionLink)}
                  style={{ color: RELATION_TYPES.sequence.color, borderColor: `${RELATION_TYPES.sequence.color}55` }}
                >
                  <Play size={10} />
                  <span>Step through</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openPickerFor('sequence')}
                {...stylex.props(styles.actionLink)}
              >
                <Plus size={10} />
              </button>
            </div>
          </div>
          {sequence && sequence.items.length > 0 ? (
            <div {...stylex.props(styles.seqStrip)}>
              {sequence.items.map((item, idx) => (
                <React.Fragment key={item.id}>
                  <button
                    type="button"
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) {
                        void reorderSequence(dragIdx, idx);
                        setDragIdx(null);
                      }
                    }}
                    onClick={() => onOpenLightbox(item.id)}
                    title={`${idx + 1}. ${item.title} (drag to reorder)`}
                    {...stylex.props(styles.seqCard, item.id === detail.id && styles.seqCardActive)}
                  >
                    <span {...stylex.props(styles.seqIdx)}>{idx + 1}</span>
                    <img
                      src={vaultTransport.resolveThumbUrl(item.id, '')}
                      alt={item.title}
                      draggable={false}
                      {...stylex.props(styles.seqThumb)}
                    />
                    <span {...stylex.props(styles.seqName)}>{item.title}</span>
                  </button>
                  {idx < sequence.items.length - 1 && (
                    <ArrowRight size={11} color={RELATION_TYPES.sequence.color} style={{ flexShrink: 0, opacity: 0.7 }} />
                  )}
                </React.Fragment>
              ))}
            </div>
          ) : (
            <PraxisText size="xs" color="secondary">
              No sequence yet. Select items in Gallery, open Relations {'->'} Chain as Sequence, or Alt+Drag.
            </PraxisText>
          )}
        </div>
      )}

      {/* 2. Source / Variant Strip */}
      {(!compact || grouped.sourceRels.length > 0) && (
        <div {...stylex.props(styles.group)}>
          <div {...stylex.props(styles.groupHead)}>
            <span {...stylex.props(styles.groupTitle)}>
              <Layers size={12} color={RELATION_TYPES.source_variant.color} />
              Source / Variant {grouped.sourceRels.length ? `(${grouped.sourceRels.length})` : ''}
            </span>
            <button
              type="button"
              onClick={() => openPickerFor('source_variant')}
              {...stylex.props(styles.actionLink)}
            >
              <Plus size={10} />
            </button>
          </div>
          {grouped.sourceRels.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {grouped.sourceRels.map(({ relId, meta, raw, peer }) => (
                <div key={relId} {...stylex.props(styles.pillRow)}>
                  <button
                    type="button"
                    onClick={() => {
                      if (peer.peerEntryId !== null) onOpenLightbox(peer.peerEntryId);
                    }}
                    {...stylex.props(styles.pillJump)}
                  >
                    {peer.peerEntryId !== null && (
                      <img
                        src={vaultTransport.resolveThumbUrl(peer.peerEntryId, '')}
                        alt={peer.peerLabel}
                        {...stylex.props(styles.miniThumb)}
                      />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 10, color: RELATION_TYPES.source_variant.color, fontWeight: 600 }}>
                        {meta ?? (peer.direction === 'out' ? 'Source Master' : 'Export / Variant')}
                      </div>
                      <div style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {peer.peerLabel}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    title="Swap Source / Variant direction"
                    onClick={() => void swapSourceDirection(raw)}
                    {...stylex.props(styles.actionLink)}
                  >
                    <ArrowLeftRight size={10} />
                  </button>
                  <button
                    type="button"
                    title="Remove relation"
                    onClick={() => void removeRel(relId)}
                    {...stylex.props(styles.actionLink)}
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <PraxisText size="xs" color="secondary">
              Link a working file (.afphoto, .psd, .blend) to its exports or texture maps.
            </PraxisText>
          )}
        </div>
      )}

      {/* 3. Reference Strip */}
      {(!compact || grouped.refRels.length > 0) && (
        <div {...stylex.props(styles.group)}>
          <div {...stylex.props(styles.groupHead)}>
            <span {...stylex.props(styles.groupTitle)}>
              <Link2 size={12} color={RELATION_TYPES.reference.color} />
              Reference {grouped.refRels.length ? `(${grouped.refRels.length})` : ''}
            </span>
            <button
              type="button"
              onClick={() => openPickerFor('reference')}
              {...stylex.props(styles.actionLink)}
            >
              <Plus size={10} />
            </button>
          </div>
          {grouped.refRels.length > 0 ? (
            <div {...stylex.props(styles.refGrid)}>
              {grouped.refRels.map(({ relId, peer }) => (
                <div key={relId} {...stylex.props(styles.refTile)}>
                  <button
                    type="button"
                    title={peer.peerLabel}
                    onClick={() => {
                      if (peer.peerEntryId !== null) onOpenLightbox(peer.peerEntryId);
                    }}
                    style={{ width: '100%', height: '100%', border: 'none', padding: 0, cursor: 'pointer', background: 'transparent' }}
                  >
                    {peer.peerEntryId !== null ? (
                      <img
                        src={vaultTransport.resolveThumbUrl(peer.peerEntryId, '')}
                        alt={peer.peerLabel}
                        {...stylex.props(styles.refImg)}
                      />
                    ) : (
                      <span style={{ fontSize: 10, padding: 4, display: 'block', wordBreak: 'break-word' }}>
                        {peer.peerLabel}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    title="Remove reference"
                    onClick={(e) => {
                      e.stopPropagation();
                      void removeRel(relId);
                    }}
                    {...stylex.props(styles.refRemove)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <PraxisText size="xs" color="secondary">
              Pair mood photos, studies, or loose inspiration across folders.
            </PraxisText>
          )}
        </div>
      )}
    </div>
  );
};
