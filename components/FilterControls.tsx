import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { ActiveFilters, ShapeFilter, ContentFilter, SizeUnit } from '../App';
import type { AvailableFilters } from './Gallery';
import { ClearIcon } from './Icons';

// --- Shared Types ---
interface FilterControlProps {
    activeFilters: ActiveFilters;
    onUpdateFilters: React.Dispatch<React.SetStateAction<ActiveFilters>>;
    available?: AvailableFilters;
}

// --- Shared Styles ---
const baseContainerStyle = "p-4 bg-[#1F2024] backdrop-blur-xl border border-white/10 rounded-lg shadow-xl space-y-4";
const filterInputStyle = "w-full bg-[#121317] border border-white/10 rounded-md py-1.5 px-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--accent-color)] placeholder:text-slate-500";
const sectionHeaderStyle = "text-xs font-bold text-slate-400 block mb-2";
const clearButtonStyle = "text-xs text-slate-400 hover:text-white flex items-center gap-1";

// --- Helper Functions ---
const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    const k = 1024;
    const sizes = ['KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    if (i === 0) return `${Math.round(bytes / k)} KB`;
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

const bytesToBestUnit = (bytes: number): { value: number; unit: SizeUnit } => {
    const k = 1024;
    if (bytes < k * k) { // Up to 1MB, show as KB
        return { value: Math.round(bytes / k), unit: 'KB' };
    }
    if (bytes < k * k * k) { // Up to 1GB, show as MB
        return { value: parseFloat((bytes / (k * k)).toFixed(1)), unit: 'MB' };
    }
    // Show as GB
    return { value: parseFloat((bytes / (k * k * k)).toFixed(1)), unit: 'GB' };
};


// --- COLOR UTILITIES FOR CUSTOM PICKER ---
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
interface CustomColorPickerProps {
    value: string;
    onChange: (color: string) => void;
}

const CustomColorPicker: React.FC<CustomColorPickerProps> = ({ value, onChange }) => {
    const [hsv, setHsv] = useState({ h: 0, s: 100, v: 100 });
    const pickerRef = useRef<HTMLDivElement>(null);
    const hueSliderRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const rgb = hexToRgb(value);
        if (rgb) {
            setHsv(rgbToHsv(rgb.r, rgb.g, rgb.b));
        }
    }, [value]);

    const handleColorChange = (newHsv: { h: number; s: number; v: number }) => {
        const { r, g, b } = hsvToRgb(newHsv.h, newHsv.s, newHsv.v);
        onChange(rgbToHex(r, g, b));
    };

    const handlePickerMove = (e: React.MouseEvent | MouseEvent) => {
        if (!pickerRef.current) return;
        const rect = pickerRef.current.getBoundingClientRect();
        const s = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
        const v = Math.min(100, Math.max(0, (1 - (e.clientY - rect.top) / rect.height) * 100));
        handleColorChange({ ...hsv, s, v });
    };

    const handleHueMove = (e: React.MouseEvent | MouseEvent) => {
        if (!hueSliderRef.current) return;
        const rect = hueSliderRef.current.getBoundingClientRect();
        const h = Math.min(359.9, Math.max(0, ((e.clientY - rect.top) / rect.height) * 360));
        handleColorChange({ ...hsv, h });
    };
    
    const attachMoveListener = (moveHandler: (e: MouseEvent) => void) => {
        const upHandler = () => {
            window.removeEventListener('mousemove', moveHandler);
            window.removeEventListener('mouseup', upHandler);
        };
        window.addEventListener('mousemove', moveHandler);
        window.addEventListener('mouseup', upHandler);
    };

    return (
        <div className="flex gap-3">
            <div
                ref={pickerRef}
                className="w-full h-40 rounded-lg cursor-crosshair relative"
                style={{ backgroundColor: `hsl(${hsv.h}, 100%, 50%)` }}
                onMouseDown={(e) => { handlePickerMove(e); attachMoveListener(handlePickerMove); }}
            >
                <div className="absolute inset-0 bg-gradient-to-r from-white to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-t from-black to-transparent" />
                <div
                    className="absolute w-4 h-4 rounded-full border-2 border-white shadow-lg"
                    style={{
                        left: `${hsv.s}%`,
                        top: `${100 - hsv.v}%`,
                        transform: 'translate(-50%, -50%)',
                        backgroundColor: value,
                    }}
                />
            </div>
            <div
                ref={hueSliderRef}
                className="w-6 h-40 rounded-full cursor-pointer relative bg-gradient-to-b from-red-500 via-yellow-500 to-red-500"
                style={{ background: 'linear-gradient(to bottom, hsl(0,100%,50%), hsl(60,100%,50%), hsl(120,100%,50%), hsl(180,100%,50%), hsl(240,100%,50%), hsl(300,100%,50%), hsl(360,100%,50%))' }}
                onMouseDown={(e) => { handleHueMove(e); attachMoveListener(handleHueMove); }}
            >
                <div
                    className="absolute w-full h-1 border-y-2 border-white/80"
                    style={{ top: `${(hsv.h / 360) * 100}%`, transform: 'translateY(-50%)' }}
                />
            </div>
        </div>
    );
};

