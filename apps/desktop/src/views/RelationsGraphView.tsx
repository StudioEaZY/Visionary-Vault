import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronLeft,
  ChevronRight,
  GitFork,
  Link2,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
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
import { useI18n } from '../i18n/i18nStore';
import { useVaultStore } from '../store/vaultStore';
import { sharedStyles } from '../styles/shared';
import {
  vaultTransport,
  type GraphNeighborhoodDto,
  type GraphOverviewDto,
  type GraphOverviewNodeDto,
  type RelationKind,
} from '../transport';
import { RelationDropPopover } from '../components/RelationDropPopover';
import {
  normalizeRelationKind,
  RELATION_TYPES,
} from '../relations/relationHelpers';

type GraphMode = 'overview' | 'focus';
type GraphLayout = 'constellation' | 'flow';
type DegreeFilter = 'all' | 'orphans' | 'few' | 'connected';

const IMPLICIT_GRAPH_LAYERS = ['tags', 'folders', 'colors', 'domains'] as const;
const ALL_GRAPH_LAYERS = ['explicit', ...IMPLICIT_GRAPH_LAYERS] as const;
type GraphLayer = (typeof ALL_GRAPH_LAYERS)[number];
const LAYER_LABELS: Record<GraphLayer, string> = {
  explicit: 'Explicit',
  tags: 'Tags',
  folders: 'Folders',
  colors: 'Colors',
  domains: 'Domains',
};

const KIND_COLOR: Record<string, string> = {
  entry: '#38bdf8',
  tag: '#a855f7',
  folder: '#f59e0b',
  color: '#ec4899',
  domain: '#22c55e',
};

interface SimNode {
  key: string;
  kind: string;
  id: string;
  label: string;
  ext?: string;
  thumbKey?: string;
  color: string;
  degree: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  birth: number;
  pinned: boolean;
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    padding: '10px 12px',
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
    padding: '3px 9px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    backgroundColor: praxisVars.surfaceInset,
    color: praxisVars.textSecondary,
    fontSize: '11px',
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
  body: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    gap: '10px',
  },
  canvasWrap: {
    flex: 1,
    minWidth: 0,
    minHeight: '300px',
    position: 'relative',
    borderRadius: praxisVars.radiusInner,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    overflow: 'hidden',
    backgroundColor: praxisVars.surfaceInset,
    userSelect: 'none',
    touchAction: 'none',
  },
  drawer: {
    width: '264px',
    flexShrink: 0,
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
    zIndex: 6,
    pointerEvents: 'none',
    padding: '3px 8px',
    borderRadius: '6px',
    backgroundColor: 'rgba(10, 12, 18, 0.62)',
    color: '#cbd5e1',
    fontSize: '10.5px',
    fontFamily: praxisVars.fontUi,
  },
  hoverCard: {
    position: 'absolute',
    pointerEvents: 'none',
    zIndex: 12,
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '6px 9px',
    borderRadius: '8px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    backgroundColor: praxisVars.surfaceElevated,
    boxShadow: '0 8px 24px rgba(0,0,0,0.42)',
    maxWidth: '240px',
  },
});

