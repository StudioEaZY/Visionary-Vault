import React, { useEffect, useState } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-toml';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-ini';
import 'prismjs/components/prism-markdown';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport } from '../transport';
import { formatBytes } from '../styles/shared';

export const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
export const ARCHIVE_EXTS = new Set(['zip', '7z', 'rar', 'tar', 'gz', 'tgz']);
export const OFFICE_DOC_EXTS = new Set(['docx', 'rtf', 'odt', 'doc']);
export const TEXT_CODE_EXTS = new Set([
  'txt', 'md', 'markdown', 'mdx', 'json', 'jsonc', 'jsonl',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'rs', 'py', 'go', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'rb', 'php', 'lua',
  'css', 'scss', 'sass', 'less', 'html', 'htm', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env',
  'sql', 'sh', 'bash', 'zsh', 'ps1', 'cmd', 'bat',
  'csv', 'tsv', 'log', 'gitignore', 'dockerfile', 'makefile',
  'glsl', 'wgsl', 'hlsl', 'tex', 'rst', 'adoc', 'srt', 'vtt', 'nfo', 'properties', 'plist',
]);

export function isRichThumbnailExt(ext: string): boolean {
  const e = ext.toLowerCase();
  return FONT_EXTS.has(e) || ARCHIVE_EXTS.has(e) || OFFICE_DOC_EXTS.has(e) || TEXT_CODE_EXTS.has(e);
}

interface ArchivePreviewData {
  file_count: number;
  folder_count: number;
  total_uncompressed_bytes: number;
  sample_names: string[];
  truncated?: boolean;
}

const MAX_FONT_FACES = 120;
const loadedFontCache = new Map<string, { family: string; face: FontFace; failed?: boolean }>();
const textSnippetCache = new Map<string, string>();
const archivePreviewCache = new Map<number, ArchivePreviewData | null>();

function evictOldFonts() {
  while (loadedFontCache.size > MAX_FONT_FACES) {
    const oldestKey = loadedFontCache.keys().next().value;
    if (!oldestKey) break;
    const entry = loadedFontCache.get(oldestKey);
    loadedFontCache.delete(oldestKey);
    if (entry?.face && typeof document !== 'undefined' && document.fonts) {
      try {
        document.fonts.delete(entry.face);
      } catch {
        // ignore
      }
    }
  }
}

function setBoundedTextCache(key: string, value: string) {
  if (textSnippetCache.size > 240) {
    const oldest = textSnippetCache.keys().next().value;
    if (oldest) textSnippetCache.delete(oldest);
  }
  textSnippetCache.set(key, value);
}

function prismLangForExt(ext: string): string | null {
  switch (ext) {
    case 'ts': case 'mts': case 'cts': return 'typescript';
    case 'tsx': return 'tsx';
    case 'js': case 'mjs': case 'cjs': return 'javascript';
    case 'jsx': return 'jsx';
    case 'rs': return 'rust';
    case 'py': return 'python';
    case 'go': return 'go';
    case 'c': case 'h': return 'c';
    case 'cpp': case 'hpp': return 'cpp';
    case 'css': case 'scss': case 'sass': case 'less': return 'css';
    case 'html': case 'htm': case 'xml': return 'markup';
    case 'json': case 'jsonc': case 'jsonl': return 'json';
    case 'yaml': case 'yml': return 'yaml';
    case 'toml': case 'ini': case 'cfg': case 'conf': case 'env': return 'ini';
    case 'sql': return 'sql';
    case 'sh': case 'bash': case 'zsh': return 'bash';
    case 'md': case 'markdown': case 'mdx': return 'markdown';
    default: return null;
  }
}

function accentForExt(ext: string): string {
  if (ext === 'md' || ext === 'markdown' || ext === 'mdx') return '#60a5fa';
  if (ext === 'rs') return '#fb923c';
  if (ext === 'ts' || ext === 'tsx') return '#38bdf8';
  if (ext === 'js' || ext === 'jsx' || ext === 'mjs') return '#facc15';
  if (ext === 'py') return '#4ade80';
  if (ext === 'json' || ext === 'jsonc' || ext === 'jsonl') return '#c084fc';
  if (ext === 'css' || ext === 'scss') return '#22d3ee';
  if (ext === 'html' || ext === 'htm' || ext === 'xml') return '#f87171';
  if (ext === 'sql') return '#2dd4bf';
  if (ext === 'yaml' || ext === 'yml' || ext === 'toml') return '#a78bfa';
  if (ext === 'docx' || ext === 'doc') return '#3b82f6';
  if (ext === 'rtf' || ext === 'odt') return '#14b8a6';
  if (ARCHIVE_EXTS.has(ext)) return '#f59e0b';
  return '#94a3b8';
}

