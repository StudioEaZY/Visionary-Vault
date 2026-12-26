import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { GitFork, Plus, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import {
  PraxisBadge,
  PraxisButton,
  PraxisHeading,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSelect,
  PraxisSurface,
  PraxisText,
  PraxisTextInput,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type GraphNeighborhoodDto,
  type GraphOverviewDto,
  type GraphOverviewNodeDto,
} from '../transport';

type GraphMode = 'overview' | 'focus';
type DegreeFilter = 'all' | 'orphans' | 'few' | 'connected';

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
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  filterRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'wrap',
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '4px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '11.5px',
    fontFamily: praxisVars.fontUi,
    cursor: 'pointer',
    ':hover': {
      color: praxisVars.textPrimary,
      borderColor: praxisVars.borderStrong,
    },
  },
  chipActive: {
    backgroundColor: praxisVars.accentSoft,
    borderColor: praxisVars.accentPrimary,
    color: praxisVars.textPrimary,
    fontWeight: 600,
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
    userSelect: 'none',
    touchAction: 'none',
  },
  tooltip: {
    position: 'absolute',
    pointerEvents: 'none',
    zIndex: 30,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '7px 9px',
    borderRadius: '9px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfaceElevated,
    boxShadow: '0 10px 28px rgba(0, 0, 0, 0.42)',
    maxWidth: '250px',
    fontFamily: praxisVars.fontUi,
  },
  sidebarCol: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    overflowY: 'auto',
    minHeight: 0,
  },
  hintBar: {
    position: 'absolute',
    left: '10px',
    bottom: '8px',
    zIndex: 10,
    pointerEvents: 'none',
    padding: '3px 8px',
    borderRadius: '6px',
    backgroundColor: 'rgba(10, 12, 18, 0.55)',
    color: praxisVars.textSecondary,
    fontSize: '10.5px',
    fontFamily: praxisVars.fontUi,
  },
});

const KIND_COLOR: Record<string, string> = {
  entry: '#38bdf8',
  tag: '#a855f7',
  folder: '#f59e0b',
  color: '#ec4899',
  domain: '#22c55e',
};

