import React, { useMemo, useState, useRef, useCallback, useEffect } from 'react';
import type { GalleryItem, Folder, SortBy, GroupBy, ViewOptions } from '../types';
import type { DisplayMode, ActiveFilters } from '../App';
import { FilterIcon, ViewGridIcon } from './Icons';
import HorizontalFilterBar from './HorizontalFilterBar';
import HoverPreview from './HoverPreview';
import { ZoomInIcon } from './Icons';
import ViewOptionsControl from './ViewOptionsControl';


// --- Icons for Display Modes ---
const Icon: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = 'w-5 h-5' }) => (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">{children}</svg>
);
const SizeIcon: React.FC<{className?: string}> = ({ className }) => <Icon className={className}><path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8V4m0 16v-4m4 4h4m10 0h-4m-4-16h4m-4 16h4M7 8V4m10 4V4m0 16v-4"/></Icon>;

export interface AvailableFilters {
    tags: string[];
    fileTypes: string[];
    folders: Folder[];
    colors: string[];
    maxDimensions: { width: number; height: number };
    commonSizes: number[];
}

interface GalleryProps {
  items: GalleryItem[];
  selectedItemIds: number[];
  onSelectItem: (id: number, options: { shiftKey: boolean, ctrlKey: boolean, metaKey: boolean }) => void;
  onSearch: (term: string) => void;
  searchTerm: string;
  selectedFolderName: string;
  displayMode: DisplayMode;
  onSetDisplayMode: (mode: DisplayMode) => void;
  thumbnailSize: number;
  onSetThumbnailSize: (size: number) => void;
  onDeselectAll: () => void;
  onContextMenu: (e: React.MouseEvent, context: { type: 'item', ids: number[] } | { type: 'pane' }) => void;
  isFilterBarVisible: boolean;
  onToggleFilterBar: () => void;
  activeFilters: ActiveFilters;
  onUpdateFilters: React.Dispatch<React.SetStateAction<ActiveFilters>>;
  availableFilters: AvailableFilters;
  isFilterActive: boolean;
  onOpenLightbox: (itemId: number) => void;
  initialFilters: ActiveFilters;
  allFolders: Folder[];
  // New view props
  sortBy: SortBy;
  onSetSortBy: React.Dispatch<React.SetStateAction<SortBy>>;
  groupBy: GroupBy;
  onSetGroupBy: React.Dispatch<React.SetStateAction<GroupBy>>;
  viewOptions: ViewOptions;
  onSetViewOptions: React.Dispatch<React.SetStateAction<ViewOptions>>;
}

interface GalleryHeaderProps {
    onSearch: (term: string) => void; 
    searchTerm: string;
    folderName: string;
    thumbnailSize: number;
    onSetThumbnailSize: (size: number) => void;
    onToggleFilterBar: () => void;
    isFilterBarVisible: boolean;
    isFilterActive: boolean;
    onToggleViewOptions: () => void;
}

