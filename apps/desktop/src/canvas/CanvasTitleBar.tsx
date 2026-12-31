import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Eye,
  Layers,
  Minus,
  MousePointerClick,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { canvasNative, type OpenOsWindowInfo } from './canvasNative';
import type { CanvasBoardSummary } from './canvasTypes';

export interface CanvasTitleBarProps {
  mode: 'morphed' | 'mini';
  boards: CanvasBoardSummary[];
  activeBoardId: string | null;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  opacity: number;
  onOpacityChange: (value: number) => void;
  pinMode: 'off' | 'top' | 'window';
  pinTargetTitle: string | null;
  onSetPinOff: () => void;
  onSetAlwaysOnTop: () => void;
  onSetPinWindow: (win: OpenOsWindowInfo) => void;
  overlayOnly: boolean;
  overlaySelectedOnly: boolean;
  onToggleOverlayOnly: () => void;
  onToggleOverlaySelectedOnly: () => void;
  clickThrough: boolean;
  onToggleClickThrough: () => void;
  onExitMorphed?: () => void;
  onPopOutMini?: () => void;
  onMinimize: () => void;
  onClose: () => void;
}

export const CanvasTitleBar: React.FC<CanvasTitleBarProps> = ({
  mode,
  boards,
  activeBoardId,
  onSelectBoard,
  onCreateBoard,
  drawerOpen,
  onToggleDrawer,
  opacity,
  onOpacityChange,
  pinMode,
  pinTargetTitle,
  onSetPinOff,
  onSetAlwaysOnTop,
  onSetPinWindow,
  overlayOnly,
  overlaySelectedOnly,
  onToggleOverlayOnly,
  onToggleOverlaySelectedOnly,
  clickThrough,
  onToggleClickThrough,
  onExitMorphed,
  onPopOutMini,
  onMinimize,
  onClose,
}) => {
  const [hovered, setHovered] = useState(false);
  const [keepVisible, setKeepVisible] = useState(false);
  const [pinMenuOpen, setPinMenuOpen] = useState(false);
  const [osWindows, setOsWindows] = useState<OpenOsWindowInfo[]>([]);
  const [winFilter, setWinFilter] = useState('');

  const visible = hovered || keepVisible || pinMenuOpen || !activeBoardId;

  const refreshWindows = () => {
    void canvasNative.listWindows().then(setOsWindows).catch(() => setOsWindows([]));
  };

  useEffect(() => {
    if (pinMenuOpen) refreshWindows();
  }, [pinMenuOpen]);

  const filteredWindows = osWindows.filter((w) =>
    w.title.toLowerCase().includes(winFilter.trim().toLowerCase()),
  );

  const btnStyle = (active?: boolean): React.CSSProperties => ({
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 24,
    padding: '0 7px',
    borderRadius: 5,
    border: active ? '1px solid rgba(71,158,245,0.65)' : '1px solid transparent',
    backgroundColor: active ? 'rgba(71,158,245,0.22)' : 'transparent',
    color: active ? '#7cc4fa' : '#e2e8f0',
    fontSize: 11,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  });

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
      }}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: 44,
        zIndex: 80,
        pointerEvents: visible ? 'all' : 'none',
      }}
    >
      {/* Top 12px hover trigger strip so hidden bar reveals reliably */}
      <div
        onMouseEnter={() => setHovered(true)}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 14,
          pointerEvents: 'all',
        }}
      />

      <div
        data-tauri-drag-region
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 36,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '0 8px',
          boxSizing: 'border-box',
          backgroundColor: 'rgba(15, 18, 24, 0.90)',
          backdropFilter: 'blur(16px)',
          borderBottom: '1px solid rgba(255,255,255,0.12)',
          opacity: visible ? 1 : 0,
          transform: visible ? 'translateY(0)' : 'translateY(-100%)',
          transition: 'opacity 140ms ease, transform 140ms ease',
          pointerEvents: visible ? 'all' : 'none',
        }}
      >
        {/* Left group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
          {mode === 'morphed' && onExitMorphed && (
            <button
              type="button"
              style={btnStyle(false)}
              title="Back to full Visionary Vault"
              onClick={onExitMorphed}
            >
              <ArrowLeft size={13} />
              <span>Full App</span>
            </button>
          )}
          <button
            type="button"
            style={btnStyle(drawerOpen)}
            title="Toggle left Assets & Layers drawer (Tab)"
            onClick={onToggleDrawer}
          >
            <PanelLeft size={13} />
          </button>
          <select
            value={activeBoardId ?? ''}
            onChange={(e) => e.target.value && onSelectBoard(e.target.value)}
            style={{
              height: 24,
              maxWidth: 160,
              borderRadius: 5,
              border: '1px solid rgba(255,255,255,0.14)',
              backgroundColor: 'rgba(28,32,40,0.9)',
              color: '#f1f5f9',
              fontSize: 11,
              padding: '0 6px',
            }}
          >
            {boards.length === 0 && <option value="">No boards yet</option>}
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.item_count})
              </option>
            ))}
          </select>
          <button
            type="button"
            style={btnStyle(false)}
            title="Create new Canvas board"
            onClick={onCreateBoard}
          >
            <Plus size={13} />
          </button>
        </div>

        {/* Center/Right window controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <label
            title="Window opacity (Ctrl+Alt+= / -)"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: '#cbd5e1' }}
          >
            <Eye size={12} />
            <input
              type="range"
              min={15}
              max={100}
              value={Math.round(opacity * 100)}
              onChange={(e) => onOpacityChange(Number(e.target.value) / 100)}
              style={{ width: 64, accentColor: '#479ef5', cursor: 'pointer' }}
            />
            <span style={{ width: 28, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              {Math.round(opacity * 100)}%
            </span>
          </label>

          <div style={{ position: 'relative' }}>
            <button
              type="button"
              style={btnStyle(pinMode !== 'off')}
              title={
                pinMode === 'window' && pinTargetTitle
                  ? `Pinned on top of: ${pinTargetTitle}`
                  : pinMode === 'top'
                    ? 'Always on Top enabled'
                    : 'Pin window (Always on Top or Top of Window)'
              }
              onClick={() => setPinMenuOpen((v) => !v)}
            >
              {pinMode === 'off' ? <PinOff size={13} /> : <Pin size={13} />}
              {pinMode === 'window' ? 'On Top of App' : pinMode === 'top' ? 'On Top' : 'Pin'}
            </button>
            {pinMenuOpen && (
              <div
                style={{
                  position: 'absolute',
                  top: 30,
                  right: 0,
                  width: 260,
                  maxHeight: 300,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 5,
                  padding: 8,
                  borderRadius: 8,
                  backgroundColor: 'rgba(18, 22, 29, 0.98)',
                  border: '1px solid rgba(255,255,255,0.16)',
                  boxShadow: '0 14px 36px rgba(0,0,0,0.55)',
                  zIndex: 120,
                }}
              >
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    style={{ ...btnStyle(pinMode === 'off'), flex: 1 }}
                    onClick={() => {
                      onSetPinOff();
                      setPinMenuOpen(false);
                    }}
                  >
                    Off
                  </button>
                  <button
                    type="button"
                    style={{ ...btnStyle(pinMode === 'top'), flex: 1 }}
                    onClick={() => {
                      onSetAlwaysOnTop();
                      setPinMenuOpen(false);
                    }}
                  >
                    Always on Top
                  </button>
                </div>
                <div style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.1)' }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input
                    value={winFilter}
                    onChange={(e) => setWinFilter(e.target.value)}
                    placeholder="Always on top of window..."
                    style={{
                      flex: 1,
                      height: 24,
                      borderRadius: 5,
                      border: '1px solid rgba(255,255,255,0.14)',
                      backgroundColor: 'rgba(255,255,255,0.06)',
                      color: '#f1f5f9',
                      fontSize: 11,
                      padding: '0 6px',
                    }}
                  />
                  <button type="button" style={btnStyle(false)} onClick={refreshWindows} title="Refresh windows">
                    <RefreshCw size={12} />
                  </button>
                </div>
                <div style={{ overflowY: 'auto', maxHeight: 190, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {filteredWindows.length === 0 ? (
                    <span style={{ fontSize: 11, color: '#94a3b8', padding: '6px 4px' }}>
                      No matching windows found.
                    </span>
                  ) : (
                    filteredWindows.map((win) => (
                      <button
                        key={win.hwnd}
                        type="button"
                        onClick={() => {
                          onSetPinWindow(win);
                          setPinMenuOpen(false);
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '5px 7px',
                          borderRadius: 5,
                          border: 'none',
                          backgroundColor: 'transparent',
                          color: '#e2e8f0',
                          fontSize: 11,
                          cursor: 'pointer',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                        title={win.title}
                      >
                        {win.title}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            style={btnStyle(overlayOnly)}
            title="Overlay-Only floating references (Ctrl+Shift+O)"
            onClick={onToggleOverlayOnly}
          >
            <Layers size={13} />
            <span>Overlay</span>
          </button>
          {overlayOnly && (
            <button
              type="button"
              style={btnStyle(overlaySelectedOnly)}
              title="Float only selected items vs all items"
              onClick={onToggleOverlaySelectedOnly}
            >
              {overlaySelectedOnly ? 'Selected' : 'All'}
            </button>
          )}

          <button
            type="button"
            style={btnStyle(clickThrough)}
            title="Click-through mouse transparency. Recover via Taskbar click, Tray icon, Ctrl+Alt+Shift+T, or Main App banner."
            onClick={onToggleClickThrough}
          >
            <MousePointerClick size={13} />
          </button>

          <button
            type="button"
            style={btnStyle(keepVisible)}
            title={keepVisible ? 'Auto-hide titlebar' : 'Keep titlebar visible'}
            onClick={() => setKeepVisible((v) => !v)}
          >
            <Pin size={12} />
          </button>

          {mode === 'morphed' && onPopOutMini && (
            <button
              type="button"
              style={btnStyle(false)}
              title="Pop out separate mini Canvas window"
              onClick={onPopOutMini}
            >
              <ExternalLink size={13} />
            </button>
          )}

          <button type="button" style={btnStyle(false)} title="Minimize" onClick={onMinimize}>
            <Minus size={13} />
          </button>
          <button
            type="button"
            style={{ ...btnStyle(false), color: '#fca5a5' }}
            title="Close"
            onClick={onClose}
          >
            <X size={13} />
          </button>
        </div>
      </div>
    </div>
  );
};
