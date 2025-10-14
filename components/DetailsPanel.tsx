import React, { useState, useEffect, useRef, KeyboardEvent, useCallback } from 'react';
import type { GalleryItem, FolderCategory, Folder } from '../types';
import { generateImageDescription, isGeminiAvailable, generateTags, suggestFolder } from '../services/geminiService';
import ItemSelectorModal from './ItemSelectorModal';
import { RenameIcon } from './Icons';
import ImageColorPicker from './ImageColorPicker';
import ColorThief from 'colorthief';

// --- Animated Thumbnail Preview ---
const ThumbnailPreview: React.FC<{ selectedItems: GalleryItem[] }> = ({ selectedItems }) => {
    const key = selectedItems.map(item => item.id).join('-');
    const count = selectedItems.length;

    if (count === 0) return <div className="w-full aspect-square bg-white/5 rounded-lg"></div>;

    if (count === 1) {
        const item = selectedItems[0];
        return (
            <div key={item.id} className="relative w-full aspect-square rounded-lg overflow-hidden ring-1 ring-white/10 animate-pop-in">
                <img src={item.src} alt={item.title} className="w-full h-full object-cover" />
                <div className="absolute top-2 right-2 bg-black/50 text-white text-xs font-bold px-2 py-1 rounded">{item.fileType}</div>
            </div>
        );
    }
    
    // Take the last 3 items for the visual stack. The last item in selectedItems is the most recently selected.
    // .reverse() puts it at the front of this array, to be rendered as the top card.
    const stackedItems = selectedItems.slice(-3).reverse();

    const stackTransforms = [
      'rotate-2 translate-x-1',      // Top item
      '-rotate-2 -translate-x-1',    // Middle item
      'rotate-1 translate-y-1',      // Bottom item
    ];

    return (
        <div key={key} className="relative w-full aspect-square flex items-center justify-center">
            {count > 3 && (
                <div className="absolute w-[80%] h-[80%] bg-slate-700 rounded-lg shadow-lg opacity-80" style={{ transform: 'translateY(8px) scale(0.9)' }} />
            )}
            {stackedItems.map((item, index) => (
                <div
                    key={item.id}
                    className="absolute w-[85%] h-[85%]"
                    style={{
                        transform: `${stackTransforms[index] || ''} scale(0.95)`,
                        zIndex: stackedItems.length - index, // Correctly stack the cards
                    }}
                >
                    <img
                        src={item.src}
                        alt={item.title}
                        className="w-full h-full object-cover rounded-lg shadow-2xl ring-2 ring-slate-800 animate-pop-in"
                        style={{
                           animationDelay: `${(stackedItems.length - 1 - index) * 60}ms`, // Stagger from bottom to top
                           animationFillMode: 'backwards',
                        }}
                    />
                </div>
            ))}
            <div className="absolute bottom-2 right-2 bg-black/60 backdrop-blur-sm text-white text-xs font-bold px-2 py-1 rounded">
                {count} items
            </div>
        </div>
    );
};

// --- UTILITY FUNCTIONS ---
const formatBytes = (bytes: number, decimals = 2): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

const colorDistance = (rgb1: { r: number; g: number; b: number }, rgb2: { r: number; g: number; b: number }): number => {
  return Math.sqrt(
    Math.pow(rgb1.r - rgb2.r, 2) +
    Math.pow(rgb1.g - rgb2.g, 2) +
    Math.pow(rgb1.b - rgb2.b, 2)
  );
};

const hexToRgb = (hex: string) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : null;
};
const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(x => { const hex = x.toString(16); return hex.length === 1 ? '0' + hex : hex; }).join('');
const rgbToHsv = (r: number, g: number, b: number) => {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0, v = max;
    const d = max - min;
    s = max === 0 ? 0 : d / max;
    if (max !== min) {
        switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
        }
        h /= 6;
    }
    return { h: h * 360, s: s * 100, v: v * 100 };
};

