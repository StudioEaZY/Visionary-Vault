import React, { useState, useRef, useEffect } from 'react';
import type { ActiveFilters, initialFilters, ShapeFilter } from '../App';
import type { AvailableFilters } from './Gallery';
import { ColorFilterControl, TagsFilterControl, FoldersFilterControl, FileTypeFilterControl, DimensionsFilterControl, SizeFilterControl, ContentFilterControl } from './FilterControls';
import { ClearIcon, ShapeHorizontalIcon, ShapeVerticalIcon, ShapeSquareIcon } from './Icons';

type FilterKey = 'color' | 'tags' | 'folders' | 'shape' | 'type' | 'dimensions' | 'size' | 'content';

const ALL_FILTERS: { key: FilterKey, label: string }[] = [
    { key: 'color', label: 'Color' }, { key: 'tags', label: 'Tags' }, { key: 'folders', label: 'Folders' },
    { key: 'shape', label: 'Shape' }, { key: 'type', label: 'Type' }, { key: 'dimensions', label: 'Dimensions' },
    { key: 'size', label: 'Size' }, { key: 'content', label: 'Content' },
];

interface HorizontalFilterBarProps {
    activeFilters: ActiveFilters;
    onUpdateFilters: React.Dispatch<React.SetStateAction<ActiveFilters>>;
    available: AvailableFilters;
    initialFilters: ActiveFilters;
}

