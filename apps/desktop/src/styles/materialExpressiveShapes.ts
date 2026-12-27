// Official 35 Material 3 Expressive shape primitives bundled offline (viewBox 0 0 100 100).
// Generated via exact polar / parametric geometry so every silhouette works offline with zero runtime deps.

export type MaterialShapeId =
  | 'circle'
  | 'square'
  | 'slanted'
  | 'arch'
  | 'fan'
  | 'arrow'
  | 'semi_circle'
  | 'oval'
  | 'pill'
  | 'triangle'
  | 'diamond'
  | 'clam_shell'
  | 'pentagon'
  | 'gem'
  | 'sunny'
  | 'very_sunny'
  | 'cookie_4'
  | 'cookie_6'
  | 'cookie_7'
  | 'cookie_9'
  | 'cookie_12'
  | 'ghostish'
  | 'clover_4'
  | 'clover_8'
  | 'burst'
  | 'soft_burst'
  | 'boom'
  | 'soft_boom'
  | 'flower'
  | 'puffy'
  | 'puffy_diamond'
  | 'pixel_circle'
  | 'pixel_triangle'
  | 'bun'
  | 'heart';

export interface MaterialShapeSpec {
  id: MaterialShapeId;
  label: string;
  category: 'geometric' | 'scalloped' | 'organic' | 'pixel';
  path: string;
}

