import React, { useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderOpen,
  Layers,
  Pause,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  ColorPicker,
  PraxisBadge,
  PraxisButton,
  PraxisCheckboxListItem,
  PraxisIconButton,
  PraxisSegmented,
  PraxisSlider,
  PraxisSurface,
  PraxisText,
  PraxisToggleButton,
} from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { vaultTransport, type EntryDetailDto } from '../../transport';
import { formatBytes, sharedStyles } from '../../styles/shared';
import { usePaletteSwatchMenu } from '../../hooks/usePaletteSwatchMenu';
import { useManagedMediaRef } from '../../media/playbackCoordinator';
import { useVaultStore } from '../../store/vaultStore';
import { useAppPreferences } from '../../store/preferencesStore';
import { OdtViewer, RtfViewer } from './RichTextViewer';

const styles = stylex.create({
  stage: {
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'auto',
    position: 'relative',
  },
  media: {
    maxWidth: '100%',
    maxHeight: '100%',
    objectFit: 'contain',
    display: 'block',
    userSelect: 'none',
  },
  docCard: {
    width: 'min(840px, 92%)',
    maxHeight: '86%',
    overflowY: 'auto',
  },
  codePre: {
    margin: 0,
    fontFamily: praxisVars.fontMono,
    fontSize: '12px',
    lineHeight: 1.55,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    color: praxisVars.textPrimary,
  },
  htmlBody: {
    fontSize: '14px',
    lineHeight: 1.65,
    color: praxisVars.textPrimary,
  },
  psdLayout: {
    display: 'flex',
    width: '100%',
    height: '100%',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'center',
  },
  layersDrawer: {
    width: '230px',
    maxHeight: '78%',
    overflowY: 'auto',
    flexShrink: 0,
  },
  controlBar: {
    position: 'absolute',
    bottom: '12px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 10,
  },
  colorGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
    gap: '10px',
    width: 'min(760px, 90%)',
  },
  swatchCard: {
    height: '120px',
    borderRadius: praxisVars.radiusControl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    display: 'flex',
    alignItems: 'flex-end',
    padding: '8px',
    cursor: 'pointer',
  },
  zipRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    paddingBlock: '4px',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: praxisVars.borderSubtle,
  },
});

export type ViewerInteractionMode = 'spatial-raster' | 'timeline-media' | 'document-native';

export function classifyViewerMode(ext: string, isAnimated = false): ViewerInteractionMode {
  const e = ext.trim().replace(/^\./, '').toLowerCase();
  if (VIDEO_EXTS.has(e) || AUDIO_EXTS.has(e) || e === 'gif' || (e === 'webp' && isAnimated) || e === 'apng' || (e === 'png' && isAnimated)) {
    return 'timeline-media';
  }
  if (
    CODE_EXTS.has(e) ||
    e === 'md' ||
    e === 'markdown' ||
    e === 'txt' ||
    e === 'pdf' ||
    e === 'rtf' ||
    e === 'odt' ||
    e === 'docx' ||
    e === 'zip' ||
    e === 'url' ||
    e === 'colour'
  ) {
    return 'document-native';
  }
  if (
    RASTER_EXTS.has(e) ||
    e === 'gif' ||
    e === 'webp' ||
    e === 'psd' ||
    e === 'psb' ||
    e === 'ai' ||
    e === 'afphoto' ||
    e === 'afdesign' ||
    e === 'afpub' ||
    e === 'af' ||
    e === 'fig' ||
    e === 'sketch' ||
    e === 'kra' ||
    e === 'ora' ||
    e === 'procreate' ||
    MODEL3D_EXTS.has(e) ||
    OBJ_FBX_EXTS.has(e) ||
    FONT_EXTS.has(e)
  ) {
    return 'spatial-raster';
  }
  return 'document-native';
}

const RASTER_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff']);
const DESIGN_PREVIEW_EXTS = new Set([
  'af',
  'afphoto',
  'afdesign',
  'afpub',
  'fig',
  'sketch',
  'kra',
  'ora',
  'procreate',
]);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv', 'avi', 'ogv', 'm4v']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a']);
const MODEL3D_EXTS = new Set(['glb', 'gltf']);
const OBJ_FBX_EXTS = new Set(['obj', 'fbx']);
const FONT_EXTS = new Set(['ttf', 'otf', 'woff', 'woff2']);
const CODE_EXTS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'rs',
  'json',
  'css',
  'scss',
  'less',
  'html',
  'htm',
  'toml',
  'sql',
  'yaml',
  'yml',
  'py',
  'cpp',
  'c',
  'h',
  'hpp',
  'cs',
  'java',
  'go',
  'rb',
  'php',
  'swift',
  'kt',
  'lua',
  'graphql',
  'gql',
  'diff',
  'patch',
  'dockerfile',
  'makefile',
  'vue',
  'svelte',
  'xml',
  'sh',
  'ps1',
  'bat',
  'cmd',
  'csv',
  'ini',
  'env',
  'log',
]);

const PRISM_LANGUAGE_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  rs: 'rust',
  json: 'json',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'markup',
  htm: 'markup',
  vue: 'markup',
  svelte: 'markup',
  toml: 'toml',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  py: 'python',
  cpp: 'cpp',
  hpp: 'cpp',
  c: 'c',
  h: 'c',
  cs: 'csharp',
  java: 'java',
  go: 'go',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  lua: 'lua',
  graphql: 'graphql',
  gql: 'graphql',
  diff: 'diff',
  patch: 'diff',
  dockerfile: 'docker',
  makefile: 'makefile',
  xml: 'markup',
  sh: 'bash',
  ps1: 'powershell',
  bat: 'batch',
  cmd: 'batch',
  csv: 'csv',
  ini: 'ini',
  env: 'ini',
  log: 'log',
};

const PRISM_LANGUAGE_LOADERS: Record<string, () => Promise<unknown>> = {
  typescript: () => import('prismjs/components/prism-typescript'),
  tsx: async () => {
    await import('prismjs/components/prism-jsx');
    await import('prismjs/components/prism-typescript');
    await import('prismjs/components/prism-tsx');
  },
  jsx: () => import('prismjs/components/prism-jsx'),
  rust: () => import('prismjs/components/prism-rust'),
  json: () => import('prismjs/components/prism-json'),
  toml: () => import('prismjs/components/prism-toml'),
  sql: () => import('prismjs/components/prism-sql'),
  yaml: () => import('prismjs/components/prism-yaml'),
  python: () => import('prismjs/components/prism-python'),
  cpp: async () => {
    await import('prismjs/components/prism-c');
    await import('prismjs/components/prism-cpp');
  },
  c: () => import('prismjs/components/prism-c'),
  csharp: () => import('prismjs/components/prism-csharp'),
  java: () => import('prismjs/components/prism-java'),
  bash: () => import('prismjs/components/prism-bash'),
  powershell: () => import('prismjs/components/prism-powershell'),
  batch: () => import('prismjs/components/prism-batch'),
  ini: () => import('prismjs/components/prism-ini'),
  csv: () => import('prismjs/components/prism-csv'),
  log: () => import('prismjs/components/prism-log'),
  go: () => import('prismjs/components/prism-go'),
  ruby: () => import('prismjs/components/prism-ruby'),
  php: () => import('prismjs/components/prism-php'),
  swift: () => import('prismjs/components/prism-swift'),
  kotlin: () => import('prismjs/components/prism-kotlin'),
  lua: () => import('prismjs/components/prism-lua'),
  scss: () => import('prismjs/components/prism-scss'),
  less: () => import('prismjs/components/prism-less'),
  graphql: () => import('prismjs/components/prism-graphql'),
  diff: () => import('prismjs/components/prism-diff'),
  docker: () => import('prismjs/components/prism-docker'),
  makefile: () => import('prismjs/components/prism-makefile'),
};

interface PsdLayerInfo {
  name: string;
  hidden: boolean;
  left: number;
  top: number;
  canvas?: HTMLCanvasElement;
}