// --- Color Filter ---
export const ColorFilterControl: React.FC<FilterControlProps> = ({ activeFilters, onUpdateFilters, available }) => {
    const { colorFilter } = activeFilters;
    const update = <K extends keyof ActiveFilters>(key: K, value: ActiveFilters[K]) => onUpdateFilters(prev => ({ ...prev, [key]: value }));

    const handleColorChange = (newColor: string) => {
        update('colorFilter', { color: newColor, tolerance: colorFilter?.tolerance ?? 50 });
    };
    const handleClear = () => update('colorFilter', null);

    return (
        <div className="p-4 bg-[#2A2D34] border border-white/10 rounded-[20px] shadow-2xl space-y-4 w-72 backdrop-blur-xl">
             <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white">Color</h3>
                {colorFilter && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}
            </div>

            <CustomColorPicker value={colorFilter?.color || '#ff0000'} onChange={handleColorChange} />
            
             <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full border-2 border-white/10" style={{ backgroundColor: colorFilter?.color || 'transparent' }}></div>
                <input
                    type="text"
                    value={colorFilter?.color ? colorFilter.color.toUpperCase() : ''}
                    onChange={(e) => {
                        let val = e.target.value.trim();
                        if (val && !val.startsWith('#')) val = '#' + val;
                        if (/^#[0-9a-f]{0,6}$/i.test(val)) {
                           handleColorChange(val);
                        }
                    }}
                    placeholder="#RRGGBB"
                    className={`${filterInputStyle} flex-1`}
                />
            </div>
            
            <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
                {available?.colors.map(color => (
                    <button key={color} onClick={() => handleColorChange(color)}
                        className={`w-6 h-6 rounded-full ring-2 transition-all ${colorFilter?.color === color ? 'ring-[var(--accent-color)] scale-110' : 'ring-white/10'} hover:ring-slate-400`}
                        style={{ backgroundColor: color }}
                    />
                ))}
            </div>
            
            <div>
                <label className="text-xs text-slate-400">Accuracy</label>
                <input type="range" min="0" max="100" value={colorFilter?.tolerance || 0}
                    onChange={(e) => { if (colorFilter) update('colorFilter', { ...colorFilter, tolerance: e.target.valueAsNumber }); }}
                    disabled={!colorFilter} className="w-full h-1.5 bg-slate-600 rounded-lg appearance-none cursor-pointer disabled:opacity-50 accent-[var(--accent-color)] mt-1" />
            </div>
        </div>
    );
};