const GalleryHeader: React.FC<GalleryHeaderProps> = ({ onSearch, searchTerm, folderName, thumbnailSize, onSetThumbnailSize, onToggleFilterBar, isFilterBarVisible, isFilterActive, onToggleViewOptions }) => (
    <header className="flex-shrink-0 h-14 bg-[#1F2024]/80 backdrop-blur-sm border-b border-white/5 flex items-center justify-between px-4">
        <div className="flex items-center space-x-1">
            <button className="p-1.5 text-slate-400 hover:text-white rounded-md disabled:opacity-30" disabled><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7"/></svg></button>
            <button className="p-1.5 text-slate-400 hover:text-white rounded-md" ><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"/></svg></button>
            <span className="ml-2 font-semibold text-base text-slate-100">{folderName}</span>
        </div>
        <div className="flex items-center gap-4">
            <div className="relative">
                <input 
                    type="search" 
                    placeholder="Search" 
                    value={searchTerm}
                    onChange={(e) => onSearch(e.target.value)}
                    className="bg-[#121317] border border-white/10 rounded-full py-1.5 pl-9 pr-3 w-56 focus:outline-none focus:ring-2 focus:ring-[var(--accent-color)] text-sm"
                />
                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
            </div>
            <div className="h-6 w-px bg-white/10"></div>
             <button onClick={onToggleFilterBar} className={`relative flex items-center gap-2 p-1.5 rounded-md text-sm transition-colors ${isFilterBarVisible ? 'text-[var(--accent-color)]' : 'text-slate-300 hover:text-white'}`}>
                <FilterIcon className="w-4 h-4" />
                {isFilterActive && <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--accent-color)]"></span>}
            </button>
             <button onClick={onToggleViewOptions} className="p-1.5 text-slate-300 hover:text-white rounded-md">
                <ViewGridIcon className="w-5 h-5" />
            </button>
             <div className="flex items-center gap-2">
                <SizeIcon className="w-5 h-5 text-slate-400" />
                <input 
                    type="range"
                    min="1"
                    max="8"
                    value={thumbnailSize}
                    onChange={(e) => onSetThumbnailSize(Number(e.target.value))}
                    className="w-24 h-1 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-[var(--accent-color)]"
                    title="Thumbnail Size"
                />
            </div>
        </div>
    </header>
);