function stripSimpleMdInline(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
}

const FontThumb: React.FC<{
  entryId: number;
  ext: string;
  name: string;
  variant: 'card' | 'inspector' | 'list';
}> = ({ entryId, ext, name, variant }) => {
  const cacheKey = `font-${entryId}`;
  const [fontFamily, setFontFamily] = useState<string | null>(
    () => loadedFontCache.get(cacheKey)?.family ?? null,
  );
  const [failed, setFailed] = useState<boolean>(
    () => Boolean(loadedFontCache.get(cacheKey)?.failed),
  );

  useEffect(() => {
    const cached = loadedFontCache.get(cacheKey);
    if (cached) {
      if (cached.failed) setFailed(true);
      else setFontFamily(cached.family);
      return;
    }
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
      setFailed(true);
      return;
    }
    let alive = true;
    const fam = `vvault_font_${entryId}`;
    const url = vaultTransport.resolveAssetUrl(entryId);
    const face = new FontFace(fam, `url("${url}")`);
    face
      .load()
      .then((loaded) => {
        if (!alive) return;
        document.fonts.add(loaded);
        loadedFontCache.set(cacheKey, { family: fam, face: loaded });
        evictOldFonts();
        setFontFamily(fam);
      })
      .catch(() => {
        if (!alive) return;
        loadedFontCache.set(cacheKey, { family: fam, face, failed: true });
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [entryId, cacheKey]);

  if (variant === 'list') {
    return (
      <span
        style={{
          fontFamily: fontFamily ? `"${fontFamily}", serif` : praxisVars.fontUi,
          fontSize: 13,
          fontWeight: 700,
          color: praxisVars.textPrimary,
        }}
      >
        Aa
      </span>
    );
  }

  const isInspector = variant === 'inspector';
  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isInspector ? '28px 16px 14px' : '12px 10px 10px',
        boxSizing: 'border-box',
        backgroundColor: praxisVars.surfaceInset,
        backgroundImage:
          'radial-gradient(color-mix(in srgb, var(--praxis-text-muted) 26%, transparent) 1px, transparent 1px)',
        backgroundSize: isInspector ? '14px 14px' : '12px 12px',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'center',
          width: '92%',
          borderBottom: `1px solid color-mix(in srgb, ${praxisVars.accentPrimary} 36%, transparent)`,
          paddingBottom: isInspector ? 6 : 4,
          marginBottom: isInspector ? 10 : 6,
        }}
      >
        <span
          style={{
            fontFamily: fontFamily ? `"${fontFamily}", sans-serif` : praxisVars.fontUi,
            fontSize: isInspector ? 64 : 44,
            lineHeight: 1.02,
            color: praxisVars.textPrimary,
            fontWeight: fontFamily ? 'normal' : 700,
            letterSpacing: '-0.02em',
            opacity: failed ? 0.55 : 1,
          }}
        >
          {isInspector ? 'Ag' : 'Aa'}
        </span>
      </div>
      <div
        style={{
          fontFamily: fontFamily ? `"${fontFamily}", sans-serif` : praxisVars.fontUi,
          fontSize: isInspector ? 14 : 10.5,
          lineHeight: 1.25,
          color: praxisVars.textSecondary,
          maxWidth: '94%',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          textAlign: 'center',
        }}
      >
        {isInspector ? 'ABCDEFGHIJ abcdef 0123456789' : name.replace(/\.[^.]+$/, '')}
      </div>
      <span
        style={{
          position: 'absolute',
          right: 7,
          bottom: 6,
          fontSize: 9,
          fontWeight: 700,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: praxisVars.textMuted,
          fontFamily: praxisVars.fontMono,
        }}
      >
        {ext}
      </span>
    </div>
  );
};