async function extractColors(imageUrl: string, maxColorCount = 7): Promise<string[]> {
    const colorThief = new ColorThief();

    // Helper to process a raw RGB palette into a filtered list of hex codes
    const processPalette = (paletteRGB: number[][] | undefined, dominantColor: number[] | null): string[] => {
        if (!paletteRGB || paletteRGB.length === 0) {
            if (dominantColor) {
                const [r, g, b] = dominantColor;
                return [rgbToHex(r, g, b)];
            }
            return [];
        }

        const colorsWithDetails = paletteRGB.map(([r, g, b]) => ({
            rgb: { r, g, b },
            hex: rgbToHex(r, g, b),
            hsv: rgbToHsv(r, g, b),
        }));

        // 1. Filter out desaturated (grey-ish) and very dark colors
        const vibrantColors = colorsWithDetails.filter(c => c.hsv.s > 15 && c.hsv.v > 10);
        
        // 2. Filter out colors that are too similar
        const distinctColors: typeof vibrantColors = [];
        const similarityThreshold = 45; // Perceptual distance

        for (const color of vibrantColors) {
            const isSimilar = distinctColors.some(
                distinctColor => colorDistance(color.rgb, distinctColor.rgb) < similarityThreshold
            );
            if (!isSimilar) {
                distinctColors.push(color);
            }
        }
        
        let finalPalette = distinctColors.map(c => c.hex);

        // If filtering is too aggressive, ensure we still have some colors
        if (finalPalette.length === 0) {
            if (vibrantColors.length > 0) {
                finalPalette = vibrantColors.slice(0, 1).map(c => c.hex);
            } else if (dominantColor) {
                const [r, g, b] = dominantColor;
                finalPalette.push(rgbToHex(r, g, b));
            }
        }

        return finalPalette;
    };
    
    // Main promise logic
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.src = imageUrl;

        img.onload = () => {
            try {
                const dominantColor = colorThief.getColor(img);

                // First attempt: standard quality, medium palette size
                const initialPaletteRGB = colorThief.getPalette(img, 15, 10);
                let finalPalette = processPalette(initialPaletteRGB, dominantColor);

                // If we get only one color, try again with higher quality settings.
                // This is a heuristic to check if the image itself is not truly monochromatic.
                if (finalPalette.length <= 1 && initialPaletteRGB && initialPaletteRGB.length > 1) {
                    // Second attempt: high quality, larger palette size
                    const highQualityPaletteRGB = colorThief.getPalette(img, 25, 1);
                    const highQualityFinalPalette = processPalette(highQualityPaletteRGB, dominantColor);

                    // Use the higher quality result only if it's better
                    if (highQualityFinalPalette.length > finalPalette.length) {
                        finalPalette = highQualityFinalPalette;
                    }
                }
                
                // Final slice to respect maxColorCount
                resolve(finalPalette.slice(0, maxColorCount));

            } catch (e) {
                console.error("Error using ColorThief: ", e);
                reject(e instanceof Error ? e : new Error('An unknown error occurred during color extraction.'));
            }
        };

        img.onerror = () => {
            reject(new Error('Failed to load image for color extraction. This might be a CORS issue.'));
        };
    });
}


const hsvToRgb = (h: number, s: number, v: number) => {
    s /= 100; v /= 100;
    const i = Math.floor(h / 60);
    const f = h / 60 - i;
    const p = v * (1 - s);
    const q = v * (1 - f * s);
    const t = v * (1 - (1 - f) * s);
    let r = 0, g = 0, b = 0;
    switch (i % 6) {
        case 0: r = v; g = t; b = p; break;
        case 1: r = q; g = v; b = p; break;
        case 2: r = p; g = v; b = t; break;
        case 3: r = p; g = q; b = v; break;
        case 4: r = t; g = p; b = v; break;
        case 5: r = v; g = p; b = q; break;
    }
    return { r: Math.round(r * 255), g: Math.round(g * 255), b: Math.round(b * 255) };
};