const Gallery: React.FC<GalleryProps> = (props) => {
  const { items, selectedItemIds, onSelectItem, onSearch, searchTerm, selectedFolderName, displayMode, onSetDisplayMode, onContextMenu, thumbnailSize, onSetThumbnailSize, onDeselectAll, isFilterBarVisible, onToggleFilterBar, activeFilters, onUpdateFilters, availableFilters, isFilterActive, onOpenLightbox, initialFilters, allFolders, sortBy, onSetSortBy, groupBy, onSetGroupBy, viewOptions, onSetViewOptions } = props;

  const baseSizeRem = useMemo(() => 4 + thumbnailSize * 1.25, [thumbnailSize]); 
  
  const [hoverPreview, setHoverPreview] = useState<{ item: GalleryItem; rect: DOMRect } | null>(null);
  const showTimer = useRef<number | null>(null);
  const hideTimer = useRef<number | null>(null);

  const [isViewOptionsOpen, setIsViewOptionsOpen] = useState(false);
  const viewOptionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
        if (viewOptionsRef.current && !viewOptionsRef.current.contains(event.target as Node)) {
            setIsViewOptionsOpen(false);
        }
    };
    if (isViewOptionsOpen) {
        document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
}, [isViewOptionsOpen]);

  const startShowTimer = useCallback((item: GalleryItem, element: HTMLElement) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (showTimer.current) clearTimeout(showTimer.current);
    showTimer.current = window.setTimeout(() => {
      setHoverPreview({ item, rect: element.getBoundingClientRect() });
    }, 400);
  }, []);

  const startHideTimer = useCallback(() => {
    if (showTimer.current) clearTimeout(showTimer.current);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setHoverPreview(null);
    }, 200);
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const groupedItems = useMemo(() => {
    if (groupBy === 'none') return { 'All Items': items };
    return items.reduce((acc, item) => {
        let keys: string[] = [];
        if (groupBy === 'fileType') {
            keys = [item.fileType || 'Unknown'];
        } else if (groupBy === 'folder') {
            keys = item.folderIds.length > 0 ? item.folderIds.map(id => allFolders.find(f => f.id === id)?.name || id) : ['Uncategorized'];
        }

        keys.forEach(key => {
            if (!acc[key]) acc[key] = [];
            acc[key].push(item);
        });
        return acc;
    }, {} as Record<string, GalleryItem[]>);
  }, [items, groupBy, allFolders]);

  const getGalleryContainerProps = (): { className: string, style: React.CSSProperties } => {
    const style: React.CSSProperties = { '--thumbnail-size': `${baseSizeRem}rem` } as any;
    switch (displayMode) {
      case 'landscape': return { className: 'flex flex-wrap gap-4 items-start', style };
      case 'waterfall': return { className: 'gap-4', style: { ...style, columnCount: 'auto', columnWidth: 'var(--thumbnail-size)' } };
      case 'list': return { className: 'flex flex-col gap-2', style };
      case 'justified': return { className: 'flex flex-wrap gap-2', style };
      case 'grid':
      default: return { className: 'grid gap-4', style: { ...style, gridTemplateColumns: 'repeat(auto-fill, minmax(var(--thumbnail-size), 1fr))' } };
    }
  };

  const handleDragStart = (e: React.DragEvent, item: GalleryItem) => {
    const isSelected = selectedItemIds.includes(item.id);
    const draggedIds = isSelected ? selectedItemIds : [item.id];
    if (!isSelected) onSelectItem(item.id, { shiftKey: false, ctrlKey: false, metaKey: false });
    e.dataTransfer.setData('application/json', JSON.stringify(draggedIds));
  };
  
  const handleItemContextMenu = (e: React.MouseEvent, item: GalleryItem) => {
      const isSelected = selectedItemIds.includes(item.id);
      const ids = isSelected ? selectedItemIds : [item.id];
      onContextMenu(e, { type: 'item', ids });
  };

  const renderItem = (item: GalleryItem) => {
    const isSelected = selectedItemIds.includes(item.id);
    const baseClasses = 'transition-all duration-200';
    const selectedRing = 'ring-2 ring-[var(--accent-color)] ring-offset-2 ring-offset-[#121317]';
    const unselectedRing = 'ring-1 ring-white/10 hover:ring-white/20';

    const commonProps = {
        key: item.id,
        draggable: true,
        onDragStart: (e: React.DragEvent) => handleDragStart(e, item),
        onDoubleClick: () => onOpenLightbox(item.id),
        onClick: (e: React.MouseEvent) => onSelectItem(item.id, { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey }),
        onContextMenu: (e: React.MouseEvent) => handleItemContextMenu(e, item),
        onMouseLeave: startHideTimer,
        role: "button", "aria-selected": isSelected
    };
    
    const imageContainer = (extraClass: string = '') => (
        <div className={`relative rounded-lg overflow-hidden cursor-pointer group w-full ${extraClass} ${isSelected ? selectedRing : unselectedRing}`}>
            <img src={item.src} alt={item.title} className="w-full h-full object-cover" />
            <div className="absolute bottom-0 right-0 w-1/3 h-1/3 z-10 flex items-end justify-end p-1" onMouseEnter={(e) => startShowTimer(item, e.currentTarget.parentElement as HTMLElement)}>
                <div className="p-1.5 bg-black/50 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200 backdrop-blur-sm"><ZoomInIcon className="w-4 h-4 text-white" /></div>
            </div>
            {!viewOptions.showExtension && <div className="absolute top-2 left-2 bg-black/50 text-white/80 text-[10px] font-bold px-1.5 py-0.5 rounded-full backdrop-blur-sm">{item.fileType}</div>}
        </div>
    );

    const infoBlock = (viewOptions.showName || viewOptions.showExtension) && displayMode !== 'list' && (
      <div className="mt-1.5 px-1 text-xs">
        {viewOptions.showName && <p className="text-slate-200 font-medium truncate">{item.title}</p>}
        {viewOptions.showExtension && <p className="text-slate-500">{item.fileType}</p>}
      </div>
    );

    switch (displayMode) {
      case 'list': return (
          <div {...commonProps} className={`${baseClasses} group flex items-center gap-4 p-2 rounded-lg cursor-pointer ${isSelected ? 'bg-white/10' : 'hover:bg-white/5'}`}>
            <div className="relative flex-shrink-0" style={{ width: 'calc(var(--thumbnail-size) / 2.5)', height: 'calc(var(--thumbnail-size) / 2.5)' }}>
              <img src={item.src} alt={item.title} className="object-cover rounded-md w-full h-full"/>
              <div className="absolute bottom-0 right-0 w-full h-full z-10" onMouseEnter={(e) => startShowTimer(item, e.currentTarget.parentElement as HTMLElement)} />
            </div>
            <div className="flex-1 min-w-0"><h3 className="text-white font-semibold truncate">{item.title}</h3><p className="text-slate-400 text-xs truncate">{item.note}</p></div>
            <div className="text-xs text-slate-500 uppercase">{item.fileType}</div>
          </div>
        );
      case 'landscape': return ( <div {...commonProps} style={{ height: 'var(--thumbnail-size)' }}>{imageContainer('h-full w-auto mx-auto')}{infoBlock}</div> );
      case 'waterfall': return ( <div {...commonProps} className={`${baseClasses} mb-4 [break-inside:avoid]`}>{imageContainer('w-full h-auto')}{infoBlock}</div> );
      case 'justified': return ( <div {...commonProps} className={`${baseClasses} flex-grow`} style={{ flexBasis: 'var(--thumbnail-size)' }}>{imageContainer('h-full w-full')}{infoBlock}</div> );
      case 'grid': default: return ( <div {...commonProps} className={`${baseClasses}`}>{imageContainer('aspect-square')}{infoBlock}</div> );
    }
  };

  const handlePaneClick = (e: React.MouseEvent) => { if (e.target === e.currentTarget) onDeselectAll(); };
  const handlePaneContextMenu = (e: React.MouseEvent) => { if (e.target === e.currentTarget) onContextMenu(e, { type: 'pane' }); };

  return (
    <div className="h-full flex flex-col min-w-0 bg-[#191A1D]">
      <div className="relative">
        <GalleryHeader
          onSearch={onSearch} searchTerm={searchTerm} folderName={selectedFolderName}
          thumbnailSize={thumbnailSize} onSetThumbnailSize={onSetThumbnailSize}
          onToggleFilterBar={onToggleFilterBar} isFilterBarVisible={isFilterBarVisible} isFilterActive={isFilterActive}
          onToggleViewOptions={() => setIsViewOptionsOpen(prev => !prev)}
        />
        {isViewOptionsOpen && (
            <div ref={viewOptionsRef} className="absolute top-16 right-4 z-50">
                <ViewOptionsControl
                    displayMode={displayMode} onSetDisplayMode={onSetDisplayMode}
                    sortBy={sortBy} onSetSortBy={onSetSortBy}
                    groupBy={groupBy} onSetGroupBy={onSetGroupBy}
                    viewOptions={viewOptions} onSetViewOptions={onSetViewOptions}
                />
            </div>
        )}
      </div>
       {isFilterBarVisible && (
        <HorizontalFilterBar
          activeFilters={activeFilters}
          onUpdateFilters={onUpdateFilters}
          available={availableFilters}
          initialFilters={initialFilters}
        />
      )}
      <div className="flex-1 overflow-y-auto min-h-0" onClick={handlePaneClick} onContextMenu={handlePaneContextMenu}>
        {items.length > 0 ? (
          <div className="p-4 space-y-6">
            {Object.entries(groupedItems).map(([groupName, groupItems]) => (
                <div key={groupName}>
                  {groupBy !== 'none' && <h2 className="text-base font-bold text-slate-200 mb-3 px-1">{groupName} ({groupItems.length})</h2>}
                  <div className={getGalleryContainerProps().className} style={{ ...getGalleryContainerProps().style, padding: 0 }}>
                    {groupItems.map(renderItem)}
                  </div>
                </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-slate-500"><p>No items found.</p></div>
        )}
      </div>
      {hoverPreview && (
        <HoverPreview item={hoverPreview.item} targetRect={hoverPreview.rect} onMouseEnter={clearHideTimer} onMouseLeave={startHideTimer} />
      )}
    </div>
  );
};

export default Gallery;