const ArchiveThumb: React.FC<{
  entryId: number;
  ext: string;
  variant: 'card' | 'inspector' | 'list';
}> = ({ entryId, ext, variant }) => {
  const [preview, setPreview] = useState<ArchivePreviewData | null | undefined>(
    () => (archivePreviewCache.has(entryId) ? archivePreviewCache.get(entryId) : undefined),
  );
  const accent = accentForExt(ext);

  useEffect(() => {
    if (ext !== 'zip') {
      setPreview(null);
      return;
    }
    if (archivePreviewCache.has(entryId)) {
      setPreview(archivePreviewCache.get(entryId));
      return;
    }
    let alive = true;
    vaultTransport
      .query<ArchivePreviewData>('entry.archive_preview', { entry_id: entryId })
      .then((res) => {
        archivePreviewCache.set(entryId, res);
        if (alive) setPreview(res);
      })
      .catch(() => {
        archivePreviewCache.set(entryId, null);
        if (alive) setPreview(null);
      });
    return () => {
      alive = false;
    };
  }, [entryId, ext]);

  if (variant === 'list') {
    return (
      <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6z" />
        <path d="M12 10v2m0 2v2m-1-5h2m-2 3h2" />
      </svg>
    );
  }

  const isInspector = variant === 'inspector';
  const remaining = preview ? Math.max(0, preview.file_count - preview.sample_names.length) : 0;
  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: isInspector ? 10 : 7,
        padding: isInspector ? '32px 16px 14px' : '12px 10px 10px',
        boxSizing: 'border-box',
        background: `linear-gradient(155deg, color-mix(in srgb, ${accent} 10%, ${praxisVars.surfaceInset}), ${praxisVars.surfaceInset})`,
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div
          style={{
            width: isInspector ? 44 : 34,
            height: isInspector ? 44 : 34,
            borderRadius: 10,
            backgroundColor: `color-mix(in srgb, ${accent} 16%, transparent)`,
            border: `1px solid color-mix(in srgb, ${accent} 40%, transparent)`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <svg
            width={isInspector ? 24 : 19}
            height={isInspector ? 24 : 19}
            viewBox="0 0 24 24"
            fill="none"
            stroke={accent}
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8" />
            <rect x="2" y="4" width="20" height="4" rx="1" />
            <path d="M12 8v3m-1 2h2m-2 3h2m-1 1v2" />
          </svg>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span
            style={{
              fontSize: isInspector ? 13 : 11,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: praxisVars.textPrimary,
              fontFamily: praxisVars.fontMono,
            }}
          >
            {ext}
          </span>
          {preview ? (
            <span style={{ fontSize: isInspector ? 11 : 9.5, color: praxisVars.textSecondary }}>
              {preview.file_count} {preview.file_count === 1 ? 'file' : 'files'}
              {preview.folder_count > 0 ? ` · ${preview.folder_count} dir` : ''}
            </span>
          ) : (
            <span style={{ fontSize: 9.5, color: praxisVars.textMuted }}>Archive</span>
          )}
        </div>
      </div>

      {preview && preview.sample_names.length > 0 && (
        <div
          style={{
            width: '92%',
            display: 'flex',
            flexDirection: 'column',
            gap: 2.5,
            padding: isInspector ? '8px 10px' : '5px 7px',
            borderRadius: 7,
            backgroundColor: 'color-mix(in srgb, var(--praxis-surface-panel) 72%, transparent)',
            border: `1px solid ${praxisVars.borderSubtle}`,
            boxSizing: 'border-box',
          }}
        >
          {preview.sample_names.slice(0, isInspector ? 4 : 3).map((sample, idx) => (
            <div
              key={`${sample}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                fontSize: isInspector ? 10.5 : 9,
                fontFamily: praxisVars.fontMono,
                color: praxisVars.textSecondary,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
              }}
            >
              <span
                style={{
                  width: 4,
                  height: 4,
                  borderRadius: '50%',
                  backgroundColor: accent,
                  flexShrink: 0,
                }}
              />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{sample}</span>
            </div>
          ))}
          {(remaining > 0 || preview.total_uncompressed_bytes > 0) && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 8.5,
                color: praxisVars.textMuted,
                marginTop: 2,
              }}
            >
              <span>{remaining > 0 ? `+${remaining} more` : ''}</span>
              <span>
                {preview.total_uncompressed_bytes > 0
                  ? formatBytes(preview.total_uncompressed_bytes)
                  : ''}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const OfficeDocThumb: React.FC<{ ext: string; name: string; variant: 'card' | 'inspector' | 'list' }> = ({
  ext,
  name,
  variant,
}) => {
  const accent = accentForExt(ext);
  if (variant === 'list') {
    return (
      <span style={{ fontSize: 9, fontWeight: 700, color: accent, fontFamily: praxisVars.fontMono, textTransform: 'uppercase' }}>
        {ext.slice(0, 3)}
      </span>
    );
  }
  const isInspector = variant === 'inspector';
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: isInspector ? '32px 18px 14px' : '12px',
        boxSizing: 'border-box',
        background: `linear-gradient(160deg, color-mix(in srgb, ${accent} 12%, ${praxisVars.surfaceInset}), ${praxisVars.surfaceInset})`,
      }}
    >
      <div
        style={{
          width: isInspector ? 68 : 48,
          height: isInspector ? 84 : 60,
          borderRadius: 6,
          backgroundColor: praxisVars.surfacePanel,
          border: `1px solid color-mix(in srgb, ${accent} 45%, transparent)`,
          padding: isInspector ? '10px 8px' : '8px 6px',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          boxShadow: '0 4px 14px rgba(0,0,0,0.18)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ height: 3, width: '65%', borderRadius: 2, backgroundColor: accent }} />
          <div style={{ height: 2, width: '92%', borderRadius: 2, backgroundColor: praxisVars.borderStrong }} />
          <div style={{ height: 2, width: '80%', borderRadius: 2, backgroundColor: praxisVars.borderStrong }} />
          <div style={{ height: 2, width: '88%', borderRadius: 2, backgroundColor: praxisVars.borderSubtle }} />
          <div style={{ height: 2, width: '58%', borderRadius: 2, backgroundColor: praxisVars.borderSubtle }} />
        </div>
        <span
          style={{
            fontSize: isInspector ? 9 : 8,
            fontWeight: 700,
            color: accent,
            fontFamily: praxisVars.fontMono,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          {ext}
        </span>
      </div>
      {isInspector && (
        <span
          style={{
            fontSize: 11,
            color: praxisVars.textSecondary,
            maxWidth: '90%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {name}
        </span>
      )}
    </div>
  );
};

const TextCodeThumb: React.FC<{
  entryId: number;
  ext: string;
  cacheKey?: string;
  variant: 'card' | 'inspector' | 'list';
}> = ({ entryId, ext, cacheKey, variant }) => {
  const fullKey = `${entryId}:${cacheKey ?? ext}`;
  const [snippet, setSnippet] = useState<string | null>(
    () => textSnippetCache.get(fullKey) ?? null,
  );
  const accent = accentForExt(ext);
  const isMd = ext === 'md' || ext === 'markdown' || ext === 'mdx';
  const lang = prismLangForExt(ext);

  useEffect(() => {
    if (variant === 'list') return;
    if (textSnippetCache.has(fullKey)) {
      setSnippet(textSnippetCache.get(fullKey) ?? '');
      return;
    }
    let alive = true;
    const url = vaultTransport.resolveAssetUrl(entryId);
    void fetch(url, { headers: { Range: 'bytes=0-1400' } })
      .then((r) => (r.ok ? r.text() : ''))
      .then((raw) => {
        if (!alive) return;
        const clean = raw.includes('\u0000') ? '' : raw.slice(0, 1200);
        setBoundedTextCache(fullKey, clean);
        setSnippet(clean);
      })
      .catch(() => {
        if (!alive) return;
        setBoundedTextCache(fullKey, '');
        setSnippet('');
      });
    return () => {
      alive = false;
    };
  }, [entryId, fullKey, variant]);

  if (variant === 'list') {
    return (
      <span
        style={{
          fontSize: 8.5,
          fontWeight: 700,
          color: accent,
          fontFamily: praxisVars.fontMono,
          textTransform: 'uppercase',
        }}
      >
        {ext.slice(0, 3)}
      </span>
    );
  }

  const isInspector = variant === 'inspector';
  const lines = snippet ? snippet.split(/\r?\n/).slice(0, isInspector ? 18 : 12) : [];

  const highlightedHtml = (() => {
    if (!snippet || isMd || !lang) return null;
    const grammar = Prism.languages[lang];
    if (!grammar) return null;
    try {
      return Prism.highlight(lines.join('\n'), grammar, lang);
    } catch {
      return null;
    }
  })();

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: praxisVars.surfaceInset,
        padding: isInspector ? '10px 12px 0' : '7px 8px 0',
        boxSizing: 'border-box',
        overflow: 'hidden',
        textAlign: 'left',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: isInspector ? 7 : 4,
          paddingBottom: 4,
          borderBottom: `1px solid ${praxisVars.borderSubtle}`,
          flexShrink: 0,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: accent }} />
          <span
            style={{
              fontSize: isInspector ? 9.5 : 8.5,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: praxisVars.textSecondary,
              fontFamily: praxisVars.fontMono,
            }}
          >
            {ext}
          </span>
        </span>
      </div>

      <div style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
        {!snippet ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 4 }}>
            <div style={{ height: 3, width: '82%', borderRadius: 2, backgroundColor: praxisVars.borderStrong, opacity: 0.6 }} />
            <div style={{ height: 3, width: '64%', borderRadius: 2, backgroundColor: praxisVars.borderSubtle }} />
            <div style={{ height: 3, width: '90%', borderRadius: 2, backgroundColor: praxisVars.borderSubtle }} />
            <div style={{ height: 3, width: '52%', borderRadius: 2, backgroundColor: praxisVars.borderSubtle }} />
          </div>
        ) : isMd ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: isInspector ? 4 : 2.5 }}>
            {lines.map((line, i) => {
              const trim = line.trim();
              if (!trim) return <div key={i} style={{ height: 4 }} />;
              if (trim.startsWith('#')) {
                const heading = trim.replace(/^#+\s*/, '');
                return (
                  <div
                    key={i}
                    style={{
                      fontSize: isInspector ? 12 : 9.5,
                      fontWeight: 700,
                      color: praxisVars.textPrimary,
                      lineHeight: 1.25,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {stripSimpleMdInline(heading)}
                  </div>
                );
              }
              if (/^[-*+]\s+/.test(trim)) {
                return (
                  <div
                    key={i}
                    style={{
                      display: 'flex',
                      alignItems: 'baseline',
                      gap: 4,
                      fontSize: isInspector ? 10.5 : 8.5,
                      color: praxisVars.textSecondary,
                      lineHeight: 1.3,
                    }}
                  >
                    <span style={{ color: accent, fontWeight: 700 }}>•</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {stripSimpleMdInline(trim.replace(/^[-*+]\s+/, ''))}
                    </span>
                  </div>
                );
              }
              return (
                <div
                  key={i}
                  style={{
                    fontSize: isInspector ? 10.5 : 8.5,
                    color: praxisVars.textSecondary,
                    lineHeight: 1.3,
                    overflow: 'hidden',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                  }}
                >
                  {stripSimpleMdInline(trim)}
                </div>
              );
            })}
          </div>
        ) : highlightedHtml ? (
          <pre
            className={`language-${lang}`}
            style={{
              margin: 0,
              fontSize: isInspector ? 10 : 8.2,
              lineHeight: 1.4,
              fontFamily: praxisVars.fontMono,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: praxisVars.textSecondary,
              background: 'transparent',
            }}
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <pre
            style={{
              margin: 0,
              fontSize: isInspector ? 10.5 : 8.5,
              lineHeight: 1.4,
              fontFamily: ext === 'txt' || ext === 'srt' || ext === 'vtt' ? praxisVars.fontUi : praxisVars.fontMono,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              color: praxisVars.textSecondary,
            }}
          >
            {lines.join('\n')}
          </pre>
        )}
      </div>

      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: isInspector ? 32 : 22,
          background: `linear-gradient(to bottom, transparent, ${praxisVars.surfaceInset})`,
          pointerEvents: 'none',
        }}
      />
    </div>
  );
};

export interface RichFileThumbnailProps {
  entryId: number;
  ext: string;
  name: string;
  variant: 'card' | 'inspector' | 'list';
  cacheKey?: string;
}

export const RichFileThumbnail: React.FC<RichFileThumbnailProps> = ({
  entryId,
  ext,
  name,
  variant,
  cacheKey,
}) => {
  const e = ext.toLowerCase();
  if (FONT_EXTS.has(e)) {
    return <FontThumb entryId={entryId} ext={e} name={name} variant={variant} />;
  }
  if (ARCHIVE_EXTS.has(e)) {
    return <ArchiveThumb entryId={entryId} ext={e} variant={variant} />;
  }
  if (OFFICE_DOC_EXTS.has(e)) {
    return <OfficeDocThumb ext={e} name={name} variant={variant} />;
  }
  return <TextCodeThumb entryId={entryId} ext={e} cacheKey={cacheKey} variant={variant} />;
};