const CloudOfflineCard: React.FC<{ detail: EntryDetailDto }> = ({ detail }) => {
  const hydrateCloudEntry = useVaultStore((s) => s.hydrateCloudEntry);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [previewOk, setPreviewOk] = useState(true);
  const provider = detail.cloud_provider ?? 'Cloud storage';
  const thumbUrl = vaultTransport.resolveThumbUrl(detail.id);

  useEffect(() => {
    setMessage(null);
    setPreviewOk(true);
  }, [detail.id]);

  const hydrate = async () => {
    setBusy(true);
    setMessage(null);
    const result = await hydrateCloudEntry(detail.id);
    if (result && !result.hydrated) {
      setMessage(result.message);
    }
    setBusy(false);
  };

  return (
    <div {...stylex.props(styles.stage)}>
      <PraxisSurface variant="panel" padding="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', maxWidth: 620 }}>
          <PraxisBadge label={`CLOUD ONLY · ${provider.toUpperCase()}`} variant="warning" />
          {previewOk && (
            <img
              src={thumbUrl}
              alt={`Cached preview of ${detail.filename}`}
              draggable={false}
              onError={() => setPreviewOk(false)}
              style={{
                maxWidth: '100%',
                maxHeight: 280,
                objectFit: 'contain',
                borderRadius: 8,
                border: `1px solid ${praxisVars.borderSubtle}`,
              }}
            />
          )}
          <PraxisText size="md" weight="semibold">
            {detail.filename}
          </PraxisText>
          <div style={{ textAlign: 'center' }}>
            <PraxisText size="sm" color="secondary">
              {detail.link_status === 'cloud_offline'
                ? `This file is stored online only in ${provider}. Scanning never downloads cloud files automatically.`
                : `${provider} is preparing this file.`}
            </PraxisText>
          </div>
          <div style={{ textAlign: 'center' }}>
            <PraxisText size="xs" color="secondary">
              {previewOk
                ? 'A cached preview stays available offline. Download the original to preview full quality and refresh metadata.'
                : 'No cached preview is available yet. Download the original to preview full quality.'}
            </PraxisText>
          </div>
          {message && (
            <div style={{ textAlign: 'center' }}>
              <PraxisText size="xs" color="secondary">
                {message}
              </PraxisText>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <PraxisButton
              label={busy ? `Downloading from ${provider}...` : message ? 'Try again' : `Download from ${provider}`}
              variant="primary"
              icon={busy ? <RefreshCw size={14} /> : <CloudDownload size={14} />}
              isDisabled={busy}
              onClick={() => void hydrate()}
            />
            <PraxisButton
              label="Open in OS"
              variant="secondary"
              onClick={() => void vaultTransport.openInOs(detail.id)}
            />
          </div>
        </div>
      </PraxisSurface>
    </div>
  );
};

export const OfflineAssetViewer: React.FC<{
  detail: EntryDetailDto;
  onToast?: (msg: string) => void;
}> = React.memo(({ detail, onToast }) => {
  const ext = detail.ext.toLowerCase();
  const assetUrl = vaultTransport.resolveAssetUrl(detail.id);
  const isVirtual = detail.root_id === null;

  if (detail.link_status === 'cloud_offline') {
    return <CloudOfflineCard detail={detail} />;
  }

  if (ext === 'colour') {
    return <ColourViewer detail={detail} onToast={onToast} />;
  }

  if (ext === 'url') {
    return <UrlViewer detail={detail} assetUrl={isVirtual ? null : assetUrl} />;
  }

  if (ext === 'odt') {
    return <OdtViewer assetUrl={assetUrl} />;
  }

  if (ext === 'rtf') {
    return <RtfViewer assetUrl={isVirtual ? null : assetUrl} noteFallback={detail.note} />;
  }

  if (ext === 'md' || ext === 'txt' || (isVirtual && !CODE_EXTS.has(ext) && ext !== 'colour')) {
    return (
      <MarkdownViewer
        assetUrl={isVirtual ? null : assetUrl}
        noteFallback={detail.note}
        plainText={ext === 'txt'}
      />
    );
  }

  if (ext === 'psd' || ext === 'psb') {
    return (
      <PsdViewer
        assetUrl={assetUrl}
        entryId={detail.id}
        filename={detail.filename}
        sizeBytes={detail.size_bytes}
        width={detail.width}
        height={detail.height}
      />
    );
  }

  if (ext === 'pdf' || ext === 'ai') {
    return <PdfViewer assetUrl={assetUrl} entryId={detail.id} ext={ext} />;
  }

  if (ext === 'docx') {
    return <DocxViewer assetUrl={assetUrl} />;
  }

  if (ext === 'zip') {
    return <ZipViewer assetUrl={assetUrl} />;
  }

  if (FONT_EXTS.has(ext)) {
    return <FontViewer assetUrl={assetUrl} entryId={detail.id} title={detail.title} />;
  }

  if (OBJ_FBX_EXTS.has(ext)) {
    return <Mesh3DViewer assetUrl={assetUrl} ext={ext} title={detail.title} />;
  }

  if (MODEL3D_EXTS.has(ext)) {
    return <Model3DViewer assetUrl={assetUrl} title={detail.title} />;
  }

  if (VIDEO_EXTS.has(ext)) {
    return <VideoAssetViewer entryId={detail.id} assetUrl={assetUrl} ext={ext} filename={detail.filename} />;
  }

  if (AUDIO_EXTS.has(ext)) {
    return <AudioWaveformViewer assetUrl={assetUrl} title={detail.title} />;
  }

  if (
    ext === 'gif' ||
    (ext === 'webp' && detail.is_animated)
  ) {
    return (
      <div {...stylex.props(styles.stage)}>
        <img
          src={assetUrl}
          alt={detail.title}
          crossOrigin="anonymous"
          draggable={false}
          {...stylex.props(styles.media)}
        />
      </div>
    );
  }

  if (
    ext === 'apng' ||
    (ext === 'png' && detail.is_animated)
  ) {
    return <AnimatedFrameViewer assetUrl={assetUrl} ext={ext} title={detail.title} />;
  }

  if (CODE_EXTS.has(ext)) {
    return <CodeViewer assetUrl={assetUrl} ext={ext} />;
  }

  if (RASTER_EXTS.has(ext)) {
    return <SafeRasterViewer assetUrl={assetUrl} detail={detail} />;
  }

  if (DESIGN_PREVIEW_EXTS.has(ext)) {
    return <DesignFilePreviewViewer detail={detail} ext={ext} />;
  }

  return <UnsupportedPreviewCard detail={detail} ext={ext} />;
});

const DesignFilePreviewViewer: React.FC<{
  detail: EntryDetailDto;
  ext: string;
}> = ({ detail, ext }) => {
  const highResUrl = vaultTransport.resolveDesignPreviewUrl(detail.id);
  const thumbUrl = vaultTransport.resolveThumbUrl(detail.id, detail.filename);
  const [src, setSrc] = useState(highResUrl);
  const [usedFallback, setUsedFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadedDims, setLoadedDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setSrc(highResUrl);
    setUsedFallback(false);
    setFailed(false);
    setLoadedDims(null);
  }, [detail.id, highResUrl]);

  if (failed) {
    return (
      <UnsupportedPreviewCard
        detail={detail}
        ext={ext}
        reason={`No embedded preview found inside this .${ext.toUpperCase()} file yet.`}
      />
    );
  }

  const displayW = loadedDims?.w || detail.width;
  const displayH = loadedDims?.h || detail.height;

  return (
    <div {...stylex.props(styles.stage)}>
      <img
        src={src}
        alt={detail.title || detail.filename}
        crossOrigin="anonymous"
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            setLoadedDims({ w: img.naturalWidth, h: img.naturalHeight });
          }
        }}
        onError={() => {
          if (!usedFallback && src !== thumbUrl) {
            setUsedFallback(true);
            setSrc(thumbUrl);
          } else {
            setFailed(true);
          }
        }}
        {...stylex.props(styles.media)}
      />
      <div {...stylex.props(styles.controlBar)}>
        <PraxisSurface variant="elevated" padding="sm">
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisBadge label={`.${ext.toUpperCase()}`} variant="info" />
            <PraxisBadge
              label={usedFallback ? 'Cached Thumbnail' : 'Full Embedded Preview'}
              variant="neutral"
            />
            {displayW > 0 && displayH > 0 && (
              <PraxisText size="xs" color="secondary">
                {displayW}x{displayH}
              </PraxisText>
            )}
            <PraxisText size="xs" color="secondary">
              {formatBytes(detail.size_bytes)}
            </PraxisText>
            <PraxisButton
              label="Open in OS"
              variant="ghost"
              icon={<ExternalLink size={13} />}
              onClick={() => void vaultTransport.openInOs(detail.id)}
            />
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const SafeRasterViewer: React.FC<{ assetUrl: string; detail: EntryDetailDto }> = ({
  assetUrl,
  detail,
}) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [assetUrl]);
  if (failed) {
    return <UnsupportedPreviewCard detail={detail} ext={detail.ext.toLowerCase()} reason="Browser could not decode this image directly." />;
  }
  return (
    <div {...stylex.props(styles.stage)}>
      <img
        src={assetUrl}
        alt={detail.title}
        crossOrigin="anonymous"
        draggable={false}
        onError={() => setFailed(true)}
        {...stylex.props(styles.media)}
      />
    </div>
  );
};