// --- Multi-Select Filters (Tags, Folders, Type) ---
const MultiSelectControl: React.FC<FilterControlProps & { filterKey: 'tags' | 'folders' | 'fileTypes', title: string, options: {id: string, name: string}[] }> = ({ activeFilters, onUpdateFilters, filterKey, title, options }) => {
    const activeValues = new Set(activeFilters[filterKey]);
    const handleToggle = (value: string) => {
        const current = new Set(activeValues);
        if (current.has(value)) current.delete(value); else current.add(value);
        onUpdateFilters(prev => ({ ...prev, [filterKey]: Array.from(current) }));
    };
    const handleClear = () => onUpdateFilters(prev => ({ ...prev, [filterKey]: [] }));

    return (
        <div className={`${baseContainerStyle} w-64`}>
            <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white">{title}</h3>
                {activeValues.size > 0 && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}
            </div>
             <div className="max-h-60 overflow-y-auto -m-1 p-1 flex flex-wrap gap-2">
                {options.map(opt => (
                     <button
                        key={opt.id}
                        onClick={() => handleToggle(opt.id)}
                        className={`px-3 py-1.5 rounded-full text-sm transition-colors ${
                            activeValues.has(opt.id)
                                ? 'bg-[var(--accent-color)] text-[var(--accent-text-color)] font-semibold'
                                : 'bg-white/5 text-slate-200 hover:bg-white/10'
                        }`}
                    >
                        {opt.name}
                    </button>
                ))}
            </div>
        </div>
    );
};

export const TagsFilterControl: React.FC<FilterControlProps> = (props) => <MultiSelectControl {...props} filterKey="tags" title="Tags" options={props.available?.tags.map(t => ({id: t, name: t})) || []} />;
export const FoldersFilterControl: React.FC<FilterControlProps> = (props) => <MultiSelectControl {...props} filterKey="folders" title="Folders" options={props.available?.folders || []} />;
export const FileTypeFilterControl: React.FC<FilterControlProps> = (props) => <MultiSelectControl {...props} filterKey="fileTypes" title="File Type" options={props.available?.fileTypes.map(t => ({id: t, name: t})) || []} />;

