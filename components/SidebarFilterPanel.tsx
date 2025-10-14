import React, { useState, useEffect } from 'react';
import type { ActiveFilters } from '../App';
import type { AvailableFilters } from './Gallery';
import { ColorFilterControl, TagsFilterControl, FoldersFilterControl, ShapeFilterControl, FileTypeFilterControl, DimensionsFilterControl, SizeFilterControl, ContentFilterControl } from './FilterControls';
import { CloseIcon, ClearIcon } from './Icons';

interface SidebarFilterPanelProps {
    isOpen: boolean;
    onClose: () => void;
    activeFilters: ActiveFilters;
    onUpdateFilters: React.Dispatch<React.SetStateAction<ActiveFilters>>;
    availableFilters: AvailableFilters;
    initialFilters: ActiveFilters;
}

type FilterTabKey = 'color' | 'tags' | 'folders' | 'shape' | 'type' | 'dimensions' | 'size' | 'content';

const TABS: { key: FilterTabKey, label: string }[] = [
    { key: 'color', label: 'Color' }, { key: 'tags', label: 'Tags' }, { key: 'folders', label: 'Folders' },
    { key: 'shape', label: 'Shape' }, { key: 'type', label: 'File Type' }, { key: 'dimensions', label: 'Dimensions' },
    { key: 'size', label: 'File Size' }, { key: 'content', label: 'Content' },
];

const SidebarFilterPanel: React.FC<SidebarFilterPanelProps> = ({ isOpen, onClose, activeFilters, onUpdateFilters, availableFilters, initialFilters }) => {
    const [localFilters, setLocalFilters] = useState(activeFilters);
    const [activeTab, setActiveTab] = useState<FilterTabKey>('color');

    useEffect(() => {
        if (isOpen) {
            setLocalFilters(activeFilters);
        }
    }, [isOpen, activeFilters]);

    if (!isOpen) return null;

    const handleApply = () => {
        onUpdateFilters(localFilters);
        onClose();
    };

    const handleClearAll = () => {
        setLocalFilters(initialFilters);
    };

    const renderTabContent = () => {
        switch (activeTab) {
            case 'color': return <ColorFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} available={availableFilters} />;
            case 'tags': return <TagsFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} available={availableFilters} />;
            case 'folders': return <FoldersFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} available={availableFilters} />;
            case 'shape': return <ShapeFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} />;
            case 'type': return <FileTypeFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} available={availableFilters} />;
            case 'dimensions': return <DimensionsFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} />;
            case 'size': return <SizeFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} available={availableFilters} />;
            case 'content': return <ContentFilterControl activeFilters={localFilters} onUpdateFilters={setLocalFilters} />;
            default: return null;
        }
    };
    
    const isFilterActive = JSON.stringify(localFilters) !== JSON.stringify(initialFilters);

    const isFilterCategoryActive = (key: FilterTabKey, filters: ActiveFilters): boolean => {
        switch (key) {
            case 'color': return !!filters.colorFilter;
            case 'tags': return filters.tags.length > 0;
            case 'folders': return filters.folders.length > 0;
            case 'shape': return filters.shape !== 'any';
            case 'type': return filters.fileTypes.length > 0;
            case 'dimensions': return filters.minWidth > 0 || filters.maxWidth > 0 || filters.minHeight > 0 || filters.maxHeight > 0;
            case 'size': return filters.sizeValue > 0;
            case 'content': return filters.hasNote !== 'any' || filters.hasLinks !== 'any' || filters.hasComments !== 'any';
            default: return false;
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center animate-fade-in" onClick={onClose}>
            <div className="bg-[#1F2024] w-full max-w-3xl h-[70vh] rounded-xl shadow-2xl flex overflow-hidden border border-white/10" onClick={e => e.stopPropagation()}>
                {/* Tabs Sidebar */}
                <div className="w-48 bg-[#191A1D]/50 p-4 border-r border-white/5 flex flex-col">
                    <h2 className="text-lg font-bold text-white mb-6">Filters</h2>
                    <div className="flex-1 space-y-1">
                        {TABS.map(tab => (
                            <button
                                key={tab.key}
                                onClick={() => setActiveTab(tab.key)}
                                className={`w-full text-left px-3 py-2 rounded-md text-sm transition-colors flex items-center justify-between ${activeTab === tab.key ? 'bg-white/10 text-white font-semibold' : 'text-slate-400 hover:bg-white/5'}`}
                            >
                                <span>{tab.label}</span>
                                {isFilterCategoryActive(tab.key, localFilters) && (
                                    tab.key === 'color' && localFilters.colorFilter ? (
                                        <span className="w-4 h-4 rounded-full border border-white/20" style={{ backgroundColor: localFilters.colorFilter.color }}></span>
                                    ) : (
                                        <span className="w-2 h-2 rounded-full bg-[var(--accent-color)]"></span>
                                    )
                                )}
                            </button>
                        ))}
                    </div>
                    {isFilterActive && (
                        <button onClick={handleClearAll} className="w-full flex items-center justify-center gap-2 mt-4 px-3 py-2 rounded-md text-sm text-slate-400 hover:text-white hover:bg-white/5">
                            <ClearIcon className="w-4 h-4" /> Clear All Filters
                        </button>
                    )}
                </div>

                {/* Content Panel */}
                <div className="flex-1 flex flex-col p-6">
                    <div className="flex-1 overflow-y-auto pr-2">
                        {renderTabContent()}
                    </div>
                    <div className="flex-shrink-0 pt-4 border-t border-white/5 flex justify-end gap-3">
                        <button onClick={onClose} className="px-5 py-2 rounded-md bg-white/10 text-white hover:bg-white/20">Cancel</button>
                        <button onClick={handleApply} className="px-5 py-2 rounded-md bg-[var(--accent-color)] text-[var(--accent-text-color)] font-bold hover:opacity-90">Apply Filters</button>
                    </div>
                </div>

                <button onClick={onClose} className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white"><CloseIcon/></button>
            </div>
        </div>
    );
};

export default SidebarFilterPanel;