const UnsupportedPreviewCard: React.FC<{
  detail: EntryDetailDto;
  ext: string;
  reason?: string;
}> = ({ detail, ext, reason }) => {
  const [thumbOk, setThumbOk] = useState(true);
  useEffect(() => setThumbOk(true), [detail.id]);
  return (
    <div {...stylex.props(styles.stage)}>
      <PraxisSurface variant="panel" padding="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', maxWidth: 520, textAlign: 'center' }}>
          {thumbOk ? (
            <img
              src={vaultTransport.resolveThumbUrl(detail.id)}
              alt={`Cached preview of ${detail.filename}`}
              draggable={false}
              onError={() => setThumbOk(false)}
              style={{
                maxWidth: '100%',
                maxHeight: 280,
                objectFit: 'contain',
                borderRadius: 8,
                border: `1px solid ${praxisVars.borderSubtle}`,
              }}
            />
          ) : (
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: 14,
                border: `1px solid ${praxisVars.borderSubtle}`,
                backgroundColor: praxisVars.surfaceInset,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: praxisVars.textMuted,
              }}
            >
              <FileIcon size={28} />
            </div>
          )}
          <PraxisBadge label={ext ? `.${ext.toUpperCase()}` : 'FILE'} variant="info" />
          <PraxisText size="md" weight="semibold">
            {detail.filename}
          </PraxisText>
          <PraxisText size="sm" color="secondary">
            {reason ?? `Preview is not available for .${ext.toUpperCase() || 'unknown'} files yet.`}
          </PraxisText>
          <PraxisText size="xs" color="secondary">
            {formatBytes(detail.size_bytes)}
            {detail.rel_path ? ` · ${detail.rel_path}` : ''}
          </PraxisText>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <PraxisButton
              label="Open in OS"
              variant="primary"
              icon={<ExternalLink size={13} />}
              onClick={() => void vaultTransport.openInOs(detail.id)}
            />
            {vaultTransport.runtimeKind === 'tauri' && (
              <PraxisButton
                label="Reveal in Explorer"
                variant="secondary"
                icon={<FolderOpen size={13} />}
                onClick={() => void vaultTransport.revealInOs(detail.id)}
              />
            )}
          </div>
        </div>
      </PraxisSurface>
    </div>
  );
};

const ColourViewer: React.FC<{
  detail: EntryDetailDto;
  onToast?: (msg: string) => void;
}> = ({ detail, onToast }) => {
  const [palette, setPalette] = useState<string[]>(detail.palette);
  const [selectedIndex, setSelectedIndex] = useState(detail.palette.length > 0 ? 0 : -1);
  const [current, setCurrent] = useState(detail.palette[0] ?? '#0C8CE9');
  const swatchMenu = usePaletteSwatchMenu();
  const paletteKey = `colour-viewer-${detail.id}`;

  useEffect(() => {
    setPalette(detail.palette);
    setSelectedIndex(detail.palette.length > 0 ? 0 : -1);
    setCurrent(detail.palette[0] ?? '#0C8CE9');
  }, [detail.id]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 14,
          width: 'min(760px, 94%)',
          maxHeight: '88%',
          overflowY: 'auto',
        }}
      >
        <div
          style={{
            padding: 12,
            borderRadius: 12,
            border: `1px solid ${praxisVars.borderSubtle}`,
            backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            width: '100%',
          }}
        >
          <PraxisText size="xs" weight="semibold">
            Palette Color · HSV Picker &amp; Screen Eyedropper
          </PraxisText>
          <ColorPicker
            value={current}
            onChange={(hex) => {
              const next = hex.toUpperCase();
              setCurrent(next);
              if (selectedIndex >= 0) {
                setPalette((previous) =>
                  previous.map((color, index) => (index === selectedIndex ? next : color)),
                );
              }
            }}
          />
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisButton
              label="Add Swatch"
              variant="secondary"
              onClick={() => {
                if (palette.includes(current)) {
                  onToast?.(`${current} is already in the palette`);
                  return;
                }
                setPalette((previous) => [...previous, current]);
                setSelectedIndex(palette.length);
                onToast?.(`Added ${current}`);
              }}
            />
            <PraxisButton
              label="Remove Swatch"
              variant="ghost"
              isDisabled={selectedIndex < 0}
              onClick={() => {
                if (selectedIndex < 0) return;
                const next = palette.filter((_, index) => index !== selectedIndex);
                setPalette(next);
                const nextIndex = next.length > 0 ? Math.min(selectedIndex, next.length - 1) : -1;
                setSelectedIndex(nextIndex);
                setCurrent(nextIndex >= 0 ? next[nextIndex] : current);
              }}
            />
          </div>
        </div>

        <div {...stylex.props(styles.colorGrid)}>
          {palette.map((hex, index) => {
            const hot = swatchMenu.isHighlighted(paletteKey, index);
            return (
              <button
                key={`${hex}-${index}`}
                type="button"
                title={`${hex} (click to copy · drag/Shift/Ctrl select · right-click to search)`}
                style={{
                  backgroundColor: hex,
                  outline:
                    hot || index === selectedIndex
                      ? `2px solid ${praxisVars.accentPrimary}`
                      : 'none',
                  outlineOffset: 2,
                }}
                {...stylex.props(styles.swatchCard)}
                onPointerDown={(e) => swatchMenu.beginPointer(paletteKey, palette, index, e)}
                onPointerEnter={() => swatchMenu.enterPointer(paletteKey, index)}
                onContextMenu={(e) => swatchMenu.openContextMenu(paletteKey, palette, index, e)}
                onClick={(e) => {
                  setSelectedIndex(index);
                  setCurrent(hex);
                  swatchMenu.handleClick(paletteKey, palette, index, e);
                }}
              >
                <PraxisBadge label={hex} variant="neutral" />
              </button>
            );
          })}
        </div>
        {swatchMenu.contextMenuNode}
        {palette.length === 0 && (
          <PraxisText size="sm" color="secondary">
            No palette yet. Use the picker and add a swatch.
          </PraxisText>
        )}
        {palette.length > 0 && (
          <PraxisButton
            label={`Copy All (${palette.length})`}
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(palette.join(', '));
              onToast?.(`Copied ${palette.length} color(s)`);
            }}
          />
        )}
      </div>
    </div>
  );
};