export const RelationsGraphView: React.FC = () => {
  const selectedIds = useVaultStore((s) => s.selectedIds);
  const cardsByIndex = useVaultStore((s) => s.cardsByIndex);
  const addRelation = useVaultStore((s) => s.addRelation);
  const { t } = useI18n();
  const removeRelation = useVaultStore((s) => s.removeRelation);
  const openLightbox = useVaultStore((s) => s.openLightbox);
  const selectEntry = useVaultStore((s) => s.selectEntry);
  const addToast = useVaultStore((s) => s.addToast);

  const loadedCards = useMemo(() => Object.values(cardsByIndex), [cardsByIndex]);
  const initialCenterId =
    selectedIds[0] !== undefined
      ? String(selectedIds[0])
      : loadedCards[0]
        ? String(loadedCards[0].id)
        : '';

  // Clean explicit-first default: only real 3-type Relations ON; implicit layers opt-in
  const [mode, setMode] = useState<GraphMode>('overview');
  const [layoutMode, setLayoutMode] = useState<GraphLayout>('constellation');
  const [degreeFilter, setDegreeFilter] = useState<DegreeFilter>('connected');
  const [activeLayers, setActiveLayers] = useState<GraphLayer[]>(['explicit']);
  const [implicitMenuOpen, setImplicitMenuOpen] = useState(false);
  const [enabledKinds, setEnabledKinds] = useState<Record<RelationKind, boolean>>({
    sequence: true,
    source_variant: true,
    reference: true,
  });
  const [search, setSearch] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [connectMode, setConnectMode] = useState(false);
  const [wireDrop, setWireDrop] = useState<{
    source: SimNode;
    target: SimNode;
    x: number;
    y: number;
  } | null>(null);

  const [centerKind, setCenterKind] = useState('entry');
  const [centerId, setCenterId] = useState(initialCenterId);
  const [depth, setDepth] = useState('2');

  const [overview, setOverview] = useState<GraphOverviewDto | null>(null);
  const [neighborhood, setNeighborhood] = useState<GraphNeighborhoodDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [portableCount, setPortableCount] = useState(0);
  const [portingBusy, setPortingBusy] = useState(false);

  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    node: SimNode;
    sx: number;
    sy: number;
  } | null>(null);
  const [predicate, setPredicate] = useState('references');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const nodeMapRef = useRef<Map<string, SimNode>>(new Map());
  const camRef = useRef({ x: 0, y: 0, k: 1 });
  const animStartRef = useRef<number>(performance.now());
  const alphaRef = useRef(1.0);
  const wakeLoopRef = useRef<() => void>(() => {});
  const hoveredKeyRef = useRef<string | null>(null);
  const selectedKeyRef = useRef<string | null>(null);
  const dragRef = useRef<{
    kind: 'pan' | 'node' | 'wire';
    node?: SimNode;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    camX: number;
    camY: number;
  } | null>(null);
  const thumbCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const lastClickRef = useRef<{ key: string; time: number } | null>(null);

  selectedKeyRef.current = selectedNodeKey;

  useEffect(() => {
    if (!centerId && initialCenterId) setCenterId(initialCenterId);
  }, [centerId, initialCenterId]);

  const checkPortable = useCallback(async () => {
    try {
      const res = await vaultTransport.query<{ portable_count: number }>('relation.detect_portable', {});
      setPortableCount(res.portable_count ?? 0);
    } catch {
      setPortableCount(0);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const maxDegree = degreeFilter === 'orphans' ? 0 : degreeFilter === 'few' ? 2 : undefined;
      const res = await vaultTransport.query<GraphOverviewDto>('relation.graph_overview', {
        limit: 260,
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
    if (mode === 'overview') void loadOverview();
    else void loadNeighborhood();
    void checkPortable();
  }, [mode, loadOverview, loadNeighborhood, checkPortable]);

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
    const visibleEdges = rawEdges.filter((e) => {
      if (e.implicit) return true;
      const k = normalizeRelationKind(e.predicate, e.relation_kind);
      return enabledKinds[k];
    });
    let filtered = rawNodes;
    if (degreeFilter === 'connected') {
      const linked = new Set<string>();
      for (const e of visibleEdges) {
        linked.add(e.subject);
        linked.add(e.object);
      }
      filtered = filtered.filter((n) => n.degree > 0 || linked.has(n.key));
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter(
        (n) =>
          (n.label ?? n.key).toLowerCase().includes(q) ||
          n.kind.toLowerCase().includes(q) ||
          n.id.toLowerCase().includes(q),
      );
    }
    const keep = new Set(filtered.map((n) => n.key));
    const edges = visibleEdges.filter((e) => keep.has(e.subject) && keep.has(e.object));
    return { nodes: filtered, edges };
  }, [mode, neighborhood, overview, degreeFilter, search, cardMap, enabledKinds]);

  // Seed simulation nodes partitioned into connected components so clusters separate cleanly.
  useEffect(() => {
    const existing = nodeMapRef.current;
    const sorted = [...activeGraph.nodes].sort((a, b) => {
      if (a.kind === 'entry' && b.kind !== 'entry') return -1;
      if (a.kind !== 'entry' && b.kind === 'entry') return 1;
      return b.degree - a.degree;
    });
    const adj = new Map<string, string[]>();
    for (const n of sorted) adj.set(n.key, []);
    for (const e of activeGraph.edges) {
      adj.get(e.subject)?.push(e.object);
      adj.get(e.object)?.push(e.subject);
    }
    const compOf = new Map<string, number>();
    const compSizes: number[] = [];
    for (const n of sorted) {
      if (compOf.has(n.key)) continue;
      const cid = compSizes.length;
      const queue = [n.key];
      compOf.set(n.key, cid);
      let count = 0;
      while (queue.length > 0) {
        const cur = queue.pop()!;
        count += 1;
        for (const nb of adj.get(cur) ?? []) {
          if (!compOf.has(nb)) {
            compOf.set(nb, cid);
            queue.push(nb);
          }
        }
      }
      compSizes.push(count);
    }
    const multiCount = Math.max(1, compSizes.filter((c) => c > 1).length);
    const compIndex = new Map<number, number>();
    const nextNodes: SimNode[] = sorted.map((n, idx) => {
      const prev = existing.get(n.key);
      const radius = n.kind === 'entry' ? Math.min(20, 10 + Math.sqrt(n.degree) * 2.2) : 8;
      if (prev) {
        return {
          ...prev,
          label: n.label ?? n.key,
          degree: n.degree,
          r: radius,
          color: n.color ?? KIND_COLOR[n.kind] ?? '#94a3b8',
          birth: Math.min(0.95, idx / Math.max(1, sorted.length)),
        };
      }
      const cid = compOf.get(n.key) ?? 0;
      const csize = compSizes[cid] ?? 1;
      const localIdx = compIndex.get(cid) ?? 0;
      compIndex.set(cid, localIdx + 1);
      let anchorX = 0;
      let anchorY = 0;
      if (csize === 1) {
        const oa = idx * 2.3999632;
        const od = 260 + Math.sqrt(idx + 1) * 42;
        anchorX = Math.cos(oa) * od;
        anchorY = Math.sin(oa) * od;
      } else if (multiCount > 1) {
        const ca = (cid / multiCount) * Math.PI * 2;
        const cd = Math.min(340, 110 + multiCount * 28);
        anchorX = Math.cos(ca) * cd;
        anchorY = Math.sin(ca) * cd;
      }
      const angle = localIdx * 2.3999632;
      const dist = csize === 1 ? 0 : 28 + Math.sqrt(localIdx + 1) * 28;
      return {
        key: n.key,
        kind: n.kind,
        id: n.id,
        label: n.label ?? n.key,
        ext: n.ext,
        thumbKey: n.thumb_key,
        color: n.color ?? KIND_COLOR[n.kind] ?? '#94a3b8',
        degree: n.degree,
        x: anchorX + Math.cos(angle) * dist,
        y: anchorY + Math.sin(angle) * dist,
        vx: 0,
        vy: 0,
        r: radius,
        birth: Math.min(0.95, idx / Math.max(1, sorted.length)),
        pinned: false,
      };
    });
    simNodesRef.current = nextNodes;
    const nm = new Map<string, SimNode>();
    for (const s of nextNodes) nm.set(s.key, s);
    nodeMapRef.current = nm;
    alphaRef.current = 0.9;
    animStartRef.current = performance.now();

    // Warm up image thumbnails lazily for entry nodes (capped so 10k vaults stay instant)
    for (const s of nextNodes.slice(0, 140)) {
      if (s.kind !== 'entry' || thumbCacheRef.current.has(s.key)) continue;
      const img = new Image();
      img.decoding = 'async';
      img.src = vaultTransport.resolveThumbUrl(Number(s.id), s.thumbKey);
      img.onload = () => {
        thumbCacheRef.current.set(s.key, img);
      };
    }
  }, [activeGraph.nodes]);

  const edgesRef = useRef(activeGraph.edges);
  edgesRef.current = activeGraph.edges;
  useEffect(() => {
    alphaRef.current = Math.max(alphaRef.current, 0.8);
    wakeLoopRef.current();
  }, [activeGraph.nodes, activeGraph.edges]);

  // 60 FPS Canvas 2D force simulation + render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = wrap.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const step = (now: number) => {
      const w = wrap.clientWidth || 1;
      const h = wrap.clientHeight || 1;
      const nodes = simNodesRef.current;
      const edges = edgesRef.current;
      const nm = nodeMapRef.current;
      const alpha = alphaRef.current;
      const elapsed = Math.min(1, (now - animStartRef.current) / 900);

      // Stabilized degree-normalized force-directed physics while alpha > 0.015.
      // Prevents high-degree tag hubs from overshooting to Infinity/NaN and crashing WebView2 GPU.
      if (alpha > 0.015 && nodes.length > 0) {
        const repulsion = 5200;
        const maxSpeed = 28;
        const maxCoord = 4000;
        for (let i = 0; i < nodes.length; i++) {
          const a = nodes[i];
          if (!a.pinned) {
            a.vx -= a.x * 0.006 * alpha;
            a.vy -= a.y * 0.006 * alpha;
          }
          for (let j = i + 1; j < nodes.length; j++) {
            const b = nodes[j];
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            let d2 = dx * dx + dy * dy + 36;
            if (d2 > 220000) continue;
            const d = Math.sqrt(d2);
            const degWeight = 1 + Math.min(3.0, Math.sqrt((a.degree + b.degree) * 0.15));
            const f = (repulsion * degWeight * alpha) / d2;
            dx /= d;
            dy /= d;
            if (!a.pinned) {
              a.vx -= dx * f;
              a.vy -= dy * f;
            }
            if (!b.pinned) {
              b.vx += dx * f;
              b.vy += dy * f;
            }
          }
        }
        for (const e of edges) {
          const s = nm.get(e.subject);
          const t = nm.get(e.object);
          if (!s || !t) continue;
          const dx = t.x - s.x;
          const dy = t.y - s.y;
          const d = Math.sqrt(dx * dx + dy * dy) || 1;
          const hubScale = Math.max(1, Math.sqrt(Math.max(1, s.degree, t.degree)));
          const targetLen = (e.implicit ? 115 : 86) + Math.min(60, hubScale * 14);
          // Degree-normalized spring pull avoids explosive overshoot on high-degree tag hubs.
          const pull = ((d - targetLen) * 0.032 * alpha) / hubScale;
          const fx = (dx / d) * pull;
          const fy = (dy / d) * pull;
          if (!s.pinned) {
            s.vx += fx;
            s.vy += fy;
          }
          if (!t.pinned) {
            t.vx -= fx;
            t.vy -= fy;
          }
        }
        for (const n of nodes) {
          if (n.pinned) continue;
          if (!Number.isFinite(n.vx)) n.vx = 0;
          if (!Number.isFinite(n.vy)) n.vy = 0;
          n.vx = Math.max(-maxSpeed, Math.min(maxSpeed, n.vx * 0.78));
          n.vy = Math.max(-maxSpeed, Math.min(maxSpeed, n.vy * 0.78));
          n.x = Math.max(-maxCoord, Math.min(maxCoord, n.x + n.vx));
          n.y = Math.max(-maxCoord, Math.min(maxCoord, n.y + n.vy));
          if (!Number.isFinite(n.x)) n.x = 0;
          if (!Number.isFinite(n.y)) n.y = 0;
        }
        // Two-pass hard circle collision separation to eliminate overlapping clusters.
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < nodes.length; i++) {
            const a = nodes[i];
            for (let j = i + 1; j < nodes.length; j++) {
              const b = nodes[j];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const minDist = a.r + b.r + 10;
              const d2 = dx * dx + dy * dy;
              if (d2 >= minDist * minDist) continue;
              const d = Math.sqrt(d2) || 0.01;
              const overlap = (minDist - d) * 0.5;
              const ox = (dx / d) * overlap;
              const oy = (dy / d) * overlap;
              if (!a.pinned) {
                a.x -= ox;
                a.y -= oy;
              }
              if (!b.pinned) {
                b.x += ox;
                b.y += oy;
              }
            }
          }
        }
        alphaRef.current *= 0.982;
      }

      ctx.clearRect(0, 0, w, h);
      const cam = camRef.current;
      if (!Number.isFinite(cam.k) || cam.k <= 0.01) cam.k = 1;
      ctx.save();
      ctx.translate(w / 2 + cam.x, h / 2 + cam.y);
      ctx.scale(cam.k, cam.k);

      const focusKey = hoveredKeyRef.current || selectedKeyRef.current;
      const focusNeighbors = new Set<string>();
      if (focusKey) {
        focusNeighbors.add(focusKey);
        for (const e of edges) {
          if (e.subject === focusKey) focusNeighbors.add(e.object);
          if (e.object === focusKey) focusNeighbors.add(e.subject);
        }
      }

      // Draw typed edges with distinct Sequence / Source / Reference styles + Focus Mode dimming.
      const drawArrow = (x1: number, y1: number, x2: number, y2: number, endR: number, color: string) => {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const ax = x2 - Math.cos(ang) * (endR + 5);
        const ay = y2 - Math.sin(ang) * (endR + 5);
        const size = 6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - size * Math.cos(ang - Math.PI / 6), ay - size * Math.sin(ang - Math.PI / 6));
        ctx.lineTo(ax - size * Math.cos(ang + Math.PI / 6), ay - size * Math.sin(ang + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };

      for (const e of edges) {
        const s = nm.get(e.subject);
        const t = nm.get(e.object);
        if (!s || !t || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
        if (elapsed < s.birth || elapsed < t.birth) continue;
        const isHi = !focusKey || e.subject === focusKey || e.object === focusKey;
        ctx.save();
        ctx.globalAlpha = isHi ? 1 : 0.14;
        if (e.implicit) {
          ctx.beginPath();
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = isHi ? 1.5 : 0.8;
          ctx.strokeStyle = isHi ? 'rgba(148,163,184,0.75)' : 'rgba(148,163,184,0.35)';
          ctx.moveTo(s.x, s.y);
          ctx.lineTo(t.x, t.y);
          ctx.stroke();
        } else {
          const rkind = normalizeRelationKind(e.predicate, e.relation_kind);
          const meta = RELATION_TYPES[rkind];
          ctx.beginPath();
          ctx.setLineDash(rkind === 'source_variant' ? [6, 4] : rkind === 'reference' ? [2, 4] : []);
          ctx.lineWidth = rkind === 'sequence' ? (isHi ? 2.4 : 1.7) : isHi ? 1.9 : 1.3;
          ctx.strokeStyle = meta.color;
          if (rkind === 'reference') {
            const mx = (s.x + t.x) / 2;
            const my = (s.y + t.y) / 2 - 22;
            ctx.moveTo(s.x, s.y);
            ctx.quadraticCurveTo(mx, my, t.x, t.y);
          } else {
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(t.x, t.y);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          if (rkind === 'sequence' || rkind === 'source_variant') {
            drawArrow(s.x, s.y, t.x, t.y, t.r, meta.color);
          }
        }
        ctx.restore();
      }
      ctx.setLineDash([]);

      // Draw live drag wire
      const dr = dragRef.current;
      if (dr && dr.kind === 'wire' && dr.node) {
        ctx.beginPath();
        ctx.moveTo(dr.node.x, dr.node.y);
        ctx.lineTo(dr.curX, dr.curY);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Draw rounded thumbnail card nodes + Focus Mode dimming + label collision culling.
      const labelBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      for (const n of nodes) {
        if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
        const localT = Math.max(0, Math.min(1, (elapsed - n.birth) / 0.28));
        if (localT <= 0) continue;
        const popScale = 1 + Math.sin(localT * Math.PI) * 0.12 * (1 - localT);
        const rr = n.r * localT * popScale;
        if (!Number.isFinite(rr) || rr <= 0.1) continue;
        const isSelected = n.key === selectedKeyRef.current;
        const isHovered = n.key === hoveredKeyRef.current;
        const inFocusNeighborhood = !focusKey || focusNeighbors.has(n.key);

        ctx.save();
        ctx.globalAlpha = inFocusNeighborhood ? 1 : 0.2;
        const thumb = thumbCacheRef.current.get(n.key);
        if (n.kind === 'entry') {
          const cw = rr * 2.3;
          const ch = rr * 1.7;
          const rx = n.x - cw / 2;
          const ry = n.y - ch / 2;
          const rad = 5;
          ctx.beginPath();
          ctx.moveTo(rx + rad, ry);
          ctx.lineTo(rx + cw - rad, ry);
          ctx.quadraticCurveTo(rx + cw, ry, rx + cw, ry + rad);
          ctx.lineTo(rx + cw, ry + ch - rad);
          ctx.quadraticCurveTo(rx + cw, ry + ch, rx + cw - rad, ry + ch);
          ctx.lineTo(rx + rad, ry + ch);
          ctx.quadraticCurveTo(rx, ry + ch, rx, ry + ch - rad);
          ctx.lineTo(rx, ry + rad);
          ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
          ctx.closePath();
          if (thumb && thumb.complete && thumb.naturalWidth > 0) {
            ctx.save();
            ctx.clip();
            ctx.drawImage(thumb, rx, ry, cw, ch);
            ctx.restore();
          } else {
            ctx.fillStyle = '#1e293b';
            ctx.fill();
          }
          ctx.strokeStyle = isSelected ? '#6366f1' : isHovered ? '#ffffff' : 'rgba(148,163,184,0.45)';
          ctx.lineWidth = isSelected ? 2.6 : isHovered ? 2 : 1.1;
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(n.x, n.y, rr, 0, Math.PI * 2);
          ctx.fillStyle = n.color;
          ctx.fill();
          ctx.strokeStyle = isSelected || isHovered ? '#ffffff' : 'rgba(15,23,42,0.7)';
          ctx.lineWidth = isSelected ? 2.4 : 1.2;
          ctx.stroke();
        }

        if (isHovered || isSelected || cam.k > 0.6 || n.degree >= 2) {
          const short = n.label.length > 22 ? `${n.label.slice(0, 21)}...` : n.label;
          const lw = short.length * 5.6 + 8;
          const lh = 13;
          const lx = n.x - lw / 2;
          const ly = n.y + (n.kind === 'entry' ? rr * 0.85 : rr) + 3;
          const collides =
            !isHovered &&
            !isSelected &&
            labelBoxes.some(
              (b) => !(lx + lw < b.x1 || lx > b.x2 || ly + lh < b.y1 || ly > b.y2),
            );
          if (!collides) {
            labelBoxes.push({ x1: lx, y1: ly, x2: lx + lw, y2: ly + lh });
            ctx.font = '10.5px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillStyle = isHovered || isSelected ? '#f8fafc' : 'rgba(203,213,225,0.9)';
            ctx.fillText(short, n.x, ly + 10);
          }
        }
        ctx.restore();
      }

      ctx.restore();
      const maxBirthDone = nodes.every((n) => elapsed >= n.birth + 0.3);
      const settled = alphaRef.current <= 0.015 && !dragRef.current && maxBirthDone;
      rafId = 0;
      if (!settled && document.visibilityState === 'visible') {
        rafId = requestAnimationFrame(step);
      }
    };

    const wakeLoop = () => {
      if (!rafId && document.visibilityState === 'visible') {
        rafId = requestAnimationFrame(step);
      }
    };
    wakeLoopRef.current = wakeLoop;
    const onResize = () => {
      resize();
      wakeLoop();
    };
    window.addEventListener('resize', onResize);
    canvas.addEventListener('pointerdown', wakeLoop);
    canvas.addEventListener('pointermove', wakeLoop);
    canvas.addEventListener('wheel', wakeLoop, { passive: true });
    document.addEventListener('visibilitychange', wakeLoop);

    wakeLoop();
    return () => {
      wakeLoopRef.current = () => {};
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      canvas.removeEventListener('pointerdown', wakeLoop);
      canvas.removeEventListener('pointermove', wakeLoop);
      canvas.removeEventListener('wheel', wakeLoop);
      document.removeEventListener('visibilitychange', wakeLoop);
      ro.disconnect();
    };
  }, []);

  const toWorld = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { wx: 0, wy: 0, sx: 0, sy: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = camRef.current;
    return {
      wx: (sx - rect.width / 2 - cam.x) / cam.k,
      wy: (sy - rect.height / 2 - cam.y) / cam.k,
      sx,
      sy,
    };
  };

  const hitTest = (wx: number, wy: number): SimNode | null => {
    const nodes = simNodesRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= (n.r + 5) * (n.r + 5)) return n;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { wx, wy } = toWorld(e.clientX, e.clientY);
    const hit = hitTest(wx, wy);
    if (hit) {
      const now = performance.now();
      const prev = lastClickRef.current;
      // Reliable canvas double-click (never hijacked by SVG pointer capture!)
      if (prev && prev.key === hit.key && now - prev.time < 320) {
        lastClickRef.current = null;
        if (hit.kind === 'entry') {
          void openLightbox(Number(hit.id));
        } else {
          setCenterKind(hit.kind);
          setCenterId(hit.id);
          setMode('focus');
        }
        return;
      }
      lastClickRef.current = { key: hit.key, time: now };
      setSelectedNodeKey(hit.key);
      if (hit.kind === 'entry') void selectEntry(Number(hit.id), 0, { ctrl: e.ctrlKey || e.metaKey });

      if (connectMode || e.altKey) {
        dragRef.current = {
          kind: 'wire',
          node: hit,
          startX: e.clientX,
          startY: e.clientY,
          curX: wx,
          curY: wy,
          camX: camRef.current.x,
          camY: camRef.current.y,
        };
      } else {
        hit.pinned = true;
        dragRef.current = {
          kind: 'node',
          node: hit,
          startX: e.clientX,
          startY: e.clientY,
          curX: wx,
          curY: wy,
          camX: camRef.current.x,
          camY: camRef.current.y,
        };
      }
      return;
    }
    dragRef.current = {
      kind: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      curX: wx,
      curY: wy,
      camX: camRef.current.x,
      camY: camRef.current.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { wx, wy, sx, sy } = toWorld(e.clientX, e.clientY);
    const dr = dragRef.current;
    if (dr) {
      if (dr.kind === 'pan') {
        camRef.current.x = dr.camX + (e.clientX - dr.startX);
        camRef.current.y = dr.camY + (e.clientY - dr.startY);
      } else if (dr.kind === 'node' && dr.node) {
        dr.node.x = wx;
        dr.node.y = wy;
        alphaRef.current = Math.max(alphaRef.current, 0.25);
      } else if (dr.kind === 'wire') {
        dr.curX = wx;
        dr.curY = wy;
      }
      return;
    }
    const hit = hitTest(wx, wy);
    hoveredKeyRef.current = hit?.key ?? null;
    if (hit) {
      setHoveredInfo({ node: hit, sx: sx + 14, sy: sy + 14 });
    } else {
      setHoveredInfo(null);
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const dr = dragRef.current;
    dragRef.current = null;
    if (!dr) return;
    if (dr.kind === 'node' && dr.node) {
      dr.node.pinned = false;
    } else if (dr.kind === 'wire' && dr.node) {
      const { wx, wy } = toWorld(e.clientX, e.clientY);
      const target = hitTest(wx, wy);
      if (target && target.key !== dr.node.key) {
        if (dr.node.kind === 'entry' && target.kind === 'entry') {
          setWireDrop({ source: dr.node, target, x: e.clientX, y: e.clientY });
          return;
        }
        await addRelation({
          subject_kind: dr.node.kind,
          subject_id: dr.node.id,
          predicate,
          object_kind: target.kind,
          object_id: target.id,
        });
        addToast(`Connected ${dr.node.label} -> ${target.label}`, 'success');
        if (mode === 'overview') void loadOverview();
        else void loadNeighborhood();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = canvasRef.current?.getBoundingClientRect();
    const cam = camRef.current;
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    const nextK = Math.max(0.2, Math.min(4.0, cam.k * factor));
    if (rect) {
      const mx = e.clientX - (rect.left + rect.width / 2);
      const my = e.clientY - (rect.top + rect.height / 2);
      const wx = (mx - cam.x) / cam.k;
      const wy = (my - cam.y) / cam.k;
      cam.k = nextK;
      cam.x = mx - wx * nextK;
      cam.y = my - wy * nextK;
    } else {
      cam.k = nextK;
    }
    wakeLoopRef.current();
  };

  const fitGraphToView = () => {
    const nodes = simNodesRef.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || nodes.length === 0) {
      camRef.current = { x: 0, y: 0, k: 1 };
      wakeLoopRef.current();
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x - n.r);
      maxX = Math.max(maxX, n.x + n.r);
      minY = Math.min(minY, n.y - n.r);
      maxY = Math.max(maxY, n.y + n.r);
    }
    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(120, maxY - minY);
    const k = Math.max(0.25, Math.min(2.0, Math.min((rect.width - 80) / spanX, (rect.height - 80) / spanY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    camRef.current = { x: -cx * k, y: -cy * k, k };
    wakeLoopRef.current();
  };

  const handleAutoPort = async () => {
    setPortingBusy(true);
    try {
      const out = await vaultTransport.dispatch<{ ported_count: number }>('relation.port_implicit', {
        limit: 200,
      });
      addToast(`Ported ${out.payload.ported_count ?? 0} verified connection(s)`, 'success');
      await checkPortable();
      if (mode === 'overview') void loadOverview();
      else void loadNeighborhood();
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setPortingBusy(false);
    }
  };

  const toggleLayer = (layer: GraphLayer) => {
    setActiveLayers((prev) =>
      prev.includes(layer)
        ? prev.length > 1
          ? prev.filter((l) => l !== layer)
          : prev
        : [...prev, layer],
    );
  };

  const selectedNode = selectedNodeKey ? nodeMapRef.current.get(selectedNodeKey) ?? null : null;
  const selectedEdges = useMemo(() => {
    if (!selectedNodeKey) return [];
    return activeGraph.edges.filter(
      (e) => e.subject === selectedNodeKey || e.object === selectedNodeKey,
    );
  }, [activeGraph.edges, selectedNodeKey]);

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.toolbar)}>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <GitFork size={15} />
          <PraxisHeading level={3}>
            {t('views.graph.title')}
          </PraxisHeading>
          <PraxisSegmented<GraphMode>
            ariaLabel={t('views.graph.title')}
            value={mode}
            onChange={setMode}
            options={[
              { value: 'overview', label: t('views.graph.vault') },
              { value: 'focus', label: t('views.graph.focus') },
            ]}
          />
          <PraxisBadge label={`${activeGraph.nodes.length} nodes`} variant="neutral" />
          <PraxisBadge label={`${activeGraph.edges.length} links`} variant="info" />
          {portableCount > 0 && (
            <PraxisButton
              label={portingBusy ? 'Porting...' : `Auto (${portableCount})`}
              variant="secondary"
              icon={<Link2 size={12} />}
              isDisabled={portingBusy}
              onClick={() => void handleAutoPort()}
            />
          )}
        </div>
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisButton
            label={connectMode ? 'Connecting...' : t('views.graph.wireDrag')}
            variant={connectMode ? 'primary' : 'ghost'}
            icon={<Link2 size={12} />}
            onClick={() => setConnectMode((v) => !v)}
          />
          <PraxisButton
            label={t('common.fit')}
            variant="ghost"
            onClick={fitGraphToView}
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<Play size={13} />}
            ariaLabel="Replay graph animation"
            onClick={() => {
              animStartRef.current = performance.now();
              alphaRef.current = 0.85;
              wakeLoopRef.current();
            }}
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<RotateCcw size={13} />}
            ariaLabel="Reset camera"
            onClick={() => {
              camRef.current = { x: 0, y: 0, k: 1 };
              alphaRef.current = 0.7;
              wakeLoopRef.current();
            }}
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={<RefreshCw size={13} />}
            ariaLabel="Refresh graph"
            onClick={() => {
              void checkPortable();
              if (mode === 'overview') void loadOverview();
              else void loadNeighborhood();
            }}
          />
          <PraxisIconButton
            size="sm"
            variant="ghost"
            icon={drawerOpen ? <ChevronRight size={13} /> : <ChevronLeft size={13} />}
            ariaLabel="Toggle graph drawer"
            onClick={() => setDrawerOpen((v) => !v)}
          />
        </div>
      </div>

      <div {...stylex.props(styles.filterRow)}>
        {mode === 'overview' && (
          <div style={{ width: 200 }}>
            <PraxisTextInput
              value={search}
              onChange={setSearch}
              placeholder="Filter graph nodes..."
              ariaLabel="Filter graph nodes"
            />
          </div>
        )}
        {mode === 'overview' && (
          <PraxisSegmented<DegreeFilter>
            ariaLabel="Degree filter"
            value={degreeFilter}
            onChange={setDegreeFilter}
            options={[
              { value: 'all', label: 'All' },
              { value: 'connected', label: 'Linked' },
              { value: 'few', label: 'Few' },
              { value: 'orphans', label: 'Orphans' },
            ]}
          />
        )}
        {(['sequence', 'source_variant', 'reference'] as RelationKind[]).map((rk) => {
          const meta = RELATION_TYPES[rk];
          const on = enabledKinds[rk];
          return (
            <button
              key={rk}
              type="button"
              onClick={() => setEnabledKinds((prev) => ({ ...prev, [rk]: !prev[rk] }))}
              {...stylex.props(styles.chip, on && styles.chipActive)}
              style={on ? { borderColor: `${meta.color}99`, backgroundColor: `${meta.color}22` } : undefined}
            >
              <span style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: meta.color }} />
              <span>{meta.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setImplicitMenuOpen((v) => !v)}
          {...stylex.props(styles.chip, activeLayers.length > 1 && styles.chipActive)}
        >
          + Implicit Layers ({activeLayers.filter((l) => l !== 'explicit').length || 'Off'})
        </button>
        {implicitMenuOpen &&
          IMPLICIT_GRAPH_LAYERS.map((layer) => {
            const active = activeLayers.includes(layer);
            return (
              <button
                key={layer}
                type="button"
                onClick={() => toggleLayer(layer)}
                {...stylex.props(styles.chip, active && styles.chipActive)}
              >
                {LAYER_LABELS[layer]}
              </button>
            );
          })}
        <PraxisSegmented<GraphLayout>
          ariaLabel="Graph layout"
          value={layoutMode}
          onChange={(next) => {
            setLayoutMode(next);
            if (next === 'flow') {
              // Arrange Sequence chains cleanly left-to-right
              const nodes = simNodesRef.current;
              const nm = nodeMapRef.current;
              const seqEdges = edgesRef.current.filter(
                (e) => !e.implicit && normalizeRelationKind(e.predicate, e.relation_kind) === 'sequence',
              );
              const nextMap = new Map<string, string>();
              const hasPrev = new Set<string>();
              for (const e of seqEdges) {
                if (!nextMap.has(e.subject)) nextMap.set(e.subject, e.object);
                hasPrev.add(e.object);
              }
              let rowY = -((nodes.length / 6) * 55);
              const placed = new Set<string>();
              for (const n of nodes) {
                if (hasPrev.has(n.key) || !nextMap.has(n.key) || placed.has(n.key)) continue;
                let cur: string | undefined = n.key;
                let colX = -260;
                while (cur && !placed.has(cur)) {
                  const node = nm.get(cur);
                  if (!node) break;
                  node.x = colX;
                  node.y = rowY;
                  node.vx = 0;
                  node.vy = 0;
                  placed.add(cur);
                  colX += 110;
                  cur = nextMap.get(cur);
                }
                rowY += 105;
              }
              alphaRef.current = 0.01;
              fitGraphToView();
            } else {
              alphaRef.current = 0.85;
              wakeLoopRef.current();
            }
          }}
          options={[
            { value: 'constellation', label: 'Constellation' },
            { value: 'flow', label: 'Flow' },
          ]}
        />
        {mode === 'focus' && (
          <PraxisSelect
            size="sm"
            ariaLabel="Focus depth"
            value={depth}
            onChange={setDepth}
            options={[
              { value: '1', label: 'Depth 1' },
              { value: '2', label: 'Depth 2' },
              { value: '3', label: 'Depth 3' },
            ]}
          />
        )}
      </div>

      <div {...stylex.props(styles.body)}>
        <div ref={wrapRef} {...stylex.props(styles.canvasWrap)}>
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => void handlePointerUp(e)}
            onPointerLeave={() => {
              hoveredKeyRef.current = null;
              setHoveredInfo(null);
            }}
            onWheel={handleWheel}
            style={{ width: '100%', height: '100%', display: 'block', cursor: connectMode ? 'crosshair' : 'grab' }}
          />
          {loading && (
            <div style={{ position: 'absolute', top: 10, right: 12 }}>
              <PraxisBadge label={t('views.graph.syncing')} variant="info" />
            </div>
          )}
          <div {...stylex.props(styles.hintBar)}>
            Click node for Focus Mode · Alt+Drag (or Wire Drag) to link · Double-click to open Lightbox
          </div>
          {selectedNode && selectedNode.kind === 'entry' && (
            <div
              style={{
                position: 'absolute',
                left: '50%',
                bottom: 32,
                transform: 'translateX(-50%)',
                zIndex: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
                borderRadius: 10,
                backgroundColor: 'rgba(14, 16, 20, 0.9)',
                border: '1px solid rgba(255,255,255,0.14)',
                boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
              }}
            >
              <PraxisButton
                label="Open in Lightbox"
                variant="secondary"
                onClick={() => void openLightbox(Number(selectedNode.id))}
              />
              <PraxisButton
                label="Open Cluster on Canvas"
                variant="ghost"
                onClick={() => {
                  const clusterIds = new Set<number>([Number(selectedNode.id)]);
                  for (const e of selectedEdges) {
                    const other = e.subject === selectedNode.key ? e.object : e.subject;
                    if (other.startsWith('entry:')) {
                      const nid = Number.parseInt(other.slice(6), 10);
                      if (Number.isFinite(nid)) clusterIds.add(nid);
                    }
                  }
                  window.dispatchEvent(
                    new CustomEvent('vvault:open-morphed-canvas', {
                      detail: { entryIds: Array.from(clusterIds) },
                    }),
                  );
                }}
              />
              <PraxisButton
                label={connectMode ? 'Linking...' : 'Alt+Drag to Link'}
                variant={connectMode ? 'primary' : 'ghost'}
                onClick={() => setConnectMode((v) => !v)}
              />
            </div>
          )}
          <RelationDropPopover
            open={wireDrop !== null}
            x={wireDrop?.x ?? 0}
            y={wireDrop?.y ?? 0}
            sourceIds={wireDrop ? [Number(wireDrop.source.id)] : []}
            targetId={wireDrop ? Number(wireDrop.target.id) : 0}
            targetLabel={wireDrop?.target.label ?? ''}
            onSelect={(kind) => {
              const wd = wireDrop;
              setWireDrop(null);
              if (!wd) return;
              const pred = RELATION_TYPES[kind].predicate;
              void addRelation({
                subject_kind: 'entry',
                subject_id: wd.source.id,
                predicate: pred,
                object_kind: 'entry',
                object_id: wd.target.id,
              }).then(() => {
                addToast(`Linked ${wd.source.label} -> ${wd.target.label} (${RELATION_TYPES[kind].label})`, 'success');
                if (mode === 'overview') void loadOverview();
                else void loadNeighborhood();
              });
            }}
            onClose={() => setWireDrop(null)}
          />
          {hoveredInfo && (() => {
            const w = wrapRef.current?.clientWidth ?? 800;
            const h = wrapRef.current?.clientHeight ?? 600;
            const left = Math.max(10, Math.min(w - 230, hoveredInfo.sx + 12));
            const top = Math.max(10, Math.min(h - 72, hoveredInfo.sy + 12));
            return (
              <div
                {...stylex.props(styles.hoverCard)}
                style={{ left, top }}
              >
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 99,
                    backgroundColor: hoveredInfo.node.color,
                    flexShrink: 0,
                  }}
                />
                <div style={{ minWidth: 0 }}>
                  <PraxisText size="xs" weight="semibold" maxLines={1}>
                    {hoveredInfo.node.label}
                  </PraxisText>
                  <PraxisText size="xs" color="secondary">
                    {hoveredInfo.node.kind} · {hoveredInfo.node.degree} link(s)
                  </PraxisText>
                </div>
              </div>
            );
          })()}
        </div>

        {drawerOpen && (
          <div {...stylex.props(styles.drawer)}>
            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisText size="xs" weight="semibold">
                  {t('views.graph.wirePredicate')}
                </PraxisText>
                <PraxisSelect
                  size="sm"
                  ariaLabel="Relation predicate"
                  value={predicate}
                  onChange={setPredicate}
                  options={[
                    { value: 'sequence_next', label: 'Sequence (next step)' },
                    { value: 'derived_from', label: 'Source / Variant' },
                    { value: 'references', label: 'Reference' },
                  ]}
                />
                <PraxisText size="xs" color="secondary">
                  Hold Alt (or toggle Wire Drag) and drag from one node onto another to create an explicit link.
                </PraxisText>
              </div>
            </PraxisSurface>

            <PraxisSurface variant="inset" padding="sm" noise={false}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <PraxisText size="xs" weight="semibold">
                  {selectedNode ? selectedNode.label : 'Selection'}
                </PraxisText>
                {!selectedNode ? (
                  <PraxisText size="xs" color="secondary">
                    Click a node to inspect links, or double-click an asset node to open it in Lightbox.
                  </PraxisText>
                ) : (
                  <>
                    <div {...stylex.props(sharedStyles.rowCompact)}>
                      <PraxisBadge label={selectedNode.kind} variant="info" />
                      <PraxisBadge label={`${selectedNode.degree} links`} variant="neutral" />
                    </div>
                    {selectedNode.kind === 'entry' && (
                      <div {...stylex.props(sharedStyles.rowCompact)}>
                        <PraxisButton
                          label="Open Lightbox"
                          variant="secondary"
                          onClick={() => void openLightbox(Number(selectedNode.id))}
                        />
                        <PraxisButton
                          label="Focus"
                          variant="ghost"
                          onClick={() => {
                            setCenterKind('entry');
                            setCenterId(selectedNode.id);
                            setMode('focus');
                          }}
                        />
                      </div>
                    )}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto' }}>
                      {selectedEdges.map((edge) => {
                        const otherKey = edge.subject === selectedNode.key ? edge.object : edge.subject;
                        const other = nodeMapRef.current.get(otherKey);
                        return (
                          <div
                            key={`${edge.id}-${edge.subject}-${edge.object}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              padding: '4px 6px',
                              borderRadius: 6,
                              backgroundColor: praxisVars.surfacePanel,
                              fontSize: 11,
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {edge.predicate} → {other?.label ?? otherKey}
                            </span>
                            {!edge.implicit && edge.id > 0 && (
                              <PraxisIconButton
                                size="sm"
                                variant="ghost"
                                icon={<Trash2 size={11} />}
                                ariaLabel="Remove explicit link"
                                onClick={() => {
                                  void removeRelation(edge.id).then(() => {
                                    if (mode === 'overview') void loadOverview();
                                    else void loadNeighborhood();
                                  });
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </PraxisSurface>
          </div>
        )}
      </div>
    </div>
  );
};