// --- Shape Filter ---
export const ShapeFilterControl: React.FC<FilterControlProps> = ({ activeFilters, onUpdateFilters }) => {
    const handleClear = () => onUpdateFilters(p => ({...p, shape: 'any'}));
    return (
         <div className={`${baseContainerStyle} w-56`}>
            <div className="flex items-center justify-between">
                <h3 className="font-semibold text-white">Shape</h3>
                {activeFilters.shape !== 'any' && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}
            </div>
            <div className="flex items-center bg-[#121317] rounded-md p-0.5 border border-white/10">
                {(['any', 'horizontal', 'vertical', 'square'] as ShapeFilter[]).map(shape => (
                    <button key={shape} onClick={() => onUpdateFilters(p => ({...p, shape}))} className={`flex-1 px-2 py-1.5 rounded text-sm capitalize transition-colors ${activeFilters.shape === shape ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
                        {shape}
                    </button>
                ))}
            </div>
        </div>
    );
};

// --- Dimensions Filter ---
export const DimensionsFilterControl: React.FC<FilterControlProps> = ({ activeFilters, onUpdateFilters }) => {
    const { minWidth, maxWidth, minHeight, maxHeight } = activeFilters;
    const isActive = minWidth > 0 || maxWidth > 0 || minHeight > 0 || maxHeight > 0;
    const handleClear = () => onUpdateFilters(p => ({...p, minWidth: 0, maxWidth: 0, minHeight: 0, maxHeight: 0}));
    const update = (key: keyof ActiveFilters, value: number) => onUpdateFilters(p => ({...p, [key]: value}));
    return (
        <div className={`${baseContainerStyle} w-60`}>
            <div className="flex items-center justify-between"><h3 className="font-semibold text-white">Dimensions (px)</h3>{isActive && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}</div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
               <label className={sectionHeaderStyle} >Width</label><label className={sectionHeaderStyle} >Height</label>
               <input type="number" placeholder="Min" value={minWidth || ''} onChange={e => update('minWidth', e.target.valueAsNumber || 0)} className={filterInputStyle} min="0" />
               <input type="number" placeholder="Min" value={minHeight || ''} onChange={e => update('minHeight', e.target.valueAsNumber || 0)} className={filterInputStyle} min="0" />
               <input type="number" placeholder="Max" value={maxWidth || ''} onChange={e => update('maxWidth', e.target.valueAsNumber || 0)} className={filterInputStyle} min="0" />
               <input type="number" placeholder="Max" value={maxHeight || ''} onChange={e => update('maxHeight', e.target.valueAsNumber || 0)} className={filterInputStyle} min="0" />
            </div>
        </div>
    );
};

// --- Size Filter ---
export const SizeFilterControl: React.FC<FilterControlProps> = ({ activeFilters, onUpdateFilters, available }) => {
    const { sizeValue, sizeUnit } = activeFilters;
    const isActive = sizeValue > 0;
    const handleClear = () => onUpdateFilters(p => ({...p, sizeValue: 0}));
    return (
         <div className={`${baseContainerStyle} w-64`}>
            <div className="flex items-center justify-between"><h3 className="font-semibold text-white">File Size (Max)</h3>{isActive && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}</div>
            <div className="flex items-center gap-2">
                <input type="number" value={sizeValue || ''} onChange={e => onUpdateFilters(p => ({...p, sizeValue: e.target.valueAsNumber || 0}))} className={`${filterInputStyle} w-2/3`} min="0" />
                <select value={sizeUnit} onChange={e => onUpdateFilters(p => ({...p, sizeUnit: e.target.value as SizeUnit}))} className={`${filterInputStyle} w-1/3`}>
                    <option>KB</option><option>MB</option><option>GB</option>
                </select>
            </div>
            <div>
                <label className={sectionHeaderStyle}>Common Sizes</label>
                <div className="flex flex-wrap gap-2">
                    {available?.commonSizes.map(size => (
                        <button
                            key={size}
                            onClick={() => {
                                const { value, unit } = bytesToBestUnit(size);
                                onUpdateFilters(p => ({...p, sizeValue: value, sizeUnit: unit}));
                            }}
                            className="text-xs bg-white/5 px-2 py-1 rounded-md hover:bg-white/10"
                        >
                            {formatBytes(size)}
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

// --- Content Filter ---
export const ContentFilterControl: React.FC<FilterControlProps> = ({ activeFilters, onUpdateFilters }) => {
    const { hasNote, hasLinks, hasComments } = activeFilters;
    const isActive = hasNote !== 'any' || hasLinks !== 'any' || hasComments !== 'any';
    const handleClear = () => onUpdateFilters(p => ({...p, hasNote: 'any', hasLinks: 'any', hasComments: 'any'}));
    const update = (key: 'hasNote' | 'hasLinks' | 'hasComments', value: ContentFilter) => onUpdateFilters(p => ({...p, [key]: value}));

    const Toggle = ({ title, value, onUpdate }: { title: string, value: ContentFilter, onUpdate: (v: ContentFilter) => void }) => (
        <div>
            <label className={sectionHeaderStyle}>{title}</label>
            <div className="flex items-center bg-[#121317] rounded-md p-0.5 border border-white/10">
                {(['any', 'yes', 'no'] as ContentFilter[]).map(val => (
                    <button key={val} onClick={() => onUpdate(val)} className={`flex-1 px-2 py-1.5 rounded text-sm capitalize transition-colors ${value === val ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'}`}>
                        {val}
                    </button>
                ))}
            </div>
        </div>
    );

    return (
        <div className={`${baseContainerStyle} w-60`}>
            <div className="flex items-center justify-between"><h3 className="font-semibold text-white">Content</h3>{isActive && <button onClick={handleClear} className={clearButtonStyle}><ClearIcon className="w-3 h-3"/> Clear</button>}</div>
            <Toggle title="Has Note" value={hasNote} onUpdate={v => update('hasNote', v)} />
            <Toggle title="Has Links" value={hasLinks} onUpdate={v => update('hasLinks', v)} />
            <Toggle title="Has Comments" value={hasComments} onUpdate={v => update('hasComments', v)} />
        </div>
    );
};