const ALL_GRAPH_LAYERS = ['explicit', 'tags', 'folders', 'colors', 'domains'] as const;
type GraphLayer = (typeof ALL_GRAPH_LAYERS)[number];
const LAYER_LABELS: Record<GraphLayer, string> = {
  explicit: 'Explicit',
  tags: 'Tags',
  folders: 'Folders',
  colors: 'Colors',
  domains: 'Domains',
};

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

  const [mode, setMode] = useState<GraphMode>('overview');
  const [degreeFilter, setDegreeFilter] = useState<DegreeFilter>('all');
  const [activeLayers, setActiveLayers] = useState<GraphLayer[]>([
    'explicit',
    'tags',
    'folders',
    'colors',
    'domains',
  ]);
  const [search, setSearch] = useState('');
  const [targetFilter, setTargetFilter] = useState('');
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const nodeDragRef = useRef<{
    key: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
    moved: boolean;
  } | null>(null);
  const allTags = useVaultStore((s) => s.tags);
  const allFolders = useVaultStore((s) => s.folders);

  const [centerKind, setCenterKind] = useState('entry');
  const [centerId, setCenterId] = useState(initialCenterId);
  const [depth, setDepth] = useState('2');

  const [overview, setOverview] = useState<GraphOverviewDto | null>(null);
  const [neighborhood, setNeighborhood] = useState<GraphNeighborhoodDto | null>(null);
  const [loading, setLoading] = useState(false);

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);

  const [cam, setCam] = useState({ x: 0, y: 0, k: 1 });
  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{ x: number; y: number; camX: number; camY: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const [predicate, setPredicate] = useState('related_to');
  const [targetKind, setTargetKind] = useState('entry');
  const [targetId, setTargetId] = useState('');

  useEffect(() => {
    if (!centerId && initialCenterId) {
      setCenterId(initialCenterId);
    }
  }, [centerId, initialCenterId]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const maxDegree =
        degreeFilter === 'orphans' ? 0 : degreeFilter === 'few' ? 2 : undefined;
      const res = await vaultTransport.query<GraphOverviewDto>('relation.graph_overview', {
        limit: 280,
        max_degree: maxDegree,
        layers: activeLayers,
      });
      setOverview(res);
    } catch {
      setOverview(null);
    } finally {
      setLoading(false);
    }
  }, [degreeFilter, activeLayers]);

  const loadNeighborhood = useCallback(async () => {
    if (!centerId.trim()) return;
    setLoading(true);
    try {
      const res = await vaultTransport.query<GraphNeighborhoodDto>('relation.graph_neighborhood', {
        center_kind: centerKind,
        center_id: centerId.trim(),
        depth: Number(depth),
        layers: activeLayers,
      });
      setNeighborhood(res);
    } catch {
      setNeighborhood(null);
    } finally {
      setLoading(false);
    }
  }, [centerKind, centerId, depth, activeLayers]);

  useEffect(() => {
    if (mode === 'overview') {
      void loadOverview();
    } else {
      void loadNeighborhood();
    }
  }, [mode, loadOverview, loadNeighborhood]);

  const cardMap = useMemo(() => {
    const m = new Map<string, { title: string; ext: string; thumb_key: string; color?: string }>();
    for (const c of loadedCards) {
      m.set(`entry:${c.id}`, {
        title: c.title,
        ext: c.ext,
        thumb_key: c.thumb_key,
        color: c.top_colors[0],
      });
    }
    return m;
  }, [loadedCards]);

  // Normalize active nodes & edges across Overview and Focus modes.
  const activeGraph = useMemo(() => {
    if (mode === 'focus') {
      const rawNodes = neighborhood?.nodes ?? [];
      const rawEdges = neighborhood?.edges ?? [];
      const degMap = new Map<string, number>();
      for (const e of rawEdges) {
        degMap.set(e.subject, (degMap.get(e.subject) ?? 0) + 1);
        degMap.set(e.object, (degMap.get(e.object) ?? 0) + 1);
      }
      const nodes: GraphOverviewNodeDto[] = rawNodes.map((n) => {
        const meta = cardMap.get(n.key);
        return {
          key: n.key,
          kind: n.kind,
          id: n.id,
          label: meta?.title ?? n.key,
          ext: meta?.ext,
          thumb_key: meta?.thumb_key,
          color: meta?.color ?? null,
          degree: degMap.get(n.key) ?? 0,
        };
      });
      return { nodes, edges: rawEdges };
    }

    const rawNodes = overview?.nodes ?? [];
    const rawEdges = overview?.edges ?? [];
    let filtered = rawNodes;
    if (degreeFilter === 'orphans') {
      filtered = rawNodes.filter((n) => n.kind === 'entry' && n.degree === 0);
    } else if (degreeFilter === 'few') {
      const entryIds = new Set(
        rawNodes
          .filter((n) => n.kind === 'entry' && n.degree >= 1 && n.degree <= 2)
          .map((n) => n.key),
      );
      const neighborKeys = new Set<string>();
      for (const e of rawEdges) {
        if (entryIds.has(e.subject)) neighborKeys.add(e.object);
        if (entryIds.has(e.object)) neighborKeys.add(e.subject);
      }
      filtered = rawNodes.filter((n) => entryIds.has(n.key) || neighborKeys.has(n.key));
    } else if (degreeFilter === 'connected') {
      filtered = rawNodes.filter((n) => n.degree >= 1);
    }

    const keptKeys = new Set(filtered.map((n) => n.key));
    const edges = rawEdges.filter((e) => keptKeys.has(e.subject) && keptKeys.has(e.object));
    return { nodes: filtered, edges };
  }, [mode, neighborhood, overview, degreeFilter, cardMap]);

  const searchQuery = search.trim().toLowerCase();
  const matchingKeys = useMemo(() => {
    if (!searchQuery) return null;
    const set = new Set<string>();
    for (const n of activeGraph.nodes) {
      const hay = `${n.label ?? ''} ${n.key} ${n.ext ?? ''}`.toLowerCase();
      if (hay.includes(searchQuery)) set.add(n.key);
    }
    return set;
  }, [activeGraph.nodes, searchQuery]);

  // Deterministic radial layout: connected hubs near center, orphans arranged in a clean outer grid/ring.
  const layout = useMemo(() => {
    const coords = new Map<string, { x: number; y: number }>();
    const nodes = activeGraph.nodes;

    if (mode === 'focus') {
      const centerKey = `${centerKind}:${centerId}`;
      const others = nodes.filter((n) => n.key !== centerKey);
      coords.set(centerKey, { x: 0, y: 0 });
      others.forEach((n, idx) => {
        const angle = (idx / Math.max(1, others.length)) * Math.PI * 2;
        const r = 155 + (idx % 2) * 34;
        coords.set(n.key, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
      });
      return coords;
    }

    const connected = nodes
      .filter((n) => n.degree > 0)
      .sort((a, b) => b.degree - a.degree);
    const orphans = nodes.filter((n) => n.degree === 0);

    // Golden-angle spiral for connected nodes keeps hubs centered without overlap.
    const golden = Math.PI * (3 - Math.sqrt(5));
    connected.forEach((n, i) => {
      const r = i === 0 && connected.length > 1 ? 0 : 48 + Math.sqrt(i + 0.5) * 38;
      const theta = i * golden;
      coords.set(n.key, { x: Math.cos(theta) * r, y: Math.sin(theta) * r });
    });

    const maxConnR =
      connected.length > 0 ? 48 + Math.sqrt(connected.length + 0.5) * 38 + 80 : 0;

    if (connected.length === 0) {
      // Pure orphan view: tidy centered grid so every file is easy to scan & pick.
      const cols = Math.max(1, Math.ceil(Math.sqrt(orphans.length * 1.45)));
      const spacingX = 48;
      const spacingY = 44;
      const rows = Math.ceil(orphans.length / cols);
      orphans.forEach((n, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        coords.set(n.key, {
          x: (col - (cols - 1) / 2) * spacingX,
          y: (row - (rows - 1) / 2) * spacingY,
        });
      });
    } else {
      // Outer ring(s) of orphans surrounding connected clusters.
      const perRingBase = Math.max(16, Math.floor((2 * Math.PI * Math.max(220, maxConnR)) / 36));
      let idx = 0;
      let ring = 0;
      while (idx < orphans.length) {
        const cap = perRingBase + ring * 10;
        const slice = orphans.slice(idx, idx + cap);
        const r = Math.max(220, maxConnR) + ring * 44;
        slice.forEach((n, j) => {
          const angle = (j / Math.max(1, slice.length)) * Math.PI * 2;
          coords.set(n.key, { x: Math.cos(angle) * r, y: Math.sin(angle) * r });
        });
        idx += cap;
        ring += 1;
      }
    }

    return coords;
  }, [activeGraph.nodes, mode, centerKind, centerId]);

  const neighborSet = useMemo(() => {
    const s = new Set<string>();
    if (!hoveredKey) return s;
    s.add(hoveredKey);
    for (const e of activeGraph.edges) {
      if (e.subject === hoveredKey) s.add(e.object);
      if (e.object === hoveredKey) s.add(e.subject);
    }
    return s;
  }, [hoveredKey, activeGraph.edges]);

  const hoveredNode = useMemo(
    () => (hoveredKey ? activeGraph.nodes.find((n) => n.key === hoveredKey) ?? null : null),
    [hoveredKey, activeGraph.nodes],
  );

  const focusedEdges = useMemo(() => {
    const key = `${centerKind}:${centerId}`;
    return activeGraph.edges.filter((e) => e.subject === key || e.object === key);
  }, [activeGraph.edges, centerKind, centerId]);

  const refresh = () => {
    if (mode === 'overview') void loadOverview();
    else void loadNeighborhood();
  };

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
    refresh();
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - (rect.left + rect.width / 2);
    const my = e.clientY - (rect.top + rect.height / 2);
    setCam((prev) => {
      const nextK = Math.max(0.2, Math.min(4.5, prev.k * Math.exp(-e.deltaY * 0.0016)));
      const ratio = nextK / prev.k;
      return {
        k: nextK,
        x: mx - (mx - prev.x) * ratio,
        y: my - (my - prev.y) * ratio,
      };
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest('g[data-node]')) return;
    panRef.current = { x: e.clientX, y: e.clientY, camX: cam.x, camY: cam.y };
    setIsPanning(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events.
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (canvasRef.current && hoveredKey) {
      const rect = canvasRef.current.getBoundingClientRect();
      setTooltipPos({ x: e.clientX - rect.left + 14, y: e.clientY - rect.top + 14 });
    }
    if (nodeDragRef.current) {
      const nd = nodeDragRef.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      const svgScaleX = rect && rect.width > 0 ? 920 / rect.width : 1;
      const svgScaleY = rect && rect.height > 0 ? 600 / rect.height : 1;
      const rawDx = (e.clientX - nd.startX) * svgScaleX / cam.k;
      const rawDy = (e.clientY - nd.startY) * svgScaleY / cam.k;
      if (Math.hypot(e.clientX - nd.startX, e.clientY - nd.startY) > 3) {
        nd.moved = true;
      }
      setNodeOffsets((prev) => ({
        ...prev,
        [nd.key]: { dx: nd.origDx + rawDx, dy: nd.origDy + rawDy },
      }));
      return;
    }
    const p = panRef.current;
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    setCam((prev) => ({
      ...prev,
      x: p.camX + dx,
      y: p.camY + dy,
    }));
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (nodeDragRef.current) {
      nodeDragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured.
      }
      return;
    }
    if (!panRef.current) return;
    panRef.current = null;
    setIsPanning(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured.
    }
  };

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <GitFork size={16} color={praxisVars.accentPrimary} />
          <PraxisHeading level={4}>Relationship Graph</PraxisHeading>
          <PraxisBadge
            label={`${activeGraph.nodes.length} shown · ${activeGraph.edges.length} edges`}
            variant="info"
          />
          {mode === 'overview' && overview?.truncated && (
            <PraxisBadge label={`Top 280 of ${overview.total_entries}`} variant="warning" />
          )}
        </div>

        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisSegmented<GraphMode>
            ariaLabel="Graph view mode"
            value={mode}
            onChange={(val) => {
              setMode(val);
              setCam({ x: 0, y: 0, k: 1 });
            }}
            options={[
              { value: 'overview', label: 'All Files' },
              { value: 'focus', label: 'Focus Node' },
            ]}
          />
          {mode === 'focus' && (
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
          )}
          <div style={{ width: 170 }}>
            <PraxisTextInput
              type="search"
              value={search}
              onChange={setSearch}
              placeholder="Find file in graph..."
              ariaLabel="Search graph nodes"
            />
          </div>
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<RotateCcw size={13} />}
            ariaLabel="Reset graph view"
            onClick={() => setCam({ x: 0, y: 0, k: 1 })}
          />
          <PraxisIconButton
            size="sm"
            variant="secondary"
            icon={<RefreshCw size={13} />}
            ariaLabel="Refresh knowledge graph"
            onClick={refresh}
          />
        </div>
      </div>

      <div {...stylex.props(styles.filterRow)}>
        {ALL_GRAPH_LAYERS.map((layer) => {
          const on = activeLayers.includes(layer);
          return (
            <button
              key={layer}
              type="button"
              onClick={() => {
                setActiveLayers((prev) => {
                  if (prev.includes(layer)) {
                    return prev.length > 1 ? prev.filter((l) => l !== layer) : prev;
                  }
                  return [...prev, layer];
                });
              }}
              {...stylex.props(styles.chip, on && styles.chipActive)}
            >
              {LAYER_LABELS[layer]}
            </button>
          );
        })}
        {Object.keys(nodeOffsets).length > 0 && (
          <button
            type="button"
            onClick={() => setNodeOffsets({})}
            {...stylex.props(styles.chip)}
          >
            Reset Pins
          </button>
        )}
      </div>

      {mode === 'overview' && (
        <div {...stylex.props(styles.filterRow)}>
          {(
            [
              { id: 'all', label: `All (${overview?.total_entries ?? 0})` },
              { id: 'orphans', label: `Orphans · 0 (${overview?.orphan_count ?? 0})` },
              { id: 'few', label: `Few Links · 1–2 (${overview?.low_degree_count ?? 0})` },
              { id: 'connected', label: `Connected (${overview?.connected_count ?? 0})` },
            ] as Array<{ id: DegreeFilter; label: string }>
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setDegreeFilter(chip.id);
                setCam({ x: 0, y: 0, k: 1 });
              }}
              {...stylex.props(styles.chip, degreeFilter === chip.id && styles.chipActive)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      <div {...stylex.props(styles.bodyGrid)}>
        <PraxisSurface variant="inset" padding="none" noise={false}>
          <div
            ref={canvasRef}
            {...stylex.props(styles.canvasBox)}
            style={{ cursor: isPanning ? 'grabbing' : 'grab' }}
            onWheel={handleWheel}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onDoubleClick={(e) => {
              if (!(e.target as HTMLElement).closest('g[data-node]')) {
                setCam({ x: 0, y: 0, k: 1 });
              }
            }}
            onPointerLeave={() => {
              setHoveredKey(null);
              setTooltipPos(null);
            }}
          >
            {loading && activeGraph.nodes.length === 0 ? (
              <div style={{ padding: 24 }}>
                <PraxisText size="sm" color="secondary">
                  Loading relationship graph...
                </PraxisText>
              </div>
            ) : activeGraph.nodes.length === 0 ? (
              <div style={{ padding: 24 }}>
                <PraxisText size="sm" color="secondary">
                  No nodes match the current filter.
                </PraxisText>
              </div>
            ) : (
              <svg viewBox="-460 -300 920 600" style={{ width: '100%', height: '100%', display: 'block' }}>
                <g transform={`translate(${cam.x}, ${cam.y}) scale(${cam.k})`}>
                  {activeGraph.edges.map((e) => {
                    const baseFrom = layout.get(e.subject);
                    const baseTo = layout.get(e.object);
                    if (!baseFrom || !baseTo) return null;
                    const fo = nodeOffsets[e.subject];
                    const toOff = nodeOffsets[e.object];
                    const from = fo ? { x: baseFrom.x + fo.dx, y: baseFrom.y + fo.dy } : baseFrom;
                    const to = toOff ? { x: baseTo.x + toOff.dx, y: baseTo.y + toOff.dy } : baseTo;
                    const isHot = hoveredKey === e.subject || hoveredKey === e.object;
                    const dimmed = hoveredKey !== null && !isHot;
                    const mx = (from.x + to.x) / 2;
                    const my = (from.y + to.y) / 2;
                    return (
                      <g key={e.id} opacity={dimmed ? 0.12 : isHot ? 1 : e.implicit ? 0.42 : 0.65}>
                        <line
                          x1={from.x}
                          y1={from.y}
                          x2={to.x}
                          y2={to.y}
                          stroke={isHot ? praxisVars.accentPrimary : praxisVars.borderStrong}
                          strokeWidth={isHot ? 2.2 : e.implicit ? 1.0 : 1.4}
                          strokeDasharray={e.implicit ? '4 3' : undefined}
                        />
                        {(isHot || mode === 'focus') && (
                          <text
                            x={mx}
                            y={my - 4}
                            textAnchor="middle"
                            fill={praxisVars.textSecondary}
                            fontSize="9.5"
                          >
                            {e.predicate}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {activeGraph.nodes.map((n) => {
                    const basePt = layout.get(n.key);
                    if (!basePt) return null;
                    const nOff = nodeOffsets[n.key];
                    const pt = nOff ? { x: basePt.x + nOff.dx, y: basePt.y + nOff.dy } : basePt;
                    const isSelected = n.key === `${centerKind}:${centerId}`;
                    const isHovered = hoveredKey === n.key;
                    const inNeighborhood = hoveredKey === null || neighborSet.has(n.key);
                    const matchesSearch = matchingKeys === null || matchingKeys.has(n.key);
                    const opacity = !inNeighborhood || !matchesSearch ? 0.18 : 1;

                    const baseRadius =
                      n.degree === 0 ? 7 : Math.min(22, 10 + Math.sqrt(n.degree) * 3.5);
                    const radius = isSelected ? baseRadius + 4 : isHovered ? baseRadius + 2 : baseRadius;
                    const fill = isSelected
                      ? praxisVars.accentPrimary
                      : n.kind === 'entry'
                        ? n.degree === 0
                          ? '#475569'
                          : n.color || KIND_COLOR.entry
                        : KIND_COLOR[n.kind] ?? '#94a3b8';

                    const showLabel =
                      mode === 'focus' ||
                      isSelected ||
                      isHovered ||
                      (matchingKeys !== null && matchesSearch && matchingKeys.size <= 30) ||
                      n.degree >= 3 ||
                      cam.k >= 1.6;
                    const label = n.label ?? n.key;

                    return (
                      <g
                        key={n.key}
                        data-node="1"
                        opacity={opacity}
                        style={{ cursor: 'pointer' }}
                        onPointerEnter={() => setHoveredKey(n.key)}
                        onPointerLeave={() => setHoveredKey(null)}
                        onPointerDown={(ev) => {
                          if (ev.button !== 0) return;
                          ev.stopPropagation();
                          const existing = nodeOffsets[n.key] ?? { dx: 0, dy: 0 };
                          nodeDragRef.current = {
                            key: n.key,
                            startX: ev.clientX,
                            startY: ev.clientY,
                            origDx: existing.dx,
                            origDy: existing.dy,
                            moved: false,
                          };
                          try {
                            canvasRef.current?.setPointerCapture(ev.pointerId);
                          } catch {
                            // Ignore synthetic events.
                          }
                        }}
                        onClick={(ev) => {
                          setCenterKind(n.kind);
                          setCenterId(n.id);
                          if (n.kind === 'entry') {
                            const num = Number(n.id);
                            if (Number.isFinite(num)) {
                              void selectEntry(num, 0, {
                                ctrl: ev.ctrlKey || ev.metaKey,
                                shift: ev.shiftKey,
                              });
                            }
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
                          r={radius}
                          fill={fill}
                          stroke={
                            isSelected || isHovered
                              ? '#ffffff'
                              : n.degree === 0
                                ? 'rgba(255,255,255,0.2)'
                                : 'rgba(10,12,18,0.85)'
                          }
                          strokeWidth={isSelected ? 2.4 : isHovered ? 2 : 1.2}
                        />
                        {showLabel && (
                          <text
                            x={pt.x}
                            y={pt.y + radius + 12}
                            textAnchor="middle"
                            fill={praxisVars.textPrimary}
                            fontSize="10"
                            style={{ pointerEvents: 'none' }}
                          >
                            {label.length > 20 ? `${label.slice(0, 19)}…` : label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </g>
              </svg>
            )}

            {hoveredNode && tooltipPos && (
              <div
                {...stylex.props(styles.tooltip)}
                style={{
                  left: Math.min(tooltipPos.x, (canvasRef.current?.clientWidth ?? 600) - 260),
                  top: Math.min(tooltipPos.y, (canvasRef.current?.clientHeight ?? 400) - 86),
                }}
              >
                {hoveredNode.kind === 'entry' && hoveredNode.id && (
                  <img
                    src={vaultTransport.resolveThumbUrl(
                      Number(hoveredNode.id),
                      hoveredNode.thumb_key,
                    )}
                    alt=""
                    style={{
                      width: 44,
                      height: 44,
                      objectFit: 'cover',
                      borderRadius: 6,
                      flexShrink: 0,
                      background: 'rgba(255,255,255,0.06)',
                    }}
                  />
                )}
                <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <PraxisText size="xs" weight="semibold" maxLines={1}>
                    {hoveredNode.label ?? hoveredNode.key}
                  </PraxisText>
                  <PraxisText size="xs" color="secondary">
                    {hoveredNode.kind.toUpperCase()}
                    {hoveredNode.ext ? ` · ${hoveredNode.ext.toUpperCase()}` : ''} ·{' '}
                    {hoveredNode.degree === 0
                      ? 'Orphan (0 links)'
                      : `${hoveredNode.degree} link${hoveredNode.degree === 1 ? '' : 's'}`}
                  </PraxisText>
                </div>
              </div>
            )}

            <div {...stylex.props(styles.hintBar)}>
              Scroll to zoom · Drag to pan · Click to inspect · Double-click node for Lightbox
            </div>
          </div>
        </PraxisSurface>

        <div {...stylex.props(styles.sidebarCol)}>
          <PraxisSurface variant="panel" padding="sm">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PraxisText size="xs" weight="semibold">
                Add Link from {centerKind}:{centerId || '?'}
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
              <PraxisTextInput
                value={targetFilter}
                onChange={setTargetFilter}
                placeholder={`Filter ${targetKind} targets...`}
                ariaLabel="Filter target entities"
              />
              {targetKind === 'entry' && loadedCards.length > 0 ? (
                <PraxisSelect
                  size="sm"
                  ariaLabel="Target entry"
                  value={targetId}
                  options={[
                    { value: '', label: 'Pick target entry...' },
                    ...loadedCards
                      .filter(
                        (c) =>
                          !targetFilter.trim() ||
                          c.title.toLowerCase().includes(targetFilter.trim().toLowerCase()) ||
                          String(c.id).includes(targetFilter.trim()),
                      )
                      .slice(0, 80)
                      .map((c) => ({
                        value: String(c.id),
                        label: `#${c.id} ${c.title}`,
                      })),
                  ]}
                  onChange={setTargetId}
                  fullWidth
                />
              ) : targetKind === 'tag' && allTags.length > 0 ? (
                <PraxisSelect
                  size="sm"
                  ariaLabel="Target tag"
                  value={targetId}
                  options={[
                    { value: '', label: 'Pick target tag...' },
                    ...allTags
                      .filter(
                        (t) =>
                          !targetFilter.trim() ||
                          t.name.toLowerCase().includes(targetFilter.trim().toLowerCase()),
                      )
                      .slice(0, 80)
                      .map((t) => ({ value: String(t.id), label: t.name })),
                  ]}
                  onChange={setTargetId}
                  fullWidth
                />
              ) : targetKind === 'folder' && allFolders.length > 0 ? (
                <PraxisSelect
                  size="sm"
                  ariaLabel="Target folder"
                  value={targetId}
                  options={[
                    { value: '', label: 'Pick target folder...' },
                    ...allFolders
                      .filter(
                        (f) =>
                          !targetFilter.trim() ||
                          f.name.toLowerCase().includes(targetFilter.trim().toLowerCase()),
                      )
                      .slice(0, 80)
                      .map((f) => ({ value: f.id, label: f.name })),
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
                Selected Node Edges ({focusedEdges.length})
              </PraxisText>
              {focusedEdges.length === 0 ? (
                <PraxisText size="xs" color="secondary">
                  No links on this node yet. Add one above to connect it.
                </PraxisText>
              ) : (
                focusedEdges.map((e) => (
                  <div key={e.id} {...stylex.props(sharedStyles.rowBetween)}>
                    <PraxisText size="xs" maxLines={1}>
                      {e.subject} -[{e.predicate}]→ {e.object}
                    </PraxisText>
                    <PraxisIconButton
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 size={11} />}
                      ariaLabel={`Remove edge ${e.id}`}
                      onClick={() => {
                        void removeRelation(e.id).then(() => refresh());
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
