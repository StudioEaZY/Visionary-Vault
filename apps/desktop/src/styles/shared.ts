import * as stylex from '@stylexjs/stylex';
import { praxisVars } from '@praxis/themes/tokens.stylex';

export const sharedStyles = stylex.create({
  scrollCol: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
    overflowX: 'hidden',
    backgroundColor: praxisVars.surfaceCanvas,
    color: praxisVars.textPrimary,
    fontFamily: praxisVars.fontUi,
  },
  rowBetween: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  rowWrap: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '6px',
  },
  rowCompact: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    fontSize: '10.5px',
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: praxisVars.textMuted,
    paddingBlock: '4px',
  },
  divider: {
    height: '1px',
    width: '100%',
    backgroundColor: praxisVars.borderSubtle,
    flexShrink: 0,
  },
  monoText: {
    fontFamily: praxisVars.fontMono,
    fontSize: '11.5px',
    color: praxisVars.textSecondary,
  },
  mutedText: {
    fontSize: '12px',
    color: praxisVars.textSecondary,
  },
  truncate: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
});

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function tagBadgeColor(color: string | null | undefined): 'default' | 'blue' | 'green' | 'orange' | 'red' | 'purple' {
  const c = (color ?? '').toLowerCase();
  if (c.includes('blue') || c === '#3b82f6') return 'blue';
  if (c.includes('green') || c === '#22c55e') return 'green';
  if (c.includes('orange') || c === '#f59e0b' || c === '#eab308') return 'orange';
  if (c.includes('red') || c === '#ef4444') return 'red';
  if (c.includes('purple') || c === '#a855f7') return 'purple';
  return 'default';
}