// --- CUSTOM COLOR PICKER COMPONENT ---
interface CustomColorPickerProps { value: string; onChange: (color: string) => void; }
const CustomColorPicker: React.FC<CustomColorPickerProps> = ({ value, onChange }) => {
    const [hsv, setHsv] = useState({ h: 0, s: 100, v: 100 });
    const satValPickerRef = useRef<HTMLDivElement>(null);
    const hueSliderRef = useRef<HTMLDivElement>(null);
    useEffect(() => { const rgb = hexToRgb(value); if (rgb) setHsv(rgbToHsv(rgb.r, rgb.g, rgb.b)); }, [value]);
    const handleColorChange = (newHsv: { h: number; s: number; v: number }) => { const { r, g, b } = hsvToRgb(newHsv.h, newHsv.s, newHsv.v); onChange(rgbToHex(r, g, b)); };
    const handlePickerMove = (e: React.MouseEvent | MouseEvent) => { if (!satValPickerRef.current) return; const rect = satValPickerRef.current.getBoundingClientRect(); const s = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)); const v = Math.min(100, Math.max(0, (1 - (e.clientY - rect.top) / rect.height) * 100)); handleColorChange({ ...hsv, s, v }); };
    const handleHueMove = (e: React.MouseEvent | MouseEvent) => { if (!hueSliderRef.current) return; const rect = hueSliderRef.current.getBoundingClientRect(); const h = Math.min(359.9, Math.max(0, ((e.clientY - rect.top) / rect.height) * 360)); handleColorChange({ ...hsv, h }); };
    const attachMoveListener = (moveHandler: (e: MouseEvent) => void) => { const upHandler = () => { window.removeEventListener('mousemove', moveHandler); window.removeEventListener('mouseup', upHandler); }; window.addEventListener('mousemove', moveHandler); window.addEventListener('mouseup', upHandler); };
    return (<div className="flex gap-3 h-full"><div ref={satValPickerRef} className="w-full h-full rounded-lg cursor-crosshair relative" style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }} onMouseDown={(e) => { handlePickerMove(e); attachMoveListener(handlePickerMove); }}><div className="absolute inset-0 bg-gradient-to-r from-white to-transparent" /><div className="absolute inset-0 bg-gradient-to-t from-black to-transparent" /><div className="absolute w-4 h-4 rounded-full border-2 border-white shadow-lg" style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%`, transform: 'translate(-50%, -50%)', backgroundColor: value, }}/></div><div ref={hueSliderRef} className="w-6 h-full rounded-full cursor-pointer relative" style={{ background: 'linear-gradient(to bottom, hsl(0,100%,50%), hsl(60,100%,50%), hsl(120,100%,50%), hsl(180,100%,50%), hsl(240,100%,50%), hsl(300,100%,50%), hsl(360,100%,50%))' }} onMouseDown={(e) => { handleHueMove(e); attachMoveListener(handleHueMove); }}><div className="absolute w-full h-1 border-y-2 border-white/80" style={{ top: `${(hsv.h / 360) * 100}%`, transform: 'translateY(-50%)' }}/></div></div>);
};

interface DetailsPanelProps {
  item: GalleryItem | null;
  selectedItems: GalleryItem[];
  onUpdateItem: (itemId: number, updates: Partial<GalleryItem>) => void;
  folderCategories: FolderCategory[];
  allFolders: Folder[];
  allTags: string[];
  onCreateFolder: (folderName: string) => string;
  forceRenameItemId: number | null;
  onClearForceRename: () => void;
}


const DetailsPanel: React.FC<DetailsPanelProps> = ({ item, selectedItems, onUpdateItem, allFolders, allTags, onCreateFolder, folderCategories, forceRenameItemId, onClearForceRename }) => {
  const [editableNote, setEditableNote] = useState('');
  const [editableTitle, setEditableTitle] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  
  const [isLoading, setIsLoading] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<Record<string, string | null>>({});
  
  const [selectorModal, setSelectorModal] = useState<{ type: 'tags' | 'folders'; suggestions?: string[] } | null>(null);
  
  const [isEditingLinks, setIsEditingLinks] = useState(false);
  const [editableLinks, setEditableLinks] = useState<string[]>([]);
  
  const [palette, setPalette] = useState<string[]>([]);
  const [isPaletteLoading, setIsPaletteLoading] = useState(false);
  const [isEditingPalette, setIsEditingPalette] = useState(false);
  const [editablePalette, setEditablePalette] = useState<string[]>([]);
  const [copiedColor, setCopiedColor] = useState<string | null>(null);

  const [activePicker, setActivePicker] = useState<{ index: number; ref: HTMLElement | null } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const paletteSwatchRefs = useRef<(HTMLButtonElement | null)[]>([]);
  
  const [colorPickerMode, setColorPickerMode] = useState<'dropper' | 'picker'>('dropper');
  
  const [pickerState, setPickerState] = useState({
      pos: { top: 0, left: 0 },
      size: { width: 320, height: 420 },
      isDragging: false,
      isResizing: false,
      dragStart: { x: 0, y: 0 },
      resizeStart: { x: 0, y: 0, width: 0, height: 0 }
  });

  const geminiEnabled = isGeminiAvailable();

  useEffect(() => {
    setEditableNote(item?.note || '');
    setEditableTitle(item?.title || '');
    setEditableLinks(item?.links || []);
    setIsEditingTitle(false);
    setIsEditingLinks(false);
    setIsEditingPalette(false);
    setActivePicker(null);
    setError({});
  }, [item]);

  useEffect(() => {
    if (!item || selectedItems.length > 1) { setPalette([]); return; }
    const generatePalette = async () => {
        setIsPaletteLoading(true);
        try {
            const colors = await extractColors(item.src);
            setPalette(colors); setEditablePalette(colors);
            onUpdateItem(item.id, { palette: colors });
        } catch (err) {
            console.error("Failed to generate palette:", err);
            setError(prev => ({...prev, palette: err instanceof Error ? err.message : 'Unknown error' }));
        } finally { setIsPaletteLoading(false); }
    };

    if (item.palette && item.palette.length > 0) {
        setPalette(item.palette);
        setEditablePalette(item.palette);
    } else {
        generatePalette();
    }
  }, [item?.id, item?.src, selectedItems.length]);

  useEffect(() => {
    if (forceRenameItemId && forceRenameItemId === item?.id) {
      setIsEditingTitle(true);
      onClearForceRename();
    }
  }, [forceRenameItemId, item, onClearForceRename]);

  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
        titleInputRef.current.focus();
        titleInputRef.current.select();
    }
  }, [isEditingTitle]);

  useEffect(() => {
      if (activePicker) {
          const panelAside = pickerRef.current?.closest('aside');
          const panelRect = panelAside?.getBoundingClientRect();
          const initialWidth = 320;
          const initialHeight = 420;

          let top = (window.innerHeight - initialHeight) / 2;
          let left = (window.innerWidth - initialWidth) / 2;

          if (panelRect) {
              left = panelRect.left - initialWidth - 20;
              top = panelRect.top + (panelRect.height - initialHeight) / 2;
          }

          if (left < 10) left = 10;
          if (top < 10) top = 10;
          if (top + initialHeight > window.innerHeight - 10) top = window.innerHeight - initialHeight - 10;
          if (left + initialWidth > window.innerWidth - 10) left = window.innerWidth - initialWidth - 10;

          setPickerState(prev => ({
              ...prev,
              pos: { top, left },
              size: { width: initialWidth, height: initialHeight }
          }));
      }
  }, [activePicker]);

  const handleGlobalMouseMove = useCallback((e: MouseEvent) => {
      setPickerState(prev => {
          if (prev.isDragging) {
              return {
                  ...prev,
                  pos: {
                      left: e.clientX - prev.dragStart.x,
                      top: e.clientY - prev.dragStart.y,
                  }
              };
          }
          if (prev.isResizing) {
              const newWidth = prev.resizeStart.width + (e.clientX - prev.resizeStart.x);
              const newHeight = prev.resizeStart.height + (e.clientY - prev.resizeStart.y);
              return {
                  ...prev,
                  size: {
                      width: Math.max(280, newWidth),
                      height: Math.max(300, newHeight),
                  }
              };
          }
          return prev;
      });
  }, []);

  const handleGlobalMouseUp = useCallback(() => {
      setPickerState(prev => ({ ...prev, isDragging: false, isResizing: false }));
  }, []);

  useEffect(() => {
      if (pickerState.isDragging || pickerState.isResizing) {
          window.addEventListener('mousemove', handleGlobalMouseMove);
          window.addEventListener('mouseup', handleGlobalMouseUp);
      }
      return () => {
          window.removeEventListener('mousemove', handleGlobalMouseMove);
          window.removeEventListener('mouseup', handleGlobalMouseUp);
      };
  }, [pickerState.isDragging, pickerState.isResizing, handleGlobalMouseMove, handleGlobalMouseUp]);


  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
        const target = event.target as Node;
        if (pickerRef.current && !pickerRef.current.contains(target) && activePicker?.ref && !activePicker.ref.contains(target)) {
            setActivePicker(null);
        }
    };
    if (activePicker) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [activePicker]);
  
  const handleNoteBlur = () => { if (item && editableNote !== item.note) onUpdateItem(item.id, { note: editableNote }); };
  const handleTitleBlur = () => { if (item && editableTitle.trim() && editableTitle !== item.title) { onUpdateItem(item.id, { title: editableTitle }); } else if (item) { setEditableTitle(item.title); } setIsEditingTitle(false); };
  const handleTitleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter') handleTitleBlur(); if (e.key === 'Escape') { setEditableTitle(item?.title || ''); setIsEditingTitle(false); } };
  const handleGeminiAction = async (action: 'note' | 'tags' | 'folder') => {
    if (!item) return;
    setIsLoading(prev => ({ ...prev, [action]: true }));
    setError(prev => ({ ...prev, [action]: null }));
    try {
        if (action === 'note') {
            const newNote = await generateImageDescription(item.src);
            onUpdateItem(item.id, { note: newNote });
        } else if (action === 'tags') {
            const tags = await generateTags(item.src);
            setSelectorModal({ type: 'tags', suggestions: tags });
        } else if (action === 'folder') {
            const folderId = await suggestFolder(item.src, folderCategories);
            if (folderId) setSelectorModal({ type: 'folders', suggestions: [folderId] });
            else throw new Error("Could not determine a folder.");
        }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(prev => ({ ...prev, [action]: message }));
    } finally { setIsLoading(prev => ({ ...prev, [action]: false })); }
  };
  const handleRemoveTag = (tagToRemove: string) => { if (item) onUpdateItem(item.id, { tags: item.tags.filter(t => t !== tagToRemove) }); };
  const handleRemoveFolder = (folderIdToRemove: string) => { if (item) onUpdateItem(item.id, { folderIds: item.folderIds.filter(id => id !== folderIdToRemove) }); };
  const handleApplyTags = (newTags: string[]) => { if (!item) return; onUpdateItem(item.id, { tags: [...new Set(newTags)] }); };
  const handleApplyFolders = (selectedFolders: { id: string, name: string }[]) => { if (!item) return; const newFolderIds = selectedFolders.map(f => { if (!allFolders.some(existing => existing.id === f.id)) { return onCreateFolder(f.name); } return f.id; }); onUpdateItem(item.id, { folderIds: [...new Set(newFolderIds)] }); };
  const handleSaveLinks = () => { if (!item) return; const cleanedLinks = editableLinks.map(l => l.trim()).filter(l => l); onUpdateItem(item.id, { links: cleanedLinks }); setIsEditingLinks(false); };
  const handleLinkChange = (index: number, value: string) => { const newLinks = [...editableLinks]; newLinks[index] = value; setEditableLinks(newLinks); };
  const handleRemoveLink = (index: number) => { setEditableLinks(editableLinks.filter((_, i) => i !== index)); };
  const handleAddLink = () => setEditableLinks([...editableLinks, '']);
  const handleCopyColor = (color: string) => { navigator.clipboard.writeText(color); setCopiedColor(color); setTimeout(() => setCopiedColor(null), 1500); };
  const handlePaletteEdit = (index: number, newColor: string) => { const newPalette = [...editablePalette]; newPalette[index] = newColor; setEditablePalette(newPalette); };
  const handleAddPaletteColor = () => { if (editablePalette.length < 7) setEditablePalette([...editablePalette, '#ffffff']); };
  const handleRemovePaletteColor = (index: number) => { setEditablePalette(editablePalette.filter((_, i) => i !== index)); };
  
  const handleSavePalette = () => {
      if (item) {
          onUpdateItem(item.id, { palette: editablePalette });
          setPalette(editablePalette);
      }
      setIsEditingPalette(false);
      setActivePicker(null);
  };
  
  const handleCancelPaletteEdit = () => { setEditablePalette(palette); setIsEditingPalette(false); setActivePicker(null); setColorPickerMode('dropper'); };

  const handlePickerDragStart = (e: React.MouseEvent) => {
      setPickerState(prev => ({
          ...prev,
          isDragging: true,
          dragStart: {
              x: e.clientX - prev.pos.left,
              y: e.clientY - prev.pos.top,
          }
      }));
  };

  const handlePickerResizeStart = (e: React.MouseEvent) => {
      e.stopPropagation();
      setPickerState(prev => ({
          ...prev,
          isResizing: true,
          resizeStart: {
              x: e.clientX,
              y: e.clientY,
              width: prev.size.width,
              height: typeof prev.size.height === 'number' ? prev.size.height : pickerRef.current?.getBoundingClientRect().height || 400
          }
      }));
  };


  if (selectedItems.length === 0) return (<aside className="w-80 bg-[#1F2024] border-l border-white/5 p-4 flex-shrink-0 flex flex-col"><ThumbnailPreview selectedItems={[]} /><div className="flex-1 flex items-center justify-center"><p className="text-slate-500">Select an item to see details</p></div></aside>);
  
  const itemFolders = item ? item.folderIds.map(id => allFolders.find(f => f.id === id)).filter((f): f is Folder => f !== undefined) : [];

  const renderPalette = () => {
      if (isEditingPalette) {
          return (
              <div className="bg-white/5 rounded-lg p-3 relative">
                  <div className="flex flex-wrap gap-3 items-center justify-center min-h-[24px]">
                      {editablePalette.map((color, index) => (
                          <div key={index} className="relative group">
                              <button
                                  ref={el => { paletteSwatchRefs.current[index] = el; }}
                                  onClick={() => setActivePicker(prev => prev?.index === index ? null : { index, ref: paletteSwatchRefs.current[index] })}
                                  className="w-6 h-6 rounded-full ring-2 ring-white/20 hover:scale-110 transition-transform" style={{ backgroundColor: color }}
                              />
                              <button onClick={() => handleRemovePaletteColor(index)} className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-xs items-center justify-center opacity-0 group-hover:opacity-100 hidden group-hover:flex">&times;</button>
                          </div>
                      ))}
                      {editablePalette.length < 7 && <button onClick={handleAddPaletteColor} className="w-6 h-6 rounded-full border-2 border-dashed border-slate-600 text-slate-500 hover:bg-white/5 hover:border-slate-400">+</button>}
                  </div>
                  <div className="flex items-center gap-2 pt-4 mt-3 border-t border-white/10">
                      <button onClick={handleCancelPaletteEdit} className="w-full text-center text-sm py-1.5 mt-1 rounded-md bg-white/10 hover:bg-white/20">Cancel</button>
                      <button onClick={handleSavePalette} className="w-full bg-[var(--accent-color)] text-[var(--accent-text-color)] font-bold py-1.5 rounded-md mt-1 hover:opacity-90">Save</button>
                  </div>
              </div>
          );
      }
      return (
          <div className="bg-white/5 rounded-lg p-3 min-h-[48px] flex justify-center items-center">
              {isPaletteLoading ? <p className="text-xs text-slate-400">Generating palette...</p>
                  : <div className="flex flex-wrap gap-3 items-center justify-center">
                      {palette.map(color => (
                          <button key={color} title={`Copy ${color}`} onClick={() => handleCopyColor(color)} className="w-6 h-6 rounded-full ring-2 ring-white/10 hover:ring-white transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-[#1F2024] focus:ring-[var(--accent-color)] flex items-center justify-center" style={{ backgroundColor: color }}>
                              {copiedColor === color && <span className="text-[var(--accent-text-color)] text-xs font-bold">✓</span>}
                          </button>
                      ))}
                  </div>
              }
          </div>
      );
  };

  const renderContent = () => {
    if (!item) return null; // Should not happen if selectedItems > 0
    if (selectedItems.length > 1) {
        return (
            <div className="p-4 text-center">
                <h2 className="font-bold text-base text-white">{selectedItems.length} items selected</h2>
                <p className="text-sm text-slate-400 mt-2">Showing details for "{item.title}"</p>
                <p className="text-xs text-slate-500 mt-4">Edit tags, folders, and links for all selected items at once.</p>
            </div>
        );
    }
    // Render single item view
    return (
      <>
        <div className="space-y-1">
             <div className="flex items-center gap-2">
                {isEditingTitle ? (
                    <input ref={titleInputRef} value={editableTitle} onChange={(e) => setEditableTitle(e.target.value)} onBlur={handleTitleBlur} onKeyDown={handleTitleKeyDown} className="w-full text-base font-bold text-white bg-transparent rounded-md border border-white/20 p-1 -m-1 focus:ring-1 focus:ring-[var(--accent-color)] focus:outline-none" />
                ) : (
                    <>
                        <h2 onClick={() => setIsEditingTitle(true)} className="font-bold text-base text-white break-words flex-1 cursor-pointer" title="Click to rename">{item.title}</h2>
                        <button onClick={() => setIsEditingTitle(true)} className="transition-opacity" title="Rename">
                            <RenameIcon className="w-4 h-4 text-slate-400 hover:text-white" />
                        </button>
                    </>
                )}
            </div>
        </div>
      </>
    );
  };

  return (
    <aside className="w-80 bg-[#1F2024] border-l border-white/5 flex-shrink-0 flex flex-col relative">
       {selectorModal?.type === 'tags' && item && (<ItemSelectorModal isOpen={true} onClose={() => setSelectorModal(null)} title="Manage Tags" itemType="Tag" allowCreation allItems={allTags.map(t => ({ id: t, name: t }))} selectedItems={item.tags.map(t => ({ id: t, name: t }))} suggestions={selectorModal.suggestions?.map(t => ({ id: t, name: t }))} onApply={tags => handleApplyTags(tags.map(t => t.name))} />)}
       {selectorModal?.type === 'folders' && item && (<ItemSelectorModal isOpen={true} onClose={() => setSelectorModal(null)} title="Manage Folders" itemType="Folder" allowCreation allItems={allFolders.filter(f => !['all', 'uncategorized', 'untagged', 'all-tags', 'trash'].includes(f.id)).map(f => ({ id: f.id, name: f.name }))} selectedItems={item.folderIds.map(id => ({ id: id, name: allFolders.find(f => f.id === id)?.name || id }))} suggestions={selectorModal.suggestions?.map(id => ({ id: id, name: allFolders.find(f => f.id === id)?.name || id })).filter(f => f.name !== f.id)} onApply={handleApplyFolders} />)}

      <div className="p-4">
        <div className="mb-3">
            <ThumbnailPreview selectedItems={selectedItems} />
        </div>
        
        {selectedItems.length === 1 && (
            <div className="mb-3">
                 <div className="flex items-center justify-end mb-2 h-4">
                    {!isEditingPalette && <button onClick={() => { setIsEditingPalette(true); setColorPickerMode('dropper'); }} className="text-xs text-slate-400 hover:text-white">Edit</button>}
                </div>
                {renderPalette()}
            </div>
        )}
        {renderContent()}
      </div>

      {item && (
      <div className="flex-1 p-4 pt-0 overflow-y-auto space-y-5">
        {selectedItems.length === 1 && (
          <div>
            <label className="text-xs font-bold text-slate-500">NOTE</label>
            <textarea value={editableNote} onChange={(e) => setEditableNote(e.target.value)} onBlur={handleNoteBlur} className="mt-2 w-full text-slate-300 bg-transparent text-sm leading-relaxed rounded-md p-0 focus:ring-0 focus:outline-none border-0" placeholder="Add a note..." rows={6} />
            <button onClick={() => handleGeminiAction('note')} disabled={isLoading.note || !geminiEnabled} className="mt-2 text-xs text-[var(--accent-color)]/80 hover:text-[var(--accent-color)] disabled:text-slate-500 disabled:cursor-not-allowed flex items-center gap-1 font-semibold">
               <span className="text-sm">✨</span> {isLoading.note ? 'Generating...' : 'Generate with Gemini'}
            </button>
          </div>
        )}

         <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-bold text-slate-500">LINKS</label>
            {!isEditingLinks && <button onClick={() => setIsEditingLinks(true)} className="text-xs text-slate-400 hover:text-white">Edit</button>}
          </div>
          {isEditingLinks ? (
            <div className="space-y-2">
                {editableLinks.map((link, index) => (
                    <div key={index} className="flex items-center gap-2">
                       <input type="url" value={link} onChange={(e) => handleLinkChange(index, e.target.value)} placeholder="https://example.com" className="flex-1 text-slate-300 bg-[#121317] text-sm rounded-md border border-white/10 p-1.5 focus:ring-1 focus:ring-[var(--accent-color)] focus:outline-none" />
                       <button onClick={() => handleRemoveLink(index)} className="p-1 text-slate-400 hover:text-red-400">&times;</button>
                    </div>
                ))}
                <button onClick={handleAddLink} className="text-xs text-slate-300 hover:text-white">+ Add Link</button>
                <div className="flex items-center gap-2 pt-2">
                  <button onClick={() => setIsEditingLinks(false)} className="w-full text-center text-sm py-1.5 mt-1 rounded-md bg-white/10 hover:bg-white/20">Cancel</button>
                  <button onClick={handleSaveLinks} className="w-full bg-[var(--accent-color)] text-[var(--accent-text-color)] font-bold py-1.5 rounded-md mt-1 hover:opacity-90">Save</button>
                </div>
            </div>
          ) : (
            <ul className="space-y-1.5">
                {item.links.length > 0 ? item.links.map((link, index) => (
                    <li key={index}><a href={link} target="_blank" rel="noopener noreferrer" className="text-slate-300 hover:text-white text-sm truncate block bg-white/5 p-2 rounded-md" title={link}>{link}</a></li>
                )) : <button onClick={() => setIsEditingLinks(true)} className="text-slate-500 text-sm text-left w-full hover:text-white">No links. Click to add.</button>}
            </ul>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-500">TAGS</label>
             <button onClick={() => handleGeminiAction('tags')} disabled={isLoading.tags || !geminiEnabled} className="text-[var(--accent-color)]/80 hover:text-[var(--accent-color)] disabled:text-slate-500 disabled:cursor-not-allowed" title="Suggest tags with Gemini">
                {isLoading.tags ? '...' : '✨'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 items-center">
            {item.tags.map((tag) => (
                  <span key={tag} className="bg-white/10 text-slate-200 text-xs px-2.5 py-1 rounded-full flex items-center">
                    {tag}
                    <button onClick={(e) => { e.stopPropagation(); handleRemoveTag(tag);}} className="ml-1.5 text-slate-400 hover:text-white">&times;</button>
                  </span>
            ))}
             <button onClick={() => setSelectorModal({ type: 'tags' })} className="bg-transparent text-slate-400 text-lg w-6 h-6 rounded-full border border-dashed border-slate-600 hover:bg-white/5 hover:text-white flex items-center justify-center">+</button>
          </div>
        </div>

         <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-500">FOLDERS</label>
            <button onClick={() => handleGeminiAction('folder')} disabled={isLoading.folder || !geminiEnabled} className="text-[var(--accent-color)]/80 hover:text-[var(--accent-color)] disabled:text-slate-500 disabled:cursor-not-allowed" title="Suggest folder with Gemini">
                {isLoading.folder ? '...' : '✨'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2 items-center">
             {itemFolders.map((folder) => (
              <span key={folder.id} className="bg-white/10 text-slate-200 text-xs px-2.5 py-1 rounded-full flex items-center">
                {folder.name}
                <button onClick={() => handleRemoveFolder(folder.id)} className="ml-1.5 text-slate-400 hover:text-white">&times;</button>
              </span>
            ))}
            <button onClick={() => setSelectorModal({ type: 'folders' })} className="bg-transparent text-slate-400 text-lg w-6 h-6 rounded-full border border-dashed border-slate-600 hover:bg-white/5 hover:text-white flex items-center justify-center">+</button>
          </div>
        </div>
        
        <div>
            <label className="text-xs font-bold text-slate-500">PROPERTIES</label>
            <div className="mt-2 bg-white/5 p-3 rounded-lg text-sm space-y-2">
                {selectedItems.length > 1 ? (() => {
                    const totalSize = selectedItems.reduce((sum, i) => sum + i.size, 0);
                    const fileTypes = [...new Set(selectedItems.map(i => i.fileType))];
                    return (
                        <>
                            <div className="flex justify-between items-center">
                                <span className="text-slate-400">Items selected</span>
                                <span className="text-slate-200 font-medium">{selectedItems.length}</span>
                            </div>
                            <div className="flex justify-between items-center">
                                <span className="text-slate-400">Total size</span>
                                <span className="text-slate-200 font-medium">{formatBytes(totalSize)}</span>
                            </div>
                            <div className="flex justify-between items-center">
                                <span className="text-slate-400">File types</span>
                                <span className="text-slate-200 font-medium truncate max-w-[50%]" title={fileTypes.join(', ')}>
                                    {fileTypes.join(', ')}
                                </span>
                            </div>
                        </>
                    );
                })() : item ? (
                    <>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-400">Dimensions</span>
                            <span className="text-slate-200 font-medium">{item.width} &times; {item.height} px</span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-400">Size</span>
                            <span className="text-slate-200 font-medium">{formatBytes(item.size)}</span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-400">Type</span>
                            <span className="text-slate-200 font-medium">{item.fileType}</span>
                        </div>
                    </>
                ) : null}
            </div>
        </div>

      </div>
      )}
       {activePicker && item && (
          <div
              ref={pickerRef}
              className="fixed z-20"
              style={{
                  top: `${pickerState.pos.top}px`,
                  left: `${pickerState.pos.left}px`,
                  width: `${pickerState.size.width}px`,
                  height: `${pickerState.size.height}px`,
              }}
          >
              <div className="p-4 bg-[#2A2D34] border border-white/10 rounded-[20px] shadow-2xl w-full h-full flex flex-col backdrop-blur-xl">
                    <div
                        onMouseDown={handlePickerDragStart}
                        className="absolute top-0 left-0 right-0 h-8 cursor-move"
                    />
                    <div className="flex items-center bg-black/20 p-1 rounded-md mt-4">
                        <button
                            onClick={() => setColorPickerMode('dropper')}
                            className={`flex-1 text-center text-xs py-1 rounded transition-colors ${colorPickerMode === 'dropper' ? 'bg-white/10 text-white font-semibold' : 'text-slate-400 hover:bg-white/5'}`}
                        >
                            Dropper
                        </button>
                        <button
                            onClick={() => setColorPickerMode('picker')}
                            className={`flex-1 text-center text-xs py-1 rounded transition-colors ${colorPickerMode === 'picker' ? 'bg-white/10 text-white font-semibold' : 'text-slate-400 hover:bg-white/5'}`}
                        >
                            Picker
                        </button>
                    </div>
                     <div className="flex-grow min-h-0 py-2">
                        {colorPickerMode === 'dropper' ? (
                            <ImageColorPicker
                                imageUrl={item.src}
                                onColorSelect={(color) => handlePaletteEdit(activePicker.index, color)}
                            />
                        ) : (
                            <CustomColorPicker
                                value={editablePalette[activePicker.index]}
                                onChange={(newColor) => handlePaletteEdit(activePicker.index, newColor)}
                            />
                        )}
                    </div>
                     <div
                        onMouseDown={handlePickerResizeStart}
                        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize z-10"
                    />
              </div>
          </div>
      )}
    </aside>
  );
};

export default DetailsPanel;