const HorizontalFilterBar: React.FC<HorizontalFilterBarProps> = ({ activeFilters, onUpdateFilters, available, initialFilters }) => {
    const [visibleFilters, setVisibleFilters] = useState<Set<FilterKey>>( new Set(['color', 'tags', 'folders', 'shape', 'type']));
    const [openPopover, setOpenPopover] = useState<FilterKey | 'add' | null>(null);
    const barRef = useRef<HTMLDivElement>(null);

    const handleClearAll = () => onUpdateFilters(initialFilters);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (barRef.current && !barRef.current.contains(event.target as Node)) {
                setOpenPopover(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const renderPopoverFilter = (key: FilterKey) => {
        const PopoverContent = () => {
            switch (key) {
                case 'color': return <ColorFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} available={available} />;
                case 'tags': return <TagsFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} available={available} />;
                case 'folders': return <FoldersFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} available={available} />;
                case 'type': return <FileTypeFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} available={available} />;
                case 'dimensions': return <DimensionsFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} />;
                case 'size': return <SizeFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} available={available} />;
                case 'content': return <ContentFilterControl activeFilters={activeFilters} onUpdateFilters={onUpdateFilters} />;
                default: return null;
            }
        };
        
        const isActive = () => {
          switch (key) {
            case 'color': return !!activeFilters.colorFilter;
            case 'tags': return activeFilters.tags.length > 0;
            case 'folders': return activeFilters.folders.length > 0;
            case 'type': return activeFilters.fileTypes.length > 0;
            case 'dimensions': return activeFilters.minWidth > 0 || activeFilters.maxWidth > 0 || activeFilters.minHeight > 0 || activeFilters.maxHeight > 0;
            case 'size': return activeFilters.sizeValue > 0;
            case 'content': return activeFilters.hasNote !== 'any' || activeFilters.hasLinks !== 'any' || activeFilters.hasComments !== 'any';
            default: return false;
          }
        };
        
        const label = ALL_FILTERS.find(f => f.key === key)?.label;

        const buttonContent = () => {
            if (key === 'color') {
                return (
                    <div className="flex items-center gap-2">
                        {activeFilters.colorFilter ? (
                            <span className="w-4 h-4 rounded-full border border-white/20" style={{ backgroundColor: activeFilters.colorFilter.color }}></span>
                        ) : (
                            <span className="w-4 h-4 rounded-full border border-slate-500 flex items-center justify-center text-slate-500 text-xs">×</span>
                        )}
                        <span>{label}</span>
                    </div>
                );
            }
            return (
                <>
                    {label}
                    {isActive() && <span className="text-[var(--accent-color)] text-xs">●</span>}
                </>
            );
        };


        return (
            <div className="relative" key={key}>
                <button
                    onClick={() => setOpenPopover(prev => prev === key ? null : key)}
                    className={`flex items-center gap-2 px-3 py-1.5 bg-[#1F2024] rounded-md border text-sm transition-all ${openPopover === key ? 'border-[var(--accent-color)] text-white' : 'border-white/10 hover:border-white/20 text-slate-300'}`}
                >
                    {buttonContent()}
                </button>
                {openPopover === key && (
                    <div className="absolute top-full left-0 mt-2 z-50">
                        <PopoverContent />
                    </div>
                )}
            </div>
        );
    };
    
    const AddFilterButton = () => {
        const hiddenFilters = ALL_FILTERS.filter(f => !visibleFilters.has(f.key));
        const addFilter = (key: FilterKey) => {
            setVisibleFilters(prev => new Set(prev).add(key));
            setOpenPopover(null);
        };
        if (hiddenFilters.length === 0) return null;

        return (
             <div className="relative">
                <button onClick={() => setOpenPopover(prev => prev === 'add' ? null : 'add')} className="h-9 w-9 flex items-center justify-center bg-[#1F2024] rounded-md border border-white/10 hover:border-white/20">+</button>
                {openPopover === 'add' && (
                    <div className="absolute top-full left-0 mt-2 p-2 bg-[#1F2024]/90 backdrop-blur-xl border border-white/10 rounded-lg shadow-xl z-50 w-48">
                       <ul className="space-y-1">
                          {hiddenFilters.map(f => (
                            <li key={f.key}>
                                <button onClick={() => addFilter(f.key)} className="w-full text-left p-1.5 rounded hover:bg-white/5 text-sm">{f.label}</button>
                            </li>
                          ))}
                       </ul>
                    </div>
                )}
            </div>
        )
    };
    
    const isAnyFilterActive = JSON.stringify(activeFilters) !== JSON.stringify(initialFilters);

    return (
        <div ref={barRef} className="h-14 bg-[#1F2024]/80 backdrop-blur-sm border-b border-white/5 flex items-center px-4 gap-2 relative z-40">
            {Array.from(visibleFilters).map(key => {
                if (key === 'shape') {
                     return (
                        <div key="shape-filter-group" className="flex items-center bg-[#1F2024] rounded-md border border-white/10 p-0.5">
                            {(['any', 'horizontal', 'vertical', 'square'] as ShapeFilter[]).map(shape => (
                                <button
                                    key={shape}
                                    onClick={() => onUpdateFilters(p => ({ ...p, shape }))}
                                    className={`px-2 py-1.5 rounded-sm transition-colors flex items-center gap-1.5 ${activeFilters.shape === shape ? 'bg-white/10 text-white font-semibold' : 'text-slate-400 hover:bg-white/5 hover:text-white'}`}
                                    title={shape.charAt(0).toUpperCase() + shape.slice(1)}
                                >
                                    {shape === 'horizontal' && <ShapeHorizontalIcon className="w-5 h-5" />}
                                    {shape === 'vertical' && <ShapeVerticalIcon className="w-5 h-5" />}
                                    {shape === 'square' && <ShapeSquareIcon className="w-5 h-5" />}
                                    {shape === 'any' && <span className="text-xs font-bold px-1">Any</span>}
                                </button>
                            ))}
                        </div>
                    );
                }
                return renderPopoverFilter(key);
            })}
            <div className="flex-grow"></div>
            <AddFilterButton />
            {isAnyFilterActive && (
                <button onClick={handleClearAll} className="p-2 rounded-md hover:bg-white/10 text-slate-400 hover:text-white" title="Clear all filters">
                    <ClearIcon className="w-4 h-4" />
                </button>
            )}
        </div>
    );
};

export default HorizontalFilterBar;
