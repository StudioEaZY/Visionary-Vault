import React from 'react';
import { useState, useMemo, useCallback, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import Gallery from './components/Gallery';
import DetailsPanel from './components/DetailsPanel';
import ContextMenu from './components/ContextMenu';
import Lightbox from './components/Lightbox';
import SidebarFilterPanel from './components/SidebarFilterPanel';
import { galleryItemsData, initialFoldersData, FolderIcon } from './constants';
import type { GalleryItem, FolderCategory, ContextMenuOption, Folder, SortBy, GroupBy, ViewOptions } from './types';
import { CutIcon, CopyIcon, RenameIcon, DeleteIcon, PasteIcon, NewFolderIcon, OpenIcon, CopyAddressIcon } from './components/Icons';

// --- Color Utility Functions ---
const hexToRgb = (hex: string): { r: number; g: number; b: number } | null => {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    : null;
};

const colorDistance = (rgb1: { r: number; g: number; b: number }, rgb2: { r: number; g: number; b: number }): number => {
  return Math.sqrt(
    Math.pow(rgb1.r - rgb2.r, 2) +
    Math.pow(rgb1.g - rgb2.g, 2) +
    Math.pow(rgb1.b - rgb2.b, 2)
  );
};


export type DisplayMode = 'grid' | 'landscape' | 'waterfall' | 'list' | 'justified';
export type ShapeFilter = 'any' | 'horizontal' | 'vertical' | 'square';
export type ContentFilter = 'any' | 'yes' | 'no';
export type SizeUnit = 'KB' | 'MB' | 'GB';

export interface ActiveFilters {
  fileTypes: string[];
  tags: string[];
  colorFilter: { color: string; tolerance: number } | null;
  folders: string[];
  shape: ShapeFilter;
  minWidth: number;
  maxWidth: number;
  minHeight: number;
  maxHeight: number;
  sizeValue: number;
  sizeUnit: SizeUnit;
  hasNote: ContentFilter;
  hasLinks: ContentFilter;
  hasComments: ContentFilter;
}
type ContextMenuContext = 
  | { type: 'item'; ids: number[] }
  | { type: 'folder'; id: string }
  | { type: 'pane' };

export const initialFilters: ActiveFilters = {
  fileTypes: [],
  tags: [],
  colorFilter: null,
  folders: [],
  shape: 'any',
  minWidth: 0,
  maxWidth: 0,
  minHeight: 0,
  maxHeight: 0,
  sizeValue: 0,
  sizeUnit: 'MB',
  hasNote: 'any',
  hasLinks: 'any',
  hasComments: 'any',
};

const App: React.FC = () => {
  const [items, setItems] = useState<GalleryItem[]>(galleryItemsData);
  const [folders, setFolders] = useState<FolderCategory[]>(initialFoldersData);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('ai-prompts');
  const [displayMode, setDisplayMode] = useState<DisplayMode>('grid');
  
  const [selectedItemIds, setSelectedItemIds] = useState<Set<number>>(new Set());
  const [lastClickedId, setLastClickedId] = useState<number | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [isFilterBarVisible, setIsFilterBarVisible] = useState(false);
  const [isSidebarFilterVisible, setIsSidebarFilterVisible] = useState(false);
  const [activeFilters, setActiveFilters] = useState<ActiveFilters>(initialFilters);
  const [forceRenameItemId, setForceRenameItemId] = useState<number | null>(null);
  const [thumbnailSize, setThumbnailSize] = useState(4);

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; options: ContextMenuOption[] } | null>(null);
  const [clipboard, setClipboard] = useState<{ type: 'cut' | 'copy'; itemIds?: number[]; folderId?: string } | null>(null);
  const [lightboxItemId, setLightboxItemId] = useState<number | null>(null);
  
  // --- New View States ---
  const [sortBy, setSortBy] = useState<SortBy>({ field: 'id', order: 'desc' });
  const [groupBy, setGroupBy] = useState<GroupBy>('none');
  const [viewOptions, setViewOptions] = useState<ViewOptions>({
    showName: true,
    showExtension: false,
    isLeftSidebarVisible: true,
    isRightSidebarVisible: true,
  });

  useEffect(() => {
    const firstItemInFolder = items.find(item => item.folderIds.includes('ai-prompts'));
    if (firstItemInFolder) {
      setSelectedItemIds(new Set([firstItemInFolder.id]));
      setLastClickedId(firstItemInFolder.id);
    } else if (items.length > 0) {
      setSelectedItemIds(new Set([items[0].id]));
      setLastClickedId(items[0].id);
    }
  }, []);

  const selectedItems = useMemo(() => {
    const selected = items.filter(item => selectedItemIds.has(item.id));
    // Reorder to put the last clicked item at the end of the array for thumbnail stacking
    if (lastClickedId) {
        const lastClickedItem = selected.find(item => item.id === lastClickedId);
        if (lastClickedItem) {
            return [...selected.filter(item => item.id !== lastClickedId), lastClickedItem];
        }
    }
    return selected;
  }, [items, selectedItemIds, lastClickedId]);
  
  const primarySelectedItem = useMemo(() => {
      return items.find(item => item.id === lastClickedId) || selectedItems[0] || null;
  }, [items, lastClickedId, selectedItems]);

  const { allTags, allFileTypes, commonPaletteColors, maxDimensions, commonSizes } = useMemo(() => {
      const tags = new Set<string>();
      const fileTypes = new Set<string>();
      const colorCounts: Record<string, number> = {};
      const sizeCounts: Record<number, number> = {};
      let maxWidth = 0;
      let maxHeight = 0;

      items.forEach(item => {
          item.tags.forEach(tag => tags.add(tag));
          item.palette?.forEach(color => {
            colorCounts[color] = (colorCounts[color] || 0) + 1;
          });
          fileTypes.add(item.fileType);
          if (item.width > maxWidth) maxWidth = item.width;
          if (item.height > maxHeight) maxHeight = item.height;
          sizeCounts[item.size] = (sizeCounts[item.size] || 0) + 1;
      });
      
      const commonColors = Object.entries(colorCounts).sort((a, b) => b[1] - a[1]).slice(0, 14).map(e => e[0]);
      const sortedSizes = Object.entries(sizeCounts).sort((a,b) => b[1] - a[1]).slice(0, 5).map(e => parseInt(e[0]));

      return { 
          allTags: Array.from(tags).sort(), 
          allFileTypes: Array.from(fileTypes).sort(),
          commonPaletteColors: commonColors,
          maxDimensions: { width: maxWidth, height: maxHeight },
          commonSizes: sortedSizes,
      };
  }, [items]);
  
  const isFilterActive = useMemo(() => JSON.stringify(activeFilters) !== JSON.stringify(initialFilters), [activeFilters]);

  const filteredItems = useMemo(() => {
    let baseItems = items.filter(i => !i.folderIds.includes('trash'));
    
    if (activeFilters.folders.length === 0) {
      if (selectedFolderId === 'all') { /* no change */ }
      else if (selectedFolderId === 'uncategorized') { baseItems = baseItems.filter(i => i.folderIds.length === 0); }
      else if (selectedFolderId === 'untagged') { baseItems = baseItems.filter(i => i.tags.length === 0); }
      else if (selectedFolderId !== 'all-tags') { baseItems = baseItems.filter(item => item.folderIds.includes(selectedFolderId)); }
    }
    
    const processedItems = baseItems.filter(item => {
      if (activeFilters.folders.length > 0 && !activeFilters.folders.some(folderId => item.folderIds.includes(folderId))) return false;
      if (activeFilters.fileTypes.length > 0 && !activeFilters.fileTypes.includes(item.fileType)) return false;
      if (activeFilters.tags.length > 0 && !activeFilters.tags.every(tag => item.tags.includes(tag))) return false;
      
      if (activeFilters.colorFilter && item.palette) {
          const targetRgb = hexToRgb(activeFilters.colorFilter.color);
          if (!targetRgb) return false;
          const distanceThreshold = (activeFilters.colorFilter.tolerance / 100) * 150;
          const hasSimilarColor = item.palette.some(paletteHex => {
              const paletteRgb = hexToRgb(paletteHex);
              if (!paletteRgb) return false;
              return colorDistance(targetRgb, paletteRgb) <= distanceThreshold;
          });
          if (!hasSimilarColor) return false;
      }
      
      if (activeFilters.sizeValue > 0) {
        const multiplier = { KB: 1024, MB: 1024 * 1024, GB: 1024 * 1024 * 1024 };
        const filterSizeInBytes = activeFilters.sizeValue * multiplier[activeFilters.sizeUnit];
        if (item.size > filterSizeInBytes) return false;
      }

      if (activeFilters.hasNote === 'yes' && !item.note) return false;
      if (activeFilters.hasNote === 'no' && item.note) return false;
      if (activeFilters.hasLinks === 'yes' && item.links.length === 0) return false;
      if (activeFilters.hasLinks === 'no' && item.links.length > 0) return false;
      if (activeFilters.hasComments === 'yes' && item.comments.length === 0) return false;
      if (activeFilters.hasComments === 'no' && item.comments.length > 0) return false;
      if (activeFilters.minWidth > 0 && item.width < activeFilters.minWidth) return false;
      if (activeFilters.maxWidth > 0 && item.width > activeFilters.maxWidth) return false;
      if (activeFilters.minHeight > 0 && item.height < activeFilters.minHeight) return false;
      if (activeFilters.maxHeight > 0 && item.height > activeFilters.maxHeight) return false;
      
      if (activeFilters.shape !== 'any') {
        const ratio = item.width / item.height;
        if (activeFilters.shape === 'square' && (ratio < 0.95 || ratio > 1.05)) return false;
        if (activeFilters.shape === 'horizontal' && ratio <= 1.05) return false;
        if (activeFilters.shape === 'vertical' && ratio >= 0.95) return false;
      }

      if (searchTerm.trim()) {
        const lowercasedSearchTerm = searchTerm.toLowerCase();
        return item.title.toLowerCase().includes(lowercasedSearchTerm) ||
          item.note.toLowerCase().includes(lowercasedSearchTerm) ||
          item.tags.some(tag => tag.toLowerCase().includes(lowercasedSearchTerm));
      }
      return true;
    });

    // --- Apply Sorting ---
    return processedItems.sort((a, b) => {
        const field = sortBy.field;
        let comparison = 0;
        if (field === 'title') {
            comparison = a.title.localeCompare(b.title);
        } else {
            // Handles 'id', 'size', 'width', 'height'
            comparison = a[field] - b[field];
        }
        return sortBy.order === 'asc' ? comparison : -comparison;
    });

  }, [items, selectedFolderId, searchTerm, activeFilters, sortBy]);
  
  useEffect(() => {
    if (filteredItems.length > 0) {
        const selectionInView = Array.from(selectedItemIds).some(id => filteredItems.some(item => item.id === id));
        if (!selectionInView) {
            setSelectedItemIds(new Set([filteredItems[0].id]));
            setLastClickedId(filteredItems[0].id);
        }
    } else {
        setSelectedItemIds(new Set());
        setLastClickedId(null);
    }
  }, [filteredItems, selectedFolderId]);

  useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
          if (e.code === 'Space') {
              const activeElement = document.activeElement;
              const isTyping = activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement;
              if (!isTyping) {
                  e.preventDefault();
                  if (lightboxItemId !== null) {
                      setLightboxItemId(null); // Close lightbox
                  } else if (primarySelectedItem) {
                      setLightboxItemId(primarySelectedItem.id); // Open lightbox
                  }
              }
          }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
  }, [primarySelectedItem, lightboxItemId]);

  const handleUpdateItem = useCallback((itemId: number, updates: Partial<GalleryItem>) => {
    setItems(prevItems => prevItems.map(item =>
      item.id === itemId ? { ...item, ...updates } : item
    ));
  }, []);
  
  const handleSelectItem = useCallback((itemId: number, options: { shiftKey: boolean, ctrlKey: boolean, metaKey: boolean }) => {
    const { shiftKey, ctrlKey, metaKey } = options;
    const isCtrlPressed = ctrlKey || metaKey;
    const newSelection = new Set(selectedItemIds);

    if (shiftKey && lastClickedId !== null) {
        const anchorIndex = filteredItems.findIndex(item => item.id === lastClickedId);
        const currentIndex = filteredItems.findIndex(item => item.id === itemId);
        if (anchorIndex !== -1 && currentIndex !== -1) {
            const start = Math.min(anchorIndex, currentIndex);
            const end = Math.max(anchorIndex, currentIndex);
            const rangeIds = filteredItems.slice(start, end + 1).map(item => item.id);
            if (!isCtrlPressed) newSelection.clear();
            rangeIds.forEach(id => newSelection.add(id));
        }
    } else if (isCtrlPressed) {
        if (newSelection.has(itemId)) newSelection.delete(itemId);
        else newSelection.add(itemId);
    } else {
        newSelection.clear();
        newSelection.add(itemId);
    }
    
    setLastClickedId(itemId);
    setSelectedItemIds(newSelection);
  }, [filteredItems, lastClickedId, selectedItemIds]);
  
  const handleDeselectAll = useCallback(() => {
    setSelectedItemIds(new Set());
    setLastClickedId(null);
  }, []);

  const handleAddToFolder = useCallback((itemIdsToAdd: number[], targetFolderId: string) => {
    setItems(prevItems => prevItems.map(item => {
      if (itemIdsToAdd.includes(item.id)) {
        return { ...item, folderIds: [...new Set([...item.folderIds, targetFolderId])] };
      }
      return item;
    }));
  }, []);
  
  const handleCreateFolder = useCallback((folderName: string): string => {
      const newFolderId = folderName.toLowerCase().replace(/\s+/g, '-');
      setFolders(prevFolders => {
          const newFolders = [...prevFolders];
          const customCategory = newFolders.find(c => c.id === 'custom-folders');
          if (customCategory && !customCategory.folders.some(f => f.id === newFolderId)) {
              customCategory.folders.push({ id: newFolderId, name: folderName, icon: FolderIcon });
          }
          return newFolders;
      });
      return newFolderId;
  }, []);
  
  const handleDeleteItems = (itemIds: number[]) => setItems(prev => prev.map(item => itemIds.includes(item.id) ? { ...item, folderIds: ['trash'] } : item));
  const handleCopyItems = (itemIds: number[]) => setClipboard({ type: 'copy', itemIds });
  const handleCutItems = (itemIds: number[]) => setClipboard({ type: 'cut', itemIds, folderId: selectedFolderId });

  const handlePaste = (targetFolderId: string) => {
      if (!clipboard?.itemIds) return;
      setItems(prev => prev.map(item => {
        if (clipboard.itemIds!.includes(item.id)) {
            const newFolderIds = new Set(item.folderIds);
            newFolderIds.add(targetFolderId);
            if (clipboard.type === 'cut' && clipboard.folderId && !['all', 'uncategorized', 'untagged'].includes(clipboard.folderId)) {
                newFolderIds.delete(clipboard.folderId);
            }
            return { ...item, folderIds: Array.from(newFolderIds) };
        }
        return item;
      }));
      if (clipboard.type === 'cut') setClipboard(null);
  };
  
  const handleContextMenu = useCallback((e: React.MouseEvent, context: ContextMenuContext) => {
      e.preventDefault(); e.stopPropagation(); setContextMenu(null);
      let options: ContextMenuOption[] = [];
      if (context.type === 'item') {
          const item = items.find(i => i.id === context.ids[0]);
          if (!item) return;
          options = [
              { label: 'Cut', action: () => handleCutItems(context.ids), icon: <CutIcon />, isHeader: true },
              { label: 'Copy', action: () => handleCopyItems(context.ids), icon: <CopyIcon />, isHeader: true },
              { label: 'Rename', action: () => setForceRenameItemId(context.ids[0]), icon: <RenameIcon />, isHeader: true, disabled: context.ids.length > 1 },
              { label: 'Delete', action: () => handleDeleteItems(context.ids), icon: <DeleteIcon />, isHeader: true },
              { isSeparator: true },
              { label: 'Open', action: () => window.open(item.src, '_blank'), icon: <OpenIcon /> },
              { label: 'Copy Image Address', action: () => navigator.clipboard.writeText(item.src), icon: <CopyAddressIcon /> },
              { label: 'Paste', action: () => handlePaste(selectedFolderId), icon: <PasteIcon />, disabled: !clipboard },
          ];
      } else if (context.type === 'folder') {
           options = [
              { label: 'New Folder', action: () => { handleCreateFolder("New Folder"); }, icon: <NewFolderIcon /> }, { isSeparator: true },
              { label: 'Paste', action: () => handlePaste(context.id), icon: <PasteIcon />, disabled: !clipboard?.itemIds }, { isSeparator: true },
              { label: 'Rename', action: () => {}, icon: <RenameIcon />, disabled: true },
              { label: 'Delete', action: () => {}, icon: <DeleteIcon />, disabled: true },
           ];
      } else if (context.type === 'pane') {
          options = [
            { label: 'Paste', action: () => handlePaste(selectedFolderId), icon: <PasteIcon />, disabled: !clipboard },
            { label: 'New Folder', action: () => { handleCreateFolder("New Folder"); }, icon: <NewFolderIcon /> },
          ];
      }
      setContextMenu({ x: e.clientX, y: e.clientY, options });
  }, [items, clipboard, selectedFolderId]);

  const handleSelectFolder = (folderId: string) => {
    setSelectedFolderId(folderId);
    setSearchTerm('');
    setActiveFilters(prev => ({...prev, folders: []}));
  };
  
  const handleOpenLightbox = (itemId: number) => setLightboxItemId(itemId);
  
  const allFolders: Folder[] = useMemo(() => folders.flatMap(cat => cat.folders), [folders]);
  
  const availableFilters = useMemo(() => ({
    tags: allTags,
    fileTypes: allFileTypes,
    folders: allFolders.filter(f => !['all', 'uncategorized', 'untagged', 'all-tags', 'trash'].includes(f.id)),
    colors: commonPaletteColors,
    maxDimensions: maxDimensions,
    commonSizes: commonSizes,
  }), [allTags, allFileTypes, allFolders, commonPaletteColors, maxDimensions, commonSizes]);

  const lightboxItems = useMemo(() => {
    if (selectedItemIds.size > 1) {
      return filteredItems.filter(item => selectedItemIds.has(item.id));
    }
    return filteredItems;
  }, [filteredItems, selectedItemIds]);

  return (
    <div className="bg-[#191A1D] h-screen w-screen text-slate-300 flex overflow-hidden font-sans text-sm" onClick={() => setContextMenu(null)}>
      {viewOptions.isLeftSidebarVisible && (
        <Sidebar 
          folders={folders} 
          selectedFolderId={selectedFolderId} 
          onSelectFolder={handleSelectFolder}
          onAddToFolder={handleAddToFolder}
          onContextMenu={handleContextMenu}
          onOpenFilterPanel={() => setIsSidebarFilterVisible(true)}
          isFilterActive={isFilterActive}
        />
      )}
      <main className="flex-1 min-w-0">
        <Gallery 
          items={filteredItems} 
          selectedItemIds={Array.from(selectedItemIds)} 
          onSelectItem={handleSelectItem} 
          onSearch={setSearchTerm}
          searchTerm={searchTerm}
          selectedFolderName={allFolders.find(f => f.id === selectedFolderId)?.name || 'Gallery'}
          displayMode={displayMode}
          onSetDisplayMode={setDisplayMode}
          thumbnailSize={thumbnailSize}
          onSetThumbnailSize={setThumbnailSize}
          onDeselectAll={handleDeselectAll}
          onContextMenu={handleContextMenu}
          isFilterBarVisible={isFilterBarVisible}
          onToggleFilterBar={() => setIsFilterBarVisible(prev => !prev)}
          activeFilters={activeFilters}
          onUpdateFilters={setActiveFilters}
          availableFilters={availableFilters}
          isFilterActive={isFilterActive}
          onOpenLightbox={handleOpenLightbox}
          initialFilters={initialFilters}
          allFolders={allFolders}
          // --- Pass new view props ---
          sortBy={sortBy}
          onSetSortBy={setSortBy}
          groupBy={groupBy}
          onSetGroupBy={setGroupBy}
          viewOptions={viewOptions}
          onSetViewOptions={setViewOptions}
        />
      </main>
      {viewOptions.isRightSidebarVisible && (
        <DetailsPanel 
          item={primarySelectedItem}
          selectedItems={selectedItems}
          onUpdateItem={handleUpdateItem} 
          allFolders={allFolders}
          allTags={allTags}
          onCreateFolder={handleCreateFolder}
          folderCategories={folders}
          forceRenameItemId={forceRenameItemId}
          onClearForceRename={() => setForceRenameItemId(null)}
        />
      )}
      {contextMenu && (
          <ContextMenu x={contextMenu.x} y={contextMenu.y} options={contextMenu.options} onClose={() => setContextMenu(null)} />
      )}
      {lightboxItemId && (
        <Lightbox items={lightboxItems} initialItemId={lightboxItemId} onClose={() => setLightboxItemId(null)} onUpdateItem={handleUpdateItem} />
      )}
      {isSidebarFilterVisible && (
        <SidebarFilterPanel
            isOpen={isSidebarFilterVisible}
            onClose={() => setIsSidebarFilterVisible(false)}
            activeFilters={activeFilters}
            onUpdateFilters={setActiveFilters}
            availableFilters={availableFilters}
            initialFilters={initialFilters}
        />
      )}
    </div>
  );
};

export default App;