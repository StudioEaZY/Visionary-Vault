import React, { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { GitFork, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisIconButton,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
  PraxisHeading,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import { vaultTransport, type GraphNeighborhoodDto } from '../transport';

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    padding: '12px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
  },
  bodyGrid: {
    flex: 1,
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) 290px',
    gap: '10px',
  },
  canvasBox: {
    width: '100%',
    height: '100%',
    minHeight: '320px',
    position: 'relative',
    borderRadius: praxisVars.radiusInner,
    overflow: 'hidden',
  },
  sidebarCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    overflowY: 'auto',
    minHeight: 0,
  },
});

export const RelationsGraphView: React.FC = () => {
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const addRelation = useVaultStore((s) => s.addRelation);
  const removeRelation = useVaultStore((s) => s.removeRelation);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);

  const loadedCards = useMemo(() => Object.values(cardsByIndex), [cardsByIndex]);
  const initialCenterId =
    selectedIds[0] !== undefined
      ? String(selectedIds[0])
      : loadedCards[0]
        ? String(loadedCards[0].id)
        : '';

  const [centerKind, setCenterKind] = useState('entry');
  const [centerId, setCenterId] = useState(initialCenterId);
  const [depth, setDepth] = useState('2');
  const [graph, setGraph] = useState<GraphNeighborhoodDto | null>(null);
  const [loading, setLoading] = useState(false);

  const [predicate, setPredicate] = useState('related_to');
  const [targetKind, setTargetKind] = useState('entry');
  const [targetId, setTargetId] = useState('');

  useEffect(() => {
    if (!centerId && initialCenterId) {
      setCenterId(initialCenterId);
    }
  }, [centerId, initialCenterId]);

  const loadGraph = async () => {
    if (!centerId.trim()) return;
    setLoading(true);
    try {
      const res = await vaultTransport.query<GraphNeighborhoodDto>('relation.graph_neighborhood', {
        center_kind: centerKind,
        center_id: centerId.trim(),
        depth: Number(depth),
      });
      setGraph(res);
    } catch {
      setGraph(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGraph();
  }, [centerKind, centerId, depth]);

  const cardMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of loadedCards) {
      m.set(`entry:${c.id}`, c.title);
    }
    return m;
  }, [loadedCards]);

  const positioned = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    const cx = 360;
    const cy = 220;
    const centerKey = `${centerKind}:${centerId}`;
    const others = nodes.filter((n) => n.key !== centerKey);
    const coords = new Map<string, { x: number; y: number }>();
    for (const n of nodes) {
      if (n.key === centerKey) {
        coords.set(n.key, { x: cx, y: cy });
      }
    }
    others.forEach((n, idx) => {
      const angle = (idx / Math.max(1, others.length)) * Math.PI * 2;
      const radius = 145 + (idx % 2) * 32;
      coords.set(n.key, {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      });
    });
    return { nodes, coords };
  }, [graph, centerKind, centerId]);

  const handleAddEdge = async () => {
    if (!centerId.trim() || !targetId.trim() || !predicate.trim()) return;
    await addRelation({
      subject_kind: centerKind,
      subject_id: centerId.trim(),
      predicate: predicate.trim(),
      object_kind: targetKind,
      object_id: targetId.trim(),
    });
    setTargetId('');
    await loadGraph();
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(sharedStyles.rowBetween)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <GitFork size={16} color={praxisVars.accentPrimary} />
          <PraxisHeading level={4}>Subject–Predicate–Object Knowledge Graph</PraxisHeading>
          {graph && (
            <PraxisBadge
              label={`${graph.nodes.length} Nodes · ${graph.edges.length} Edges`}
              variant="info"
            />
          )}
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          {loadedCards.length > 0 && (
            <PraxisSelect
              size="sm"
              ariaLabel="Select center entry"
              value={centerKind === 'entry' ? centerId : ''}
              options={[
                { value: '', label: 'Center entry...' },
                ...loadedCards.slice(0, 60).map((c) => ({
                  value: String(c.id),
                  label: `#${c.id} ${c.title}`,
                })),
              ]}
              onChange={(val) => {
                if (val) {
                  setCenterKind('entry');
                  setCenterId(val);
                }
              }}
            />
          )}
          <PraxisSelect
            size="sm"
            ariaLabel="Graph depth"
            value={depth}
            options={[
              { value: '1', label: 'Depth 1' },
              { value: '2', label: 'Depth 2' },
              { value: '3', label: 'Depth 3' },
            ]}
            onChange={setDepth}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<RefreshCw size={13} />}
            ariaLabel="Refresh knowledge graph"
            onClick={() => void loadGraph()}
          />
        </div>
      </div>

      <div {...stylex.props(styles.bodyGrid)}>
        <PraxisSurface variant="inset" padding="none" noise={false}>
          <div {...stylex.props(styles.canvasBox)}>
            {!centerId ? (
              <div style={{ padding: 24 }}>
                <PraxisText size="sm" color="secondary">
                  Select an entry in the gallery or enter an entity ID on the right to explore relations.
                </PraxisText>
              </div>
            ) : loading && !graph ? (
              <div style={{ padding: 24 }}>
                <PraxisText size="sm" color="secondary">
                  Loading neighborhood graph...
                </PraxisText>
              </div>
            ) : (
              <svg viewBox="0 0 720 440" style={{ width: '100%', height: '100%' }}>
                {(graph?.edges ?? []).map((e) => {
                  const from = positioned.coords.get(e.subject);
                  const to = positioned.coords.get(e.object);
                  if (!from || !to) return null;
                  const mx = (from.x + to.x) / 2;
                  const my = (from.y + to.y) / 2;
                  return (
                    <g key={e.id}>
                      <line
                        x1={from.x}
                        y1={from.y}
                        x2={to.x}
                        y2={to.y}
                        stroke="rgba(148, 163, 184, 0.45)"
                        strokeWidth={1.6}
                      />
                      <text
                        x={mx}
                        y={my - 4}
                        textAnchor="middle"
                        fill="#94a3b8"
                        fontSize="10"
                      >
                        {e.predicate}
                      </text>
                    </g>
                  );
                })}
                {positioned.nodes.map((n) => {
                  const pt = positioned.coords.get(n.key);
                  if (!pt) return null;
                  const isCenter = n.key === `${centerKind}:${centerId}`;
                  const label = cardMap.get(n.key) ?? n.key;
                  return (
                    <g
                      key={n.key}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        setCenterKind(n.kind);
                        setCenterId(n.id);
                        if (n.kind === 'entry') {
                          const num = Number(n.id);
                          if (Number.isFinite(num)) void selectEntry(num, 0);
                        }
                      }}
                      onDoubleClick={() => {
                        if (n.kind === 'entry') {
                          const num = Number(n.id);
                          if (Number.isFinite(num)) openLightbox(num);
                        }
                      }}
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isCenter ? 24 : 17}
                        fill={isCenter ? '#2563eb' : '#1e293b'}
                        stroke={isCenter ? '#93c5fd' : '#475569'}
                        strokeWidth={2}
                      />
                      <text
                        x={pt.x}
                        y={pt.y + 34}
                        textAnchor="middle"
                        fill="#e2e8f0"
                        fontSize="11"
                      >
                        {label.length > 22 ? `${label.slice(0, 21)}…` : label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </PraxisSurface>

        <div {...stylex.props(styles.sidebarCol)}>
          <PraxisSurface variant="panel" padding="sm">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PraxisText size="xs" weight="semibold">
                Add Semantic Link from {centerKind}:{centerId || '?'}
              </PraxisText>
              <PraxisTextInput
                value={predicate}
                onChange={setPredicate}
                placeholder="Predicate (e.g. reference_for, variant_of)"
                ariaLabel="Relation predicate"
              />
              <PraxisSelect
                size="sm"
                ariaLabel="Target entity kind"
                value={targetKind}
                options={[
                  { value: 'entry', label: 'entry' },
                  { value: 'tag', label: 'tag' },
                  { value: 'folder', label: 'folder' },
                ]}
                onChange={setTargetKind}
                fullWidth
              />
              {targetKind === 'entry' && loadedCards.length > 0 ? (
                <PraxisSelect
                  size="sm"
                  ariaLabel="Target entry"
                  value={targetId}
                  options={[
                    { value: '', label: 'Pick target entry...' },
                    ...loadedCards.slice(0, 60).map((c) => ({
                      value: String(c.id),
                      label: `#${c.id} ${c.title}`,
                    })),
                  ]}
                  onChange={setTargetId}
                  fullWidth
                />
              ) : (
                <PraxisTextInput
                  value={targetId}
                  onChange={setTargetId}
                  placeholder="Target ID..."
                  ariaLabel="Target entity ID"
                />
              )}
              <PraxisButton
                label="Add Relation"
                variant="primary"
                icon={<Plus size={13} />}
                isDisabled={!centerId || !targetId.trim() || !predicate.trim()}
                onClick={() => void handleAddEdge()}
              />
            </div>
          </PraxisSurface>

          <PraxisSurface variant="panel" padding="sm">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <PraxisText size="xs" weight="semibold">
                Edges ({graph?.edges.length ?? 0})
              </PraxisText>
              {(graph?.edges ?? []).length === 0 ? (
                <PraxisText size="xs" color="secondary">
                  No edges around this node yet.
                </PraxisText>
              ) : (
                (graph?.edges ?? []).map((e) => (
                  <div key={e.id} {...stylex.props(sharedStyles.rowBetween)}>
                    <PraxisText size="xs" maxLines={1}>
                      {e.subject} —[{e.predicate}]→ {e.object}
                    </PraxisText>
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={11} />}
                      ariaLabel={`Remove edge ${e.id}`}
                      onClick={() => {
                        void removeRelation(e.id).then(() => loadGraph());
                      }}
                    />
                  </div>
                ))
              )}
            </div>
          </PraxisSurface>
        </div>
      </div>
    </div>
  );
};