function polarPath(
  points: number,
  radiusAt: (angle: number, i: number) => number,
  offsetRad = -Math.PI / 2,
  smooth = true,
): string {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < points; i++) {
    const t = (i / points) * Math.PI * 2;
    const r = radiusAt(t, i);
    pts.push([50 + Math.cos(t + offsetRad) * r, 50 + Math.sin(t + offsetRad) * r]);
  }
  const f = (n: number) => n.toFixed(1);
  if (!smooth) {
    return (
      pts
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${f(p[0])} ${f(p[1])}`)
        .join(' ') + ' Z'
    );
  }
  const mid = (a: [number, number], b: [number, number]): [number, number] => [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
  ];
  const m0 = mid(pts[pts.length - 1], pts[0]);
  let d = `M${f(m0[0])} ${f(m0[1])}`;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const next = pts[(i + 1) % pts.length];
    const m = mid(p, next);
    d += ` Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`;
  }
  return d + ' Z';
}

function roundedPoly(sides: number, radius = 44, rot = -Math.PI / 2): string {
  return polarPath(sides * 2, (_a, i) => (i % 2 === 0 ? radius : radius * Math.cos(Math.PI / sides) * 0.96), rot, true);
}

function scalloped(lobes: number, outer: number, inner: number, sharp = false): string {
  const steps = lobes * (sharp ? 2 : 4);
  return polarPath(
    steps,
    (a) => {
      const wave = 0.5 + 0.5 * Math.cos(a * lobes);
      return inner + (outer - inner) * (sharp ? Math.pow(wave, 1.8) : Math.pow(wave, 0.72));
    },
    -Math.PI / 2,
    !sharp,
  );
}

export const MATERIAL_EXPRESSIVE_SHAPES: MaterialShapeSpec[] = [
  { id: 'circle', label: 'Circle', category: 'geometric', path: 'M50 5 A45 45 0 1 1 49.99 5 Z' },
  { id: 'square', label: 'Square', category: 'geometric', path: 'M24 10 H76 A14 14 0 0 1 90 24 V76 A14 14 0 0 1 76 90 H24 A14 14 0 0 1 10 76 V24 A14 14 0 0 1 24 10 Z' },
  { id: 'slanted', label: 'Slanted', category: 'geometric', path: 'M30 12 H78 A10 10 0 0 1 88 24 L79 79 A12 12 0 0 1 67 89 H22 A10 10 0 0 1 12 77 L21 21 A11 11 0 0 1 30 12 Z' },
  { id: 'arch', label: 'Arch', category: 'geometric', path: 'M12 52 A38 40 0 0 1 88 52 V76 A14 14 0 0 1 74 90 H26 A14 14 0 0 1 12 76 Z' },
  { id: 'fan', label: 'Fan', category: 'organic', path: 'M18 82 C10 42 36 10 78 12 C90 12 90 36 86 58 C82 82 40 94 18 82 Z' },
  { id: 'arrow', label: 'Arrow', category: 'geometric', path: 'M50 8 L88 64 C92 71 86 80 78 78 L50 70 L22 78 C14 80 8 71 12 64 Z' },
  { id: 'semi_circle', label: 'Semi Circle', category: 'geometric', path: 'M8 68 A42 42 0 0 1 92 68 V74 A10 10 0 0 1 82 84 H18 A10 10 0 0 1 8 74 Z' },
  { id: 'oval', label: 'Oval', category: 'geometric', path: 'M50 18 C80 18 94 32 94 50 C94 68 80 82 50 82 C20 82 6 68 6 50 C6 32 20 18 50 18 Z' },
  { id: 'pill', label: 'Pill', category: 'geometric', path: 'M32 24 H68 A26 26 0 0 1 68 76 H32 A26 26 0 0 1 32 24 Z' },
  { id: 'triangle', label: 'Triangle', category: 'geometric', path: roundedPoly(3, 47, -Math.PI / 2) },
  { id: 'diamond', label: 'Diamond', category: 'geometric', path: roundedPoly(4, 46, -Math.PI / 2) },
  { id: 'clam_shell', label: 'Clam Shell', category: 'organic', path: 'M14 58 C12 28 32 10 50 10 C68 10 88 28 86 58 C84 78 70 86 50 86 C30 86 16 78 14 58 Z' },
  { id: 'pentagon', label: 'Pentagon', category: 'geometric', path: roundedPoly(5, 45, -Math.PI / 2) },
  { id: 'gem', label: 'Gem', category: 'geometric', path: roundedPoly(6, 45, 0) },
  { id: 'sunny', label: 'Sunny', category: 'scalloped', path: scalloped(8, 46, 36, false) },
  { id: 'very_sunny', label: 'Very Sunny', category: 'scalloped', path: scalloped(10, 47, 34, false) },
  { id: 'cookie_4', label: 'Cookie 4', category: 'scalloped', path: scalloped(4, 47, 34, false) },
  { id: 'cookie_6', label: 'Cookie 6', category: 'scalloped', path: scalloped(6, 46, 36, false) },
  { id: 'cookie_7', label: 'Cookie 7', category: 'scalloped', path: scalloped(7, 46, 36, false) },
  { id: 'cookie_9', label: 'Cookie 9', category: 'scalloped', path: scalloped(9, 46, 37, false) },
  { id: 'cookie_12', label: 'Cookie 12', category: 'scalloped', path: scalloped(12, 46, 39, false) },
  { id: 'ghostish', label: 'Ghostish', category: 'organic', path: 'M50 8 C74 8 88 24 88 48 V78 C88 86 78 88 73 82 C68 76 62 76 57 82 C52 88 48 88 43 82 C38 76 32 76 27 82 C22 88 12 86 12 78 V48 C12 24 26 8 50 8 Z' },
  { id: 'clover_4', label: 'Clover 4', category: 'organic', path: scalloped(4, 47, 24, false) },
  { id: 'clover_8', label: 'Clover 8', category: 'organic', path: scalloped(8, 46, 28, false) },
  { id: 'burst', label: 'Burst', category: 'scalloped', path: scalloped(12, 48, 30, true) },
  { id: 'soft_burst', label: 'Soft Burst', category: 'scalloped', path: scalloped(10, 47, 33, false) },
  { id: 'boom', label: 'Boom', category: 'scalloped', path: scalloped(14, 48, 28, true) },
  { id: 'soft_boom', label: 'Soft Boom', category: 'scalloped', path: scalloped(14, 47, 34, false) },
  { id: 'flower', label: 'Flower', category: 'organic', path: scalloped(5, 47, 25, false) },
  { id: 'puffy', label: 'Puffy', category: 'organic', path: 'M30 22 C36 10 64 10 70 22 C86 24 94 40 86 56 C92 72 78 86 62 84 C54 92 46 92 38 84 C22 86 8 72 14 56 C6 40 14 24 30 22 Z' },
  { id: 'puffy_diamond', label: 'Puffy Diamond', category: 'organic', path: 'M50 8 C64 8 70 20 76 26 C84 32 94 40 92 50 C94 60 84 68 76 74 C70 80 64 92 50 92 C36 92 30 80 24 74 C16 68 6 60 8 50 C6 40 16 32 24 26 C30 20 36 8 50 8 Z' },
  { id: 'pixel_circle', label: 'Pixel Circle', category: 'pixel', path: 'M30 10 H70 V20 H80 V30 H90 V70 H80 V80 H70 V90 H30 V80 H20 V70 H10 V30 H20 V20 H30 Z' },
  { id: 'pixel_triangle', label: 'Pixel Triangle', category: 'pixel', path: 'M42 12 H58 V28 H70 V44 H82 V60 H92 V86 H8 V60 H18 V44 H30 V28 H42 Z' },
  { id: 'bun', label: 'Bun', category: 'organic', path: 'M24 28 C28 12 72 12 76 28 C90 34 92 52 80 62 C88 76 74 88 58 84 H42 C26 88 12 76 20 62 C8 52 10 34 24 28 Z' },
  { id: 'heart', label: 'Heart', category: 'organic', path: 'M50 88 C22 70 8 54 8 34 C8 18 20 10 32 10 C42 10 47 16 50 22 C53 16 58 10 68 10 C80 10 92 18 92 34 C92 54 78 70 50 88 Z' },
];

export const ALL_MATERIAL_SHAPE_IDS: MaterialShapeId[] = MATERIAL_EXPRESSIVE_SHAPES.map((s) => s.id);

export const MATERIAL_SHAPE_MAP = new Map<MaterialShapeId, MaterialShapeSpec>(
  MATERIAL_EXPRESSIVE_SHAPES.map((s) => [s.id, s]),
);

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function pickExpressiveShape(
  seed: string,
  selectedIds: MaterialShapeId[] | undefined,
  index = 0,
): MaterialShapeSpec {
  const poolIds =
    selectedIds && selectedIds.length > 0 ? selectedIds : ALL_MATERIAL_SHAPE_IDS;
  const h = hashSeed(`${seed}:${index}`);
  const id = poolIds[h % poolIds.length] ?? 'cookie_6';
  return MATERIAL_SHAPE_MAP.get(id) ?? MATERIAL_EXPRESSIVE_SHAPES[0];
}
