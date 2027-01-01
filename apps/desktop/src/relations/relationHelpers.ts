import type { RelationDto, RelationKind } from '../transport/types';

export type CanonicalRelationPredicate = 'sequence_next' | 'derived_from' | 'references';

export interface RelationTypeMeta {
  kind: RelationKind;
  label: string;
  shortLabel: string;
  predicate: CanonicalRelationPredicate;
  color: string;
  strokeDasharray?: string;
}

export const RELATION_TYPES: Record<RelationKind, RelationTypeMeta> = {
  sequence: {
    kind: 'sequence',
    label: 'Sequence',
    shortLabel: 'Sequence',
    predicate: 'sequence_next',
    color: '#6366f1',
  },
  source_variant: {
    kind: 'source_variant',
    label: 'Source / Variant',
    shortLabel: 'Source',
    predicate: 'derived_from',
    color: '#14b8a6',
    strokeDasharray: '6 4',
  },
  reference: {
    kind: 'reference',
    label: 'Reference',
    shortLabel: 'Reference',
    predicate: 'references',
    color: '#f59e0b',
    strokeDasharray: '2 4',
  },
};

export function normalizeRelationKind(predicate: string, explicitKind?: string): RelationKind {
  if (explicitKind === 'sequence' || explicitKind === 'source_variant' || explicitKind === 'reference') {
    return explicitKind;
  }
  const p = predicate.trim().toLowerCase();
  if (p === 'sequence_next' || p === 'sequence' || p === 'next_in_sequence') {
    return 'sequence';
  }
  if (p === 'derived_from' || p === 'variant_of' || p === 'same_source' || p === 'source_of') {
    return 'source_variant';
  }
  return 'reference';
}

export function resolveRelationPeer(
  rel: RelationDto,
  selfEntryId: number,
): {
  direction: 'out' | 'in';
  peerKind: string;
  peerId: string;
  peerEntryId: number | null;
  peerLabel: string;
  relationKind: RelationKind;
} {
  const selfStr = String(selfEntryId);
  const isOut = rel.subject_kind === 'entry' && rel.subject_id === selfStr;
  const peerKind = isOut ? rel.object_kind : rel.subject_kind;
  const peerId = isOut ? rel.object_id : rel.subject_id;
  const rawLabel = isOut ? rel.object_label : rel.subject_label;
  const peerEntryId = peerKind === 'entry' ? Number.parseInt(peerId, 10) : null;
  const validPeerId = peerEntryId !== null && Number.isFinite(peerEntryId) ? peerEntryId : null;
  return {
    direction: isOut ? 'out' : 'in',
    peerKind,
    peerId,
    peerEntryId: validPeerId,
    peerLabel: (rawLabel && rawLabel.trim()) || `${peerKind}:${peerId}`,
    relationKind: normalizeRelationKind(rel.predicate, rel.relation_kind),
  };
}

export function parseRelationMetaLabel(raw?: string): string | null {
  if (!raw || raw === '{}') return null;
  try {
    const parsed = JSON.parse(raw) as { label?: unknown; role?: unknown };
    if (typeof parsed.label === 'string' && parsed.label.trim()) return parsed.label.trim();
    if (typeof parsed.role === 'string' && parsed.role.trim()) return parsed.role.trim();
    return null;
  } catch {
    return null;
  }
}

export const SOURCE_FILE_EXTS = new Set([
  'afphoto',
  'afdesign',
  'afpub',
  'af',
  'psd',
  'psb',
  'ai',
  'fig',
  'sketch',
  'kra',
  'ora',
  'blend',
  'c4d',
  'max',
  'ma',
  'mb',
  'spp',
  'sbs',
  'procreate',
]);