const UrlViewer: React.FC<{ detail: EntryDetailDto; assetUrl: string | null }> = ({
  detail,
  assetUrl,
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>(detail.links[0] ?? '');
  const [embed, setEmbed] = useState(false);
  const embeddable = /^https?:\/\//i.test(resolvedUrl);

  useEffect(() => {
    if (detail.links[0]) {
      setResolvedUrl(detail.links[0]);
      return;
    }
    if (detail.note && /^https?:\/\//i.test(detail.note.trim())) {
      setResolvedUrl(detail.note.trim());
      return;
    }
    if (!assetUrl) return;
    let alive = true;
    fetch(assetUrl)
      .then((r) => (r.ok ? r.text() : ''))
      .then((raw) => {
        if (!alive || !raw) return;
        const m = raw.match(/^URL=(.+)$/im);
        if (m?.[1]) setResolvedUrl(m[1].trim());
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [detail.id, detail.links, detail.note, assetUrl]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div style={{ width: 'min(540px, 90%)' }}>
        <PraxisSurface variant="panel" padding="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisBadge label="URL BOOKMARK" variant="info" />
              <div {...stylex.props(sharedStyles.rowCompact)}>
                {embeddable && (
                  <PraxisButton
                    label={embed ? 'Close Preview' : 'Embed Preview'}
                    variant="secondary"
                    onClick={() => setEmbed((value) => !value)}
                  />
                )}
                <PraxisButton
                  label="Open Link"
                  variant="primary"
                  icon={<ExternalLink size={13} />}
                  onClick={() => {
                    if (resolvedUrl) window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
                    else void vaultTransport.openInOs(detail.id);
                  }}
                />
              </div>
            </div>
            <PraxisText size="md" weight="semibold">
              {detail.title}
            </PraxisText>
            {resolvedUrl && (
              <PraxisText type="code" size="xs" color="secondary">
                {resolvedUrl}
              </PraxisText>
            )}
            {embed && embeddable && (
              <iframe
                title={`Embedded preview of ${detail.title}`}
                src={resolvedUrl}
                sandbox="allow-scripts allow-forms allow-popups"
                referrerPolicy="no-referrer"
                style={{
                  width: '100%',
                  height: 'min(60vh, 560px)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 8,
                  backgroundColor: '#fff',
                }}
              />
            )}
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const PSD_AUTO_DECODE_MAX_BYTES = 25 * 1024 * 1024;
const PSD_AUTO_DECODE_MAX_DIM = 4096;

interface CraftPsdLayerDto {
  index: number;
  name: string;
  hidden: boolean;
  opacity: number;
  blend_mode: string;
  left: number;
  top: number;
  width: number;
  height: number;
  has_bitmap: boolean;
  clipped: boolean;
}

interface CraftPsdInspectDto {
  engine: string;
  version: string;
  width: number;
  height: number;
  depth: number;
  color_mode: string;
  channels: number;
  dpi?: number | null;
  has_embedded_thumb?: boolean;
  layer_count: number;
  layers: CraftPsdLayerDto[];
  partial_metadata?: boolean;
}

const CraftPsdViewer: React.FC<{
  entryId: number;
  filename: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
}> = ({ entryId, filename, sizeBytes = 0, width = 0, height = 0 }) => {
  const [meta, setMeta] = useState<CraftPsdInspectDto | null>(null);
  const [showLayers, setShowLayers] = useState(false);
  const [soloLayerIdx, setSoloLayerIdx] = useState<number | null>(null);
  const [layerNotice, setLayerNotice] = useState<string | null>(null);
  const [imgSrc, setImgSrc] = useState<string>(() => vaultTransport.resolvePsdCompositeUrl(entryId));
  const [fallbackUsed, setFallbackUsed] = useState(false);

  useEffect(() => {
    setSoloLayerIdx(null);
    setShowLayers(false);
    setLayerNotice(null);
    setFallbackUsed(false);
    setMeta(null);
    setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
    let alive = true;
    void vaultTransport
      .query<CraftPsdInspectDto>('entry.psd_inspect', { entry_id: entryId })
      .then((res) => {
        if (alive && res) setMeta(res);
      })
      .catch(() => {
        if (alive) setLayerNotice('Header/layer metadata unavailable; showing preview.');
      });
    return () => {
      alive = false;
    };
  }, [entryId]);

  const handleSelectLayer = (layer: CraftPsdLayerDto) => {
    if (soloLayerIdx === layer.index) {
      setSoloLayerIdx(null);
      setLayerNotice(null);
      setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
      return;
    }
    if (!layer.has_bitmap) {
      setSoloLayerIdx(null);
      setLayerNotice(`Layer "${layer.name}" has no pixel bitmap (keeping composite preview).`);
      setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
      return;
    }
    setSoloLayerIdx(layer.index);
    setLayerNotice(null);
    setImgSrc(vaultTransport.resolvePsdLayerUrl(entryId, layer.index));
  };

  const docW = meta?.width || width;
  const docH = meta?.height || height;

  return (
    <div {...stylex.props(styles.psdLayout)}>
      <img
        src={imgSrc}
        alt={filename}
        {...stylex.props(styles.media)}
        onError={() => {
          if (soloLayerIdx !== null) {
            setLayerNotice('Selected layer could not be rendered as a standalone bitmap; showing composite.');
            setSoloLayerIdx(null);
            setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
          } else if (!fallbackUsed) {
            setFallbackUsed(true);
            setLayerNotice('Composite decode unavailable; showing cached preview thumbnail.');
            setImgSrc(vaultTransport.resolveThumbUrl(entryId, filename));
          }
        }}
      />
      <div {...stylex.props(styles.controlBar)}>
        <PraxisSurface variant="elevated" padding="sm">
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisBadge label={fallbackUsed ? 'PSD Preview Fallback' : 'Craft PSD'} variant="info" />
            <PraxisBadge label={meta?.version ?? 'PSD'} variant="neutral" />
            {docW > 0 && docH > 0 && (
              <PraxisText size="xs" color="secondary">
                {docW}x{docH}
              </PraxisText>
            )}
            {meta && (
              <PraxisText size="xs" color="secondary">
                {meta.depth}-bit · {meta.color_mode}
                {meta.dpi ? ` · ${meta.dpi} DPI` : ''}
                {sizeBytes > 0 ? ` · ${formatBytes(sizeBytes)}` : ''}
              </PraxisText>
            )}
            {soloLayerIdx !== null && (
              <PraxisButton
                label="Show Composite"
                variant="ghost"
                onClick={() => {
                  setSoloLayerIdx(null);
                  setLayerNotice(null);
                  setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
                }}
              />
            )}
            {meta && meta.layers.length > 0 && (
              <PraxisToggleButton
                label={`Layers (${meta.layer_count})`}
                icon={<Layers size={13} />}
                pressed={showLayers}
                onChange={setShowLayers}
              />
            )}
            <PraxisButton
              label="Open in OS"
              variant="ghost"
              icon={<ExternalLink size={13} />}
              onClick={() => void vaultTransport.openInOs(entryId)}
            />
          </div>
          {(layerNotice || meta?.partial_metadata) && (
            <div style={{ marginTop: 4 }}>
              <PraxisText size="xs" color="secondary">
                {layerNotice ?? 'Partial metadata parsed; composite preview shown intact.'}
              </PraxisText>
            </div>
          )}
        </PraxisSurface>
      </div>
      {showLayers && meta && meta.layers.length > 0 && (
        <div {...stylex.props(styles.layersDrawer)}>
          <PraxisSurface variant="panel" padding="sm">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div {...sharedStyles.rowBetween}>
                <PraxisText size="xs" weight="semibold">
                  PSD Layers ({meta.layer_count})
                </PraxisText>
                {soloLayerIdx !== null && (
                  <PraxisButton
                    label="All"
                    variant="ghost"
                    onClick={() => {
                      setSoloLayerIdx(null);
                      setLayerNotice(null);
                      setImgSrc(vaultTransport.resolvePsdCompositeUrl(entryId));
                    }}
                  />
                )}
              </div>
              <PraxisText size="xs" color="secondary">
                Click a raster layer to solo preview it. Click again to restore composite.
              </PraxisText>
              {meta.layers.map((l) => {
                const isSolo = soloLayerIdx === l.index;
                return (
                  <button
                    key={`${l.name}-${l.index}`}
                    type="button"
                    onClick={() => handleSelectLayer(l)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      width: '100%',
                      textAlign: 'left',
                      padding: '5px 7px',
                      borderRadius: 6,
                      border: isSolo
                        ? '1px solid rgba(96,165,250,0.75)'
                        : '1px solid rgba(255,255,255,0.06)',
                      backgroundColor: isSolo
                        ? 'rgba(71,158,245,0.2)'
                        : 'rgba(255,255,255,0.03)',
                      color: l.hidden ? 'rgba(203,213,225,0.5)' : '#e2e8f0',
                      cursor: 'pointer',
                      fontSize: 11.5,
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        flex: 1,
                      }}
                    >
                      {l.name || `Layer ${l.index + 1}`}
                    </span>
                    <span style={{ fontSize: 10, opacity: 0.7, flexShrink: 0 }}>
                      {l.has_bitmap ? l.blend_mode : 'no bitmap'}
                    </span>
                  </button>
                );
              })}
            </div>
          </PraxisSurface>
        </div>
      )}
    </div>
  );
};

const PsdViewer: React.FC<{
  assetUrl: string;
  entryId: number;
  filename: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
}> = ({ assetUrl, entryId, filename, sizeBytes = 0, width = 0, height = 0 }) => {
  const labsPsdEngine = useAppPreferences((s) => s.preferences.labsPsdEngine);
  if (labsPsdEngine === 'craft_psd') {
    return (
      <CraftPsdViewer
        entryId={entryId}
        filename={filename}
        sizeBytes={sizeBytes}
        width={width}
        height={height}
      />
    );
  }
  return (
    <LegacyPsdViewer
      assetUrl={assetUrl}
      entryId={entryId}
      filename={filename}
      sizeBytes={sizeBytes}
      width={width}
      height={height}
    />
  );
};

const LegacyPsdViewer: React.FC<{
  assetUrl: string;
  entryId: number;
  filename: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
}> = ({ assetUrl, entryId, filename, sizeBytes = 0, width = 0, height = 0 }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isHeavy =
    sizeBytes > PSD_AUTO_DECODE_MAX_BYTES ||
    Math.max(width, height) > PSD_AUTO_DECODE_MAX_DIM;
  const [decodeRequested, setDecodeRequested] = useState(!isHeavy);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!isHeavy);
  const [layers, setLayers] = useState<PsdLayerInfo[]>([]);
  const [compositeCanvas, setCompositeCanvas] = useState<HTMLCanvasElement | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [showLayers, setShowLayers] = useState(false);

  useEffect(() => {
    const heavy =
      sizeBytes > PSD_AUTO_DECODE_MAX_BYTES ||
      Math.max(width, height) > PSD_AUTO_DECODE_MAX_DIM;
    setDecodeRequested(!heavy);
    setLoading(!heavy);
    setError(null);
    setLayers([]);
    setCompositeCanvas(null);
    setDims(null);
    setShowLayers(false);
  }, [assetUrl, sizeBytes, width, height]);

  useEffect(() => {
    if (!decodeRequested) return;
    let alive = true;
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [{ readPsd }, resp] = await Promise.all([
          import('ag-psd'),
          fetch(assetUrl, { signal: ac.signal }),
        ]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = await resp.arrayBuffer();
        const psd = readPsd(buf);
        if (!alive) return;
        setDims({ w: psd.width, h: psd.height });
        setCompositeCanvas(psd.canvas ?? null);
        const extracted: PsdLayerInfo[] = (psd.children ?? []).map((ch) => ({
          name: ch.name ?? 'Layer',
          hidden: Boolean(ch.hidden),
          left: ch.left ?? 0,
          top: ch.top ?? 0,
          canvas: ch.canvas,
        }));
        setLayers(extracted);
      } catch (e) {
        if (alive && !(e instanceof DOMException && e.name === 'AbortError')) {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      ac.abort();
    };
  }, [assetUrl, decodeRequested]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !dims) return;
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, dims.w, dims.h);

    const hasLayerCanvases = layers.some((l) => l.canvas);
    if (showLayers && hasLayerCanvases) {
      for (const layer of layers) {
        if (!layer.hidden && layer.canvas) {
          ctx.drawImage(layer.canvas, layer.left, layer.top);
        }
      }
    } else if (compositeCanvas) {
      ctx.drawImage(compositeCanvas, 0, 0);
    }
  }, [dims, layers, compositeCanvas, showLayers]);

  if (!decodeRequested) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <img
          src={vaultTransport.resolveThumbUrl(entryId, filename)}
          alt={filename}
          style={{ maxWidth: '84%', maxHeight: '72vh', objectFit: 'contain', borderRadius: 8 }}
        />
        <div {...stylex.props(sharedStyles.rowCompact)}>
          <PraxisText size="xs" color="secondary">
            Fast preview ({width > 0 && height > 0 ? `${width}x${height} · ` : ''}{formatBytes(sizeBytes)})
          </PraxisText>
          <PraxisButton
            label="Load Interactive Layers (Heavy)"
            variant="secondary"
            icon={<Layers size={13} />}
            onClick={() => setDecodeRequested(true)}
          />
          <PraxisButton
            label="Open in OS"
            variant="ghost"
            icon={<ExternalLink size={13} />}
            onClick={() => void vaultTransport.openInOs(entryId)}
          />
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <img
          src={vaultTransport.resolveThumbUrl(entryId, filename)}
          alt={filename}
          style={{ maxWidth: '75%', maxHeight: '65vh', objectFit: 'contain', borderRadius: 8, opacity: 0.7 }}
        />
        <PraxisText size="sm">Decoding PSD layers offline...</PraxisText>
      </div>
    );
  }
  if (error) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
        <img
          src={vaultTransport.resolveThumbUrl(entryId, filename)}
          alt={filename}
          style={{ maxWidth: '75%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 8 }}
        />
        <PraxisText size="xs" color="secondary">
          Layer decode fallback ({error})
        </PraxisText>
        <PraxisButton
          label="Open in OS"
          variant="secondary"
          icon={<ExternalLink size={13} />}
          onClick={() => void vaultTransport.openInOs(entryId)}
        />
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.psdLayout)}>
      <canvas ref={canvasRef} {...stylex.props(styles.media)} />
      {layers.length > 0 && (
        <div {...stylex.props(styles.controlBar)}>
          <PraxisSurface variant="elevated" padding="sm">
            <PraxisToggleButton
              label={`Layers (${layers.length})`}
              icon={<Layers size={13} />}
              pressed={showLayers}
              onChange={setShowLayers}
            />
          </PraxisSurface>
        </div>
      )}
      {showLayers && layers.length > 0 && (
        <div {...stylex.props(styles.layersDrawer)}>
          <PraxisSurface variant="panel" padding="sm">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <PraxisText size="xs" weight="semibold">
                PSD Layers ({layers.length})
              </PraxisText>
              {layers.map((l, idx) => (
                <PraxisCheckboxListItem
                  key={`${l.name}-${idx}`}
                  label={l.name}
                  checked={!l.hidden}
                  onChange={() =>
                    setLayers((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, hidden: !item.hidden } : item)),
                    )
                  }
                />
              ))}
            </div>
          </PraxisSurface>
        </div>
      )}
    </div>
  );
};

