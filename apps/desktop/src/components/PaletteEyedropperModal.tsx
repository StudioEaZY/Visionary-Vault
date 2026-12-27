import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Pipette, Plus, SlidersHorizontal, X } from 'lucide-react';
import { ColorPicker, PraxisButton, PraxisSegmented, PraxisText, PraxisTextInput } from '@praxis/core';
import { praxisVars } from '@praxis/themes/tokens.stylex';
import { StudioDialog } from './StudioDialog';

export interface PaletteEyedropperModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  imageUrl: string;
  title: string;
  initialPalette: string[];
  limit: number;
  onSave: (nextPalette: string[]) => void | Promise<void>;
}

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    fontFamily: praxisVars.fontUi,
  },
  swatchBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    padding: '8px 10px',
    borderRadius: '10px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  swatchWrap: {
    position: 'relative',
    display: 'inline-flex',
  },
  swatchBtn: {
    width: '34px',
    height: '22px',
    borderRadius: '999px',
    borderWidth: 0,
    cursor: 'pointer',
    boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.2)',
    padding: 0,
  },
  swatchSelected: {
    boxShadow: `inset 0 0 0 2px ${praxisVars.surfaceInset}, 0 0 0 2px ${praxisVars.accentPrimary}`,
  },
  swatchRemove: {
    position: 'absolute',
    top: '-5px',
    right: '-5px',
    width: '15px',
    height: '15px',
    borderRadius: '999px',
    borderWidth: 0,
    backgroundColor: '#ef4444',
    color: '#ffffff',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
  },
  addBtn: {
    width: '30px',
    height: '22px',
    borderRadius: '999px',
    borderWidth: '1px',
    borderStyle: 'dashed',
    borderColor: praxisVars.borderStrong,
    backgroundColor: 'transparent',
    color: praxisVars.textSecondary,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: 0,
  },
  canvasStage: {
    position: 'relative',
    width: '100%',
    height: '330px',
    borderRadius: '10px',
    backgroundColor: '#0b0d12',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'crosshair',
    userSelect: 'none',
  },
  canvasEl: {
    maxWidth: '100%',
    maxHeight: '100%',
    display: 'block',
    transformOrigin: 'center center',
  },
  loupe: {
    position: 'absolute',
    pointerEvents: 'none',
    width: '108px',
    height: '108px',
    borderRadius: '999px',
    borderWidth: '2px',
    borderStyle: 'solid',
    borderColor: '#ffffff',
    boxShadow: '0 8px 24px rgba(0,0,0,0.65)',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 20,
  },
  loupeLabel: {
    position: 'absolute',
    bottom: '6px',
    left: '50%',
    transform: 'translateX(-50%)',
    padding: '2px 6px',
    borderRadius: '999px',
    backgroundColor: 'rgba(10, 12, 18, 0.85)',
    color: '#ffffff',
    fontSize: '10px',
    fontFamily: praxisVars.fontMono,
    whiteSpace: 'nowrap',
  },
  crosshair: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: '10px',
    height: '10px',
    transform: 'translate(-50%, -50%)',
    borderWidth: '1.5px',
    borderStyle: 'solid',
    borderColor: '#ffffff',
    boxShadow: '0 0 0 1px rgba(0,0,0,0.8)',
    pointerEvents: 'none',
  },
  pickerWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    alignItems: 'center',
    padding: '12px',
    borderRadius: '10px',
    backgroundColor: praxisVars.surfaceInset,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderSubtle,
  },
  hexRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    width: '100%',
    maxWidth: '260px',
  },
  hexChip: {
    width: '28px',
    height: '28px',
    borderRadius: '7px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: praxisVars.borderStrong,
    flexShrink: 0,
  },
});

function rgbToHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`.toLowerCase();
}

export const PaletteEyedropperModal: React.FC<PaletteEyedropperModalProps> = ({
  isOpen,
  onOpenChange,
  imageUrl,
  title,
  initialPalette,
  limit,
  onSave,
}) => {
  const [tab, setTab] = useState<'eyedropper' | 'picker'>('eyedropper');
  const [palette, setPalette] = useState<string[]>(initialPalette);
  const [selectedIdx, setSelectedIdx] = useState<number>(initialPalette.length > 0 ? 0 : -1);
  const [hexDraft, setHexDraft] = useState(initialPalette[0] ?? '#ffffff');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const panDragRef = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    hex: string;
    imgX: number;
    imgY: number;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPalette([...initialPalette]);
    const idx = initialPalette.length > 0 ? 0 : -1;
    setSelectedIdx(idx);
    setHexDraft(idx >= 0 ? initialPalette[idx] : '#ffffff');
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHoverInfo(null);
    setSampleError(null);
    setTab('eyedropper');
  }, [isOpen, initialPalette]);

  useEffect(() => {
    if (selectedIdx >= 0 && palette[selectedIdx]) {
      setHexDraft(palette[selectedIdx]);
    }
  }, [selectedIdx, palette]);

  useEffect(() => {
    if (!isOpen || tab !== 'eyedropper') return;
    let alive = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!alive) return;
      imgRef.current = img;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
      canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      setSampleError(null);
    };
    img.onerror = () => {
      if (!alive) return;
      setSampleError('Image preview unavailable for pixel sampling. Use Color Picker tab.');
    };
    img.src = imageUrl;
    return () => {
      alive = false;
    };
  }, [isOpen, tab, imageUrl]);

  const applySampledColor = useCallback(
    (hex: string) => {
      const normalized = hex.toLowerCase();
      setPalette((prev) => {
        if (selectedIdx >= 0 && selectedIdx < prev.length) {
          return prev.map((c, idx) => (idx === selectedIdx ? normalized : c));
        }
        if (prev.length < limit) {
          const next = [...prev, normalized];
          setSelectedIdx(next.length - 1);
          return next;
        }
        return prev;
      });
      setHexDraft(normalized);
    },
    [limit, selectedIdx],
  );

  const sampleAtClientPoint = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return null;
    const rect = canvas.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const rx = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(0.9999, (clientY - rect.top) / rect.height));
    const imgX = Math.floor(rx * canvas.width);
    const imgY = Math.floor(ry * canvas.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    try {
      const px = ctx.getImageData(imgX, imgY, 1, 1).data;
      const hex = rgbToHex(px[0], px[1], px[2]);
      return {
        x: clientX - stageRect.left,
        y: clientY - stageRect.top,
        hex,
        imgX,
        imgY,
      };
    } catch {
      setSampleError('Canvas sampling blocked by browser security. Use Color Picker tab.');
      return null;
    }
  }, []);

  useEffect(() => {
    if (!hoverInfo || !canvasRef.current || !loupeCanvasRef.current) return;
    const src = canvasRef.current;
    const dst = loupeCanvasRef.current;
    const dctx = dst.getContext('2d');
    if (!dctx) return;
    const sampleRadius = Math.max(4, Math.round(14 / Math.min(3, zoom)));
    const sx = Math.max(0, Math.min(src.width - 1, hoverInfo.imgX - sampleRadius));
    const sy = Math.max(0, Math.min(src.height - 1, hoverInfo.imgY - sampleRadius));
    const sw = Math.min(src.width - sx, sampleRadius * 2 + 1);
    const sh = Math.min(src.height - sy, sampleRadius * 2 + 1);
    dctx.imageSmoothingEnabled = false;
    dctx.clearRect(0, 0, dst.width, dst.height);
    dctx.drawImage(src, sx, sy, sw, sh, 0, 0, dst.width, dst.height);
  }, [hoverInfo, zoom]);

  // Native non-passive wheel handler so zoom anchors cleanly under the mouse cursor (1x to 12x)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !isOpen || tab !== 'eyedropper') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const cx = e.clientX - rect.left - rect.width / 2;
      const cy = e.clientY - rect.top - rect.height / 2;
      setZoom((prevZoom) => {
        const factor = e.deltaY < 0 ? 1.2 : 0.84;
        const nextZoom = Math.max(1, Math.min(12, Number((prevZoom * factor).toFixed(2))));
        if (nextZoom === 1) {
          setPan({ x: 0, y: 0 });
        } else {
          const ratio = nextZoom / prevZoom;
          setPan((p) => ({
            x: cx - (cx - p.x) * ratio,
            y: cy - (cy - p.y) * ratio,
          }));
        }
        return nextZoom;
      });
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [isOpen, tab]);

  const activeHex =
    selectedIdx >= 0 && palette[selectedIdx] ? palette[selectedIdx] : hexDraft;

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Edit Palette"
      subtitle={title}
      width="min(620px, 94vw)"
      footer={
        <>
          <PraxisButton label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
          <PraxisButton
            label="Save Palette"
            variant="primary"
            onClick={() => void onSave(palette)}
          />
        </>
      }
    >
      <div {...stylex.props(styles.root)}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <PraxisSegmented<'eyedropper' | 'picker'>
            ariaLabel="Palette editor mode"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'eyedropper', label: 'Eyedropper', icon: <Pipette size={12} /> },
              { value: 'picker', label: 'Color Picker', icon: <SlidersHorizontal size={12} /> },
            ]}
          />
          {tab === 'eyedropper' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <PraxisText size="xs" color="muted">
                Scroll to zoom ({zoom.toFixed(1)}x) · Drag to pan · Click to sample
              </PraxisText>
              {(zoom > 1 || pan.x !== 0 || pan.y !== 0) && (
                <PraxisButton
                  label="Reset View"
                  variant="ghost"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                />
              )}
            </div>
          )}
        </div>

        <div {...stylex.props(styles.swatchBar)}>
          {palette.map((hex, index) => (
            <div key={`${hex}-${index}`} {...stylex.props(styles.swatchWrap)}>
              <button
                type="button"
                title={hex}
                onClick={() => setSelectedIdx(index)}
                style={{ backgroundColor: hex }}
                {...stylex.props(
                  styles.swatchBtn,
                  index === selectedIdx && styles.swatchSelected,
                )}
              />
              <button
                type="button"
                aria-label={`Remove ${hex}`}
                onClick={() => {
                  const next = palette.filter((_, i) => i !== index);
                  setPalette(next);
                  setSelectedIdx(next.length > 0 ? Math.min(index, next.length - 1) : -1);
                }}
                {...stylex.props(styles.swatchRemove)}
              >
                <X size={9} />
              </button>
            </div>
          ))}
          {palette.length < limit && (
            <button
              type="button"
              aria-label="Add swatch"
              onClick={() => {
                const next = [...palette, '#ffffff'];
                setPalette(next);
                setSelectedIdx(next.length - 1);
              }}
              {...stylex.props(styles.addBtn)}
            >
              <Plus size={12} />
            </button>
          )}
        </div>

        {tab === 'eyedropper' ? (
          <div
            ref={stageRef}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              panDragRef.current = {
                sx: e.clientX,
                sy: e.clientY,
                ox: pan.x,
                oy: pan.y,
                moved: false,
              };
            }}
            onMouseMove={(e) => {
              const dr = panDragRef.current;
              if (dr) {
                const dx = e.clientX - dr.sx;
                const dy = e.clientY - dr.sy;
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dr.moved = true;
                if (dr.moved && zoom > 1) {
                  setPan({ x: dr.ox + dx, y: dr.oy + dy });
                  return;
                }
              }
              const sample = sampleAtClientPoint(e.clientX, e.clientY);
              if (sample) setHoverInfo(sample);
            }}
            onMouseUp={(e) => {
              const dr = panDragRef.current;
              panDragRef.current = null;
              if (dr && dr.moved) return;
              const sample = sampleAtClientPoint(e.clientX, e.clientY);
              if (sample) applySampledColor(sample.hex);
            }}
            onMouseLeave={() => {
              panDragRef.current = null;
              setHoverInfo(null);
            }}
            {...stylex.props(styles.canvasStage)}
          >
            <canvas
              ref={canvasRef}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                cursor: zoom > 1 ? 'grab' : 'crosshair',
              }}
              {...stylex.props(styles.canvasEl)}
            />
            {sampleError && (
              <div style={{ position: 'absolute', inset: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                <PraxisText size="xs" color="secondary">
                  {sampleError}
                </PraxisText>
              </div>
            )}
            {hoverInfo && !sampleError && (
              <div
                style={{
                  left: Math.min(
                    Math.max(8, hoverInfo.x + 18),
                    Math.max(8, (stageRef.current?.clientWidth ?? 400) - 118),
                  ),
                  top: Math.min(
                    Math.max(8, hoverInfo.y - 54),
                    Math.max(8, (stageRef.current?.clientHeight ?? 300) - 118),
                  ),
                  backgroundColor: hoverInfo.hex,
                }}
                {...stylex.props(styles.loupe)}
              >
                <canvas
                  ref={loupeCanvasRef}
                  width={108}
                  height={108}
                  style={{ width: '100%', height: '100%', display: 'block' }}
                />
                <span {...stylex.props(styles.crosshair)} />
                <span {...stylex.props(styles.loupeLabel)}>{hoverInfo.hex.toUpperCase()}</span>
              </div>
            )}
          </div>
        ) : (
          <div {...stylex.props(styles.pickerWrap)}>
            <ColorPicker
              value={activeHex}
              onChange={(hex) => applySampledColor(hex)}
            />
            <div {...stylex.props(styles.hexRow)}>
              <div style={{ backgroundColor: activeHex }} {...stylex.props(styles.hexChip)} />
              <div style={{ flex: 1 }}>
                <PraxisTextInput
                  value={hexDraft}
                  onChange={(val) => {
                    setHexDraft(val);
                    const cleaned = val.trim().startsWith('#') ? val.trim() : `#${val.trim()}`;
                    if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
                      applySampledColor(cleaned);
                    }
                  }}
                  placeholder="#rrggbb"
                  ariaLabel="Swatch hex value"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </StudioDialog>
  );
};