const PdfViewer: React.FC<{ assetUrl: string; entryId: number; ext: string }> = ({
  assetUrl,
  entryId,
  ext,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [docVersion, setDocVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pdfDocRef = useRef<any>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    setLoading(true);
    setNumPages(1);
    setPageNum(1);
    if (pdfDocRef.current) {
      try {
        void pdfDocRef.current.destroy?.();
      } catch {
        // ignore cleanup error
      }
      pdfDocRef.current = null;
    }
    (async () => {
      try {
        const [pdfjs, resp] = await Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs'),
          fetch(assetUrl),
        ]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${ext.toUpperCase()}`);
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const doc = await pdfjs.getDocument({ data: bytes }).promise;
        if (!alive) {
          void (doc as { destroy?: () => Promise<void> }).destroy?.();
          return;
        }
        pdfDocRef.current = doc;
        setNumPages(Math.max(1, doc.numPages));
        setPageNum(1);
        setDocVersion((v) => v + 1);
      } catch (e) {
        if (alive) {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
      if (pdfDocRef.current) {
        try {
          void pdfDocRef.current.destroy?.();
        } catch {
          // ignore cleanup error
        }
        pdfDocRef.current = null;
      }
    };
  }, [assetUrl, ext]);

  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || docVersion === 0) return;
    let cancelled = false;
    let renderTask: { cancel?: () => void; promise: Promise<unknown> } | null = null;
    (async () => {
      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) return;
        const vp = page.getViewport({ scale: 1.4 });
        canvas.width = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        renderTask = page.render({ canvas, canvasContext: ctx, viewport: vp });
        await renderTask?.promise;
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (!cancelled && name !== 'RenderingCancelledException') {
          setError(e instanceof Error ? e.message : String(e));
        }
      }
    })();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // ignore cancel error
      }
    };
  }, [pageNum, docVersion]);

  if (error) {
    return (
      <div {...stylex.props(styles.stage)}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, maxWidth: 520, textAlign: 'center' }}>
          {ext === 'ai' ? (
            <img
              src={vaultTransport.resolveThumbUrl(entryId)}
              alt="Illustrator preview"
              style={{ maxWidth: '75%', maxHeight: '65vh', objectFit: 'contain', borderRadius: 8 }}
            />
          ) : null}
          <PraxisText size="xs" color="secondary">
            {ext.toUpperCase()} preview unavailable: {error}
          </PraxisText>
          <PraxisButton
            label="Open in OS"
            variant="secondary"
            icon={<ExternalLink size={13} />}
            onClick={() => void vaultTransport.openInOs(entryId)}
          />
        </div>
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.stage)}>
      {loading && (
        <PraxisText size="xs" color="secondary">
          Loading {ext.toUpperCase()}...
        </PraxisText>
      )}
      <canvas
        ref={canvasRef}
        {...stylex.props(styles.media)}
        style={{ display: loading ? 'none' : 'block' }}
      />
      <div {...stylex.props(styles.controlBar)}>
        <PraxisSurface variant="elevated" padding="sm">
          <div {...stylex.props(sharedStyles.rowCompact)}>
            <PraxisIconButton
              size="sm"
              icon={<ChevronLeft size={14} />}
              ariaLabel="Previous PDF page"
              isDisabled={pageNum <= 1}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            />
            <PraxisText type="code" size="xs" tabularNums>
              Page {pageNum} / {numPages}
            </PraxisText>
            <PraxisIconButton
              size="sm"
              icon={<ChevronRight size={14} />}
              ariaLabel="Next PDF page"
              isDisabled={pageNum >= numPages}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
            />
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const DocxViewer: React.FC<{ assetUrl: string }> = ({ assetUrl }) => {
  const [html, setHtml] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [mammothMod, purifyMod, resp] = await Promise.all([
          import('mammoth'),
          import('dompurify'),
          fetch(assetUrl),
        ]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const arrayBuffer = await resp.arrayBuffer();
        const res = await mammothMod.default.convertToHtml({ arrayBuffer });
        if (!alive) return;
        setHtml(purifyMod.default.sanitize(res.value));
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl]);

  if (error) return <PraxisText size="sm">DOCX Error: {error}</PraxisText>;

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.docCard)}>
        <PraxisSurface variant="panel" padding="lg">
          <div {...stylex.props(styles.htmlBody)} dangerouslySetInnerHTML={{ __html: html }} />
        </PraxisSurface>
      </div>
    </div>
  );
};

const MarkdownViewer: React.FC<{
  assetUrl: string | null;
  noteFallback: string;
  plainText?: boolean;
}> = ({ assetUrl, noteFallback, plainText = false }) => {
  const [raw, setRaw] = useState(noteFallback);
  const [html, setHtml] = useState('');
  const [showRaw, setShowRaw] = useState(plainText);

  useEffect(() => {
    let alive = true;
    (async () => {
      let text = noteFallback;
      if (assetUrl) {
        try {
          const resp = await fetch(assetUrl);
          if (resp.ok) text = await resp.text();
        } catch {
          // keep noteFallback
        }
      }
      if (!alive) return;
      setRaw(text);
      const [{ marked }, purifyMod] = await Promise.all([import('marked'), import('dompurify')]);
      const rendered = await marked.parse(text);
      if (alive) setHtml(purifyMod.default.sanitize(rendered));
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl, noteFallback]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.docCard)}>
        <PraxisSurface variant="panel" padding="lg">
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
            <PraxisToggleButton
              label={showRaw ? 'Rendered' : 'Raw Markdown'}
              pressed={showRaw}
              onChange={setShowRaw}
            />
          </div>
          {showRaw ? (
            <pre {...stylex.props(styles.codePre)}>{raw}</pre>
          ) : (
            <div {...stylex.props(styles.htmlBody)} dangerouslySetInnerHTML={{ __html: html }} />
          )}
        </PraxisSurface>
      </div>
    </div>
  );
};

const CodeViewer: React.FC<{ assetUrl: string; ext: string }> = ({ assetUrl, ext }) => {
  const [highlighted, setHighlighted] = useState('');
  const [raw, setRaw] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [prismMod, resp] = await Promise.all([import('prismjs'), fetch(assetUrl)]);
        if (!resp.ok) return;
        const text = await resp.text();
        if (!alive) return;
        setRaw(text);
        const Prism = prismMod.default;
        const language = PRISM_LANGUAGE_BY_EXT[ext] ?? ext ?? 'javascript';
        const loader = PRISM_LANGUAGE_LOADERS[language];
        if (loader) {
          try {
            await loader();
          } catch {
            // highlight with the base grammar when an optional language fails
          }
        }
        const lang = Prism.languages[language] ?? Prism.languages.javascript;
        setHighlighted(lang ? Prism.highlight(text, lang, language) : '');
      } catch {
        // fallback plain text
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl, ext]);

  const lineCount = Math.max(1, raw.split('\n').length);
  const lineNumbers = Array.from({ length: lineCount }, (_, index) => index + 1).join('\n');

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.docCard)}>
        <PraxisSurface variant="panel" padding="md">
          {highlighted ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', columnGap: 12 }}>
              <pre
                aria-hidden="true"
                style={{
                  margin: 0,
                  fontFamily: praxisVars.fontMono,
                  fontSize: '12px',
                  lineHeight: 1.55,
                  color: praxisVars.textMuted,
                  textAlign: 'right',
                  userSelect: 'none',
                }}
              >
                {lineNumbers}
              </pre>
              <pre
                {...stylex.props(styles.codePre)}
                dangerouslySetInnerHTML={{ __html: highlighted }}
              />
            </div>
          ) : (
            <pre {...stylex.props(styles.codePre)}>{raw}</pre>
          )}
        </PraxisSurface>
      </div>
    </div>
  );
};

interface ZipTreeNode {
  name: string;
  path: string;
  dir: boolean;
  size: number;
  children: ZipTreeNode[];
}

function buildZipTree(items: Array<{ name: string; dir: boolean; size: number }>): ZipTreeNode[] {
  const root: ZipTreeNode = { name: '', path: '', dir: true, size: 0, children: [] };
  for (const item of items) {
    const clean = item.name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const parts = clean.split('/');
    let cur = root;
    let acc = '';
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      acc = acc ? `${acc}/${part}` : part;
      const isDir = !isLast || item.dir;
      let next = cur.children.find((c) => c.name === part && c.dir === isDir);
      if (!next) {
        next = { name: part, path: acc, dir: isDir, size: isLast ? item.size : 0, children: [] };
        cur.children.push(next);
      }
      cur = next;
    }
  }
  const sortNode = (node: ZipTreeNode) => {
    node.children.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    for (const c of node.children) sortNode(c);
  };
  sortNode(root);
  return root.children;
}

const ZipViewer: React.FC<{ assetUrl: string }> = ({ assetUrl }) => {
  const [entries, setEntries] = useState<Array<{ name: string; dir: boolean; size: number }>>([]);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    (async () => {
      try {
        const [jsZipMod, resp] = await Promise.all([import('jszip'), fetch(assetUrl)]);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const zip = await jsZipMod.default.loadAsync(await resp.arrayBuffer());
        if (!alive) return;
        const list = Object.values(zip.files).map((f) => ({
          name: f.name,
          dir: f.dir,
          size: Number((f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0),
        }));
        setEntries(list);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl]);

  const filtered = query.trim()
    ? entries.filter((e) => e.name.toLowerCase().includes(query.trim().toLowerCase()))
    : entries;
  const tree = buildZipTree(filtered.slice(0, 600));
  const totalBytes = entries.reduce((sum, e) => sum + (e.dir ? 0 : e.size), 0);

  if (error) {
    return (
      <div {...stylex.props(styles.stage)}>
        <PraxisText size="sm">ZIP Error: {error}</PraxisText>
      </div>
    );
  }

  const renderNodes = (nodes: ZipTreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      const isCollapsed = Boolean(collapsed[node.path]);
      return (
        <React.Fragment key={node.path}>
          <div
            {...stylex.props(styles.zipRow)}
            style={{
              paddingLeft: depth * 18 + 6,
              cursor: node.dir ? 'pointer' : 'default',
            }}
            onClick={() => {
              if (node.dir) {
                setCollapsed((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
              }
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              {node.dir ? (
                <>
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <Folder size={13} />
                </>
              ) : (
                <>
                  <span style={{ width: 13 }} />
                  <FileIcon size={12} />
                </>
              )}
              <PraxisText type="code" size="xs" maxLines={1}>
                {node.name}
              </PraxisText>
            </div>
            <PraxisText type="code" size="xs" color="secondary">
              {node.dir ? `${node.children.length}` : node.size > 0 ? formatBytes(node.size) : '-'}
            </PraxisText>
          </div>
          {node.dir && !isCollapsed && node.children.length > 0 && renderNodes(node.children, depth + 1)}
        </React.Fragment>
      );
    });

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.docCard)}>
        <PraxisSurface variant="panel" padding="md">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            <PraxisText size="sm" weight="semibold">
              Archive Contents ({entries.filter((e) => !e.dir).length} files · {formatBytes(totalBytes)})
            </PraxisText>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter archive..."
              style={{
                padding: '4px 8px',
                borderRadius: 6,
                border: `1px solid ${praxisVars.borderSubtle}`,
                backgroundColor: praxisVars.surfaceInset,
                color: praxisVars.textPrimary,
                fontSize: 12,
                fontFamily: praxisVars.fontUi,
              }}
            />
          </div>
          <div style={{ maxHeight: '62vh', overflowY: 'auto' }}>
            {renderNodes(tree, 0)}
            {filtered.length > 600 && (
              <PraxisText size="xs" color="secondary">
                Showing first 600 of {filtered.length} matching entries.
              </PraxisText>
            )}
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const FontViewer: React.FC<{ assetUrl: string; entryId: number; title: string }> = ({
  assetUrl,
  entryId,
  title,
}) => {
  const family = `vvault-font-${entryId}`;
  const [loaded, setLoaded] = useState(false);
  const [glyphCount, setGlyphCount] = useState<number | null>(null);
  const [sampleSize, setSampleSize] = useState(36);
  const [tab, setTab] = useState<'preview' | 'glyphs' | 'info'>('preview');
  const [glyphs, setGlyphs] = useState<number[]>([]);
  const [meta, setMeta] = useState({
    family: '-',
    style: '-',
    designer: '-',
    license: '-',
    version: '-',
  });

  useEffect(() => {
    let alive = true;
    let addedFace: FontFace | null = null;
    (async () => {
      try {
        const [opentypeMod, resp] = await Promise.all([import('opentype.js'), fetch(assetUrl)]);
        if (!resp.ok) return;
        const buf = await resp.arrayBuffer();
        const parser =
          (opentypeMod as unknown as { default?: { parse: typeof opentypeMod.parse } }).default ??
          opentypeMod;
        const font = parser.parse(buf);
        const face = new FontFace(family, buf);
        await face.load();
        if (!alive) return;
        document.fonts.add(face);
        addedFace = face;
        setGlyphCount(font.numGlyphs ?? font.glyphs?.length ?? null);
        const names = (
          font as unknown as {
            names?: Record<string, Record<string, string> | undefined>;
          }
        ).names;
        const name = (key: string) => names?.[key]?.en ?? names?.[key]?.['en-US'] ?? '-';
        setMeta({
          family: name('fontFamily'),
          style: name('fontSubfamily'),
          designer: name('designer'),
          license: name('license'),
          version: name('version'),
        });
        const glyphMap = (
          font as unknown as {
            tables?: { cmap?: { glyphIndexMap?: Record<string, number> } };
          }
        ).tables?.cmap?.glyphIndexMap;
        setGlyphs(
          Object.keys(glyphMap ?? {})
            .map(Number)
            .filter((codePoint) => Number.isFinite(codePoint) && codePoint > 32 && codePoint < 0x3000)
            .slice(0, 160),
        );
        setLoaded(true);
      } catch {
        // ignore parse errors
      }
    })();
    return () => {
      alive = false;
      if (addedFace) {
        document.fonts.delete(addedFace);
      }
    };
  }, [assetUrl, family]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div {...stylex.props(styles.docCard)}>
        <PraxisSurface variant="panel" padding="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div {...stylex.props(sharedStyles.rowBetween)}>
              <PraxisText size="sm" weight="semibold">
                {title} {glyphCount !== null ? `(${glyphCount} glyphs)` : ''}
              </PraxisText>
              <PraxisSegmented<'preview' | 'glyphs' | 'info'>
                ariaLabel="Font viewer tab"
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'preview', label: 'Preview' },
                  { value: 'glyphs', label: 'Glyphs' },
                  { value: 'info', label: 'Info' },
                ]}
              />
            </div>
            {tab === 'preview' && (
              <>
                <div style={{ width: 160 }}>
                  <PraxisSlider
                    label="Specimen"
                    min={18}
                    max={72}
                    step={2}
                    unit="px"
                    value={sampleSize}
                    onChange={setSampleSize}
                  />
                </div>
                <div
                  style={{
                    fontFamily: loaded ? family : 'inherit',
                    fontSize: sampleSize,
                    lineHeight: 1.35,
                  }}
                >
                  The quick brown fox jumps over the lazy dog. 0123456789
                </div>
              </>
            )}
            {tab === 'glyphs' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(54px, 1fr))',
                  gap: 6,
                }}
              >
                {glyphs.map((codePoint) => (
                  <div
                    key={codePoint}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 2,
                      padding: '6px 4px',
                      borderRadius: 6,
                      backgroundColor: 'rgba(255,255,255,0.03)',
                      border: `1px solid ${praxisVars.borderSubtle}`,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: loaded ? family : 'inherit',
                        fontSize: 24,
                        lineHeight: 1.2,
                      }}
                    >
                      {String.fromCodePoint(codePoint)}
                    </span>
                    <span
                      style={{
                        fontFamily: praxisVars.fontMono,
                        fontSize: 9,
                        color: praxisVars.textMuted,
                      }}
                    >
                      U+{codePoint.toString(16).toUpperCase().padStart(4, '0')}
                    </span>
                  </div>
                ))}
                {glyphs.length === 0 && (
                  <PraxisText size="sm" color="secondary">
                    Glyph table unavailable.
                  </PraxisText>
                )}
              </div>
            )}
            {tab === 'info' && (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '110px minmax(0, 1fr)',
                  rowGap: 8,
                  columnGap: 12,
                  fontSize: 12,
                }}
              >
                {[
                  ['Family', meta.family],
                  ['Style', meta.style],
                  ['Designer', meta.designer],
                  ['License', meta.license],
                  ['Version', meta.version],
                  ['Glyphs', glyphCount !== null ? String(glyphCount) : '-'],
                ].map(([label, value]) => (
                  <React.Fragment key={label}>
                    <span style={{ color: praxisVars.textMuted }}>{label}</span>
                    <span style={{ color: praxisVars.textPrimary, wordBreak: 'break-word' }}>
                      {value}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const Model3DViewer: React.FC<{ assetUrl: string; title: string }> = ({ assetUrl, title }) => {
  const [ready, setReady] = useState(false);
  const [modelErr, setModelErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    import('@google/model-viewer')
      .then(() => {
        if (alive) setReady(true);
      })
      .catch((err) => {
        if (alive) setModelErr(String(err));
      });
    return () => {
      alive = false;
    };
  }, []);

  if (modelErr) {
    return (
      <PraxisSurface variant="panel" padding="lg">
        <PraxisText size="sm">3D viewer could not initialize: {modelErr}</PraxisText>
      </PraxisSurface>
    );
  }
  if (!ready) return <PraxisText size="sm">Loading 3D viewport...</PraxisText>;

  return (
    <div {...stylex.props(styles.stage)}>
      <model-viewer
        src={assetUrl}
        alt={title}
        camera-controls
        auto-rotate
        shadow-intensity="0.8"
        style={{ width: '100%', height: '100%' }}
      />
    </div>
  );
};

const Mesh3DViewer: React.FC<{ assetUrl: string; ext: string; title: string }> = ({
  assetUrl,
  ext,
  title,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let alive = true;
    let animationFrame = 0;
    let resizeObserver: ResizeObserver | null = null;
    let cleaned = false;
    const cleanupFns: Array<() => void> = [];
    const disposeAll = () => {
      if (cleaned) return;
      cleaned = true;
      window.cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      for (const cleanup of cleanupFns) {
        try {
          cleanup();
        } catch {
          // dispose best-effort; a failed dispose should not break the viewer
        }
      }
    };

    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const [THREE, controlsModule] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
        ]);
        if (!alive) return;
        const response = await fetch(assetUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        let object: import('three').Object3D;
        if (ext === 'obj') {
          const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
          object = new OBJLoader().parse(await response.text());
        } else {
          const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
          object = new FBXLoader().parse(await response.arrayBuffer(), '');
        }
        if (!alive) return;

        object.traverse((node) => {
          const mesh = node as import('three').Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const material of materials) {
            if (!material) continue;
            material.side = THREE.DoubleSide;
            material.needsUpdate = true;
          }
        });

        const scene = new THREE.Scene();
        scene.add(object);
        const bounds = new THREE.Box3().setFromObject(object);
        const size = bounds.getSize(new THREE.Vector3());
        const center = bounds.getCenter(new THREE.Vector3());
        const maxDim = Math.max(size.x, size.y, size.z);
        if (!Number.isFinite(maxDim) || maxDim <= 0) {
          throw new Error('No renderable mesh geometry was found');
        }
        object.position.sub(center);

        const grid = new THREE.GridHelper(maxDim * 2, 20, 0x334155, 0x1e293b);
        grid.position.y = -size.y / 2;
        scene.add(grid);
        cleanupFns.push(() => {
          const geometries = new Set<import('three').BufferGeometry>();
          const materials = new Set<import('three').Material>();
          scene.traverse((node) => {
            const mesh = node as import('three').Mesh;
            if (!mesh.isMesh) return;
            if (mesh.geometry) geometries.add(mesh.geometry);
            const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            for (const material of meshMaterials) {
              if (material) materials.add(material);
            }
          });
          for (const geometry of geometries) geometry.dispose();
          for (const material of materials) {
            const ownTextures = material as unknown as Record<string, unknown>;
            for (const value of Object.values(ownTextures)) {
              if (
                value &&
                typeof value === 'object' &&
                'isTexture' in value &&
                typeof (value as { dispose?: unknown }).dispose === 'function'
              ) {
                (value as unknown as { dispose: () => void }).dispose();
              }
            }
            material.dispose();
          }
        });

        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.domElement.style.width = '100%';
        renderer.domElement.style.height = '100%';
        renderer.domElement.style.display = 'block';
        container.appendChild(renderer.domElement);

        const camera = new THREE.PerspectiveCamera(
          50,
          1,
          Math.max(0.001, maxDim / 1000),
          Math.max(1000, maxDim * 100),
        );
        camera.position.set(maxDim * 1.4, maxDim * 0.9, maxDim * 1.6);
        const controls = new controlsModule.OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.autoRotate = true;
        controls.autoRotateSpeed = 1.1;
        controls.minDistance = maxDim * 0.25;
        controls.maxDistance = maxDim * 8;

        const ambient = new THREE.HemisphereLight(0xffffff, 0x1e293b, 2.2);
        const keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
        keyLight.position.set(maxDim, maxDim * 1.6, maxDim);
        const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.3);
        rimLight.position.set(-maxDim, maxDim * 0.5, -maxDim);
        scene.add(ambient, keyLight, rimLight);

        const resize = () => {
          const width = container.clientWidth;
          const height = container.clientHeight;
          if (width <= 0 || height <= 0) return;
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          camera.updateProjectionMatrix();
        };
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(container);
        resize();

        cleanupFns.push(() => {
          controls.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        });

        const animate = () => {
          if (!alive) return;
          controls.update();
          renderer.render(scene, camera);
          animationFrame = window.requestAnimationFrame(animate);
        };
        animationFrame = window.requestAnimationFrame(animate);
        setLoading(false);
      } catch (loadError) {
        disposeAll();
        if (alive) {
          setError(loadError instanceof Error ? loadError.message : String(loadError));
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
      disposeAll();
    };
  }, [assetUrl, ext]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div style={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}>
        <div ref={containerRef} style={{ width: '100%', height: '100%', minHeight: 0 }} />
        {loading && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            <PraxisText size="sm" color="secondary">
              Loading {ext.toUpperCase()} mesh…
            </PraxisText>
          </div>
        )}
        {error && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <PraxisSurface variant="panel" padding="lg">
              <PraxisText size="sm">3D mesh could not load: {error}</PraxisText>
            </PraxisSurface>
          </div>
        )}
        {!loading && !error && (
          <div
            style={{
              position: 'absolute',
              left: 12,
              bottom: 12,
              padding: '6px 10px',
              borderRadius: 8,
              backgroundColor: 'var(--vvault-lightbox-panel, #1d212a)',
              border: `1px solid ${praxisVars.borderSubtle}`,
              fontFamily: praxisVars.fontUi,
              fontSize: 10,
              color: praxisVars.textSecondary,
              pointerEvents: 'none',
            }}
          >
            {title} · drag to orbit · wheel to zoom
          </div>
        )}
      </div>
    </div>
  );
};

const VideoAssetViewer: React.FC<{
  entryId: number;
  assetUrl: string;
  ext: string;
  filename: string;
}> = ({ entryId, assetUrl, ext, filename }) => {
  const [failed, setFailed] = useState(false);
  const managedVideoRef = useManagedMediaRef('lightbox', entryId);
  const unsupportedTheora = ext === 'ogv';

  useEffect(() => {
    setFailed(false);
  }, [assetUrl]);

  if (unsupportedTheora || failed) {
    return (
      <div {...stylex.props(styles.stage)}>
        <PraxisSurface variant="panel" padding="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
            <PraxisBadge label={`.${ext.toUpperCase()}`} variant="warning" />
            <PraxisText size="md" weight="semibold">
              {filename}
            </PraxisText>
            <PraxisText size="sm" color="secondary">
              {ext === 'ogv'
                ? 'OGV (Theora) is not decoded by this WebView. The offline fallback hands the original file to your system player.'
                : 'This video codec could not be decoded inside the built-in player.'}
            </PraxisText>
            <PraxisButton
              label="Open in System Player"
              variant="primary"
              onClick={() => void vaultTransport.openInOs(entryId)}
            />
          </div>
        </PraxisSurface>
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.stage)}>
      <video
        key={assetUrl}
        ref={managedVideoRef}
        src={assetUrl}
        controls
        autoPlay
        playsInline
        preload="auto"
        onError={() => setFailed(true)}
        {...stylex.props(styles.media)}
      />
    </div>
  );
};

const AudioWaveformViewer: React.FC<{ assetUrl: string; title: string }> = ({ assetUrl, title }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const resp = await fetch(assetUrl);
        const buf = await resp.arrayBuffer();
        const actx = new AudioContext();
        const decoded = await actx.decodeAudioData(buf);
        const ch = decoded.getChannelData(0);
        const bars = 96;
        const step = Math.max(1, Math.floor(ch.length / bars));
        const next: number[] = [];
        for (let b = 0; b < bars; b += 1) {
          let max = 0;
          const start = b * step;
          for (let i = 0; i < step && start + i < ch.length; i += 1) {
            const v = Math.abs(ch[start + i]);
            if (v > max) max = v;
          }
          next.push(max);
        }
        await actx.close();
        if (alive) setPeaks(next);
      } catch {
        // leave audio element functional even without waveform decode
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || peaks.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const barW = w / peaks.length;
    peaks.forEach((amp, i) => {
      const bh = Math.max(4, amp * (h - 8));
      ctx.fillStyle = '#479ef5';
      ctx.fillRect(i * barW + 1, (h - bh) / 2, Math.max(2, barW - 2), bh);
    });
  }, [peaks]);

  return (
    <div {...stylex.props(styles.stage)}>
      <div style={{ width: 'min(680px, 90%)' }}>
        <PraxisSurface variant="panel" padding="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <PraxisText size="md" weight="semibold">
              {title}
            </PraxisText>
            <canvas
              ref={canvasRef}
              width={620}
              height={110}
              style={{ width: '100%', height: 110, cursor: 'pointer' }}
              onClick={(e) => {
                const el = audioRef.current;
                if (!el || !Number.isFinite(el.duration)) return;
                const rect = e.currentTarget.getBoundingClientRect();
                el.currentTime = ((e.clientX - rect.left) / rect.width) * el.duration;
              }}
            />
            <audio ref={audioRef} src={assetUrl} controls style={{ width: '100%' }} />
          </div>
        </PraxisSurface>
      </div>
    </div>
  );
};

const AnimatedFrameViewer: React.FC<{ assetUrl: string; ext: string; title: string }> = ({
  assetUrl,
  ext,
  title,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [frames, setFrames] = useState<ImageData[]>([]);
  const [frameDelays, setFrameDelays] = useState<number[]>([]);
  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [fallbackImg, setFallbackImg] = useState(false);

  useEffect(() => {
    let alive = true;
    setFrames([]);
    setFrameDelays([]);
    setFrameIdx(0);
    setFallbackImg(false);
    (async () => {
      try {
        const resp = await fetch(assetUrl);
        const buf = await resp.arrayBuffer();
        if (ext === 'gif') {
          const { parseGIF, decompressFrames } = await import('gifuct-js');
          const gif = parseGIF(buf);
          const decoded = decompressFrames(gif, true);
          const out: ImageData[] = decoded.map(
            (f) => new ImageData(new Uint8ClampedArray(f.patch), f.dims.width, f.dims.height),
          );
          const delays = decoded.map((f) => Math.max(16, f.delay || 90));
          if (alive && out.length > 0) {
            setFrames(out);
            setFrameDelays(delays);
          } else if (alive) {
            setFallbackImg(true);
          }
        } else if (ext === 'webp' && typeof ImageDecoder !== 'undefined') {
          const decoder = new ImageDecoder({ data: buf, type: 'image/webp' });
          await decoder.tracks.ready;
          const track = decoder.tracks.selectedTrack;
          const total = track?.frameCount ?? 1;
          const out: ImageData[] = [];
          const delays: number[] = [];
          for (let index = 0; index < total; index++) {
            const decoded = await decoder.decode({ frameIndex: index, completeFramesOnly: true });
            const frame = decoded.image;
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, frame.displayWidth);
            canvas.height = Math.max(1, frame.displayHeight);
            const context = canvas.getContext('2d');
            if (!context) {
              frame.close();
              break;
            }
            context.drawImage(frame, 0, 0, canvas.width, canvas.height);
            out.push(context.getImageData(0, 0, canvas.width, canvas.height));
            delays.push(frame.duration ? Math.max(16, Math.round(frame.duration / 1000)) : 100);
            frame.close();
          }
          decoder.close();
          if (alive && out.length > 0) {
            setFrames(out);
            setFrameDelays(delays);
          } else if (alive) {
            setFallbackImg(true);
          }
        } else if (ext === 'webp') {
          if (alive) setFallbackImg(true);
        } else {
          const UPNG = await import('upng-js');
          const img = UPNG.decode(buf);
          const rgbaList = UPNG.toRGBA8(img);
          const out = rgbaList.map(
            (ab) => new ImageData(new Uint8ClampedArray(ab), img.width, img.height),
          );
          const delays = img.frames.map((frame) => Math.max(16, frame.delay || 90));
          if (alive && out.length > 0) {
            setFrames(out);
            setFrameDelays(delays);
          } else if (alive) {
            setFallbackImg(true);
          }
        }
      } catch {
        if (alive) setFallbackImg(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [assetUrl, ext]);

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const delay = frameDelays[frameIdx] ?? 90;
    const timer = window.setTimeout(() => {
      setFrameIdx((idx) => (idx + 1) % frames.length);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [playing, frames.length, frameDelays, frameIdx]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const f = frames[frameIdx];
    if (!canvas || !f) return;
    canvas.width = f.width;
    canvas.height = f.height;
    const ctx = canvas.getContext('2d');
    ctx?.putImageData(f, 0, 0);
  }, [frames, frameIdx]);

  if (fallbackImg) {
    return (
      <div {...stylex.props(styles.stage)}>
        <img src={assetUrl} alt={title} {...stylex.props(styles.media)} />
      </div>
    );
  }

  return (
    <div {...stylex.props(styles.stage)}>
      <canvas ref={canvasRef} {...stylex.props(styles.media)} />
      {frames.length > 1 && (
        <div {...stylex.props(styles.controlBar)}>
          <PraxisSurface variant="elevated" padding="sm">
            <div {...stylex.props(sharedStyles.rowCompact)}>
              <PraxisButton
                label={playing ? 'Pause' : 'Play'}
                variant="secondary"
                icon={playing ? <Pause size={13} /> : <Play size={13} />}
                onClick={() => setPlaying((p) => !p)}
              />
              <PraxisText type="code" size="xs" tabularNums>
                Frame {frameIdx + 1} / {frames.length}
              </PraxisText>
              <div style={{ width: 220 }}>
                <PraxisSlider
                  label="Timeline"
                  min={0}
                  max={Math.max(0, frames.length - 1)}
                  step={1}
                  value={frameIdx}
                  onChange={(value) => {
                    setPlaying(false);
                    setFrameIdx(Math.round(value));
                  }}
                />
              </div>
            </div>
          </PraxisSurface>
        </div>
      )}
    </div>
  );
};
