import React, { useState } from 'react';
import type { FolderCategory } from '../types';
import { AppIcon, FilterIcon } from './Icons';

interface SidebarProps {
  folders: FolderCategory[];
  selectedFolderId: string;
  onSelectFolder: (id: string) => void;
  onAddToFolder: (itemIds: number[], folderId: string) => void;
  onContextMenu: (e: React.MouseEvent, context: { type: 'folder', id: string }) => void;
  onOpenFilterPanel: () => void;
  isFilterActive: boolean;
}

const Sidebar: React.FC<SidebarProps> = ({ folders, selectedFolderId, onSelectFolder, onAddToFolder, onContextMenu, onOpenFilterPanel, isFilterActive }) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
      'inspiration': false,
      'design-assets': false,
      'tutorials': false,
  });
  const [draggedOverFolderId, setDraggedOverFolderId] = useState<string | null>(null);

  const toggleCollapse = (id: string) => setCollapsed(prev => ({ ...prev, [id]: !prev[id] }));

  const handleDrop = (e: React.DragEvent<HTMLButtonElement>, folderId: string) => {
    e.preventDefault();
    try {
        const data = e.dataTransfer.getData('application/json');
        if (data) {
            const itemIds = JSON.parse(data) as number[];
            if (itemIds && itemIds.length > 0) onAddToFolder(itemIds, folderId);
        }
    } catch (err) {
        console.error("Failed to parse dropped data", err);
    }
    setDraggedOverFolderId(null);
  };

  return (
    <aside className="w-60 bg-[#1F2024] flex-shrink-0 flex flex-col p-2 space-y-2">
      <div className="flex items-center p-2 space-x-2.5">
        <AppIcon className="w-7 h-7" />
        <span className="font-bold text-base text-slate-100">Visionary Vault</span>
      </div>
      <nav className="flex-1 overflow-y-auto space-y-2 pr-1">
        {folders.map((category) => (
          <div key={category.id}>
            {category.name && (
              <h2 
                onClick={() => category.collapsible && toggleCollapse(category.id)} 
                className={`text-xs font-bold text-slate-500 px-2 py-1 my-1 flex items-center ${category.collapsible ? 'cursor-pointer' : ''}`}
              >
                 {category.collapsible && (
                   <svg className={`w-4 h-4 mr-1 text-slate-600 transition-transform ${collapsed[category.id] ? '-rotate-90' : 'rotate-0'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
                 )}
                {category.name}
              </h2>
            )}
            <ul className="space-y-0.5">
                {(!category.collapsible || !collapsed[category.id]) && category.folders.map((folder) => {
                    const isSelected = selectedFolderId === folder.id;
                    return (
                        <li key={folder.id}>
                            <button
                            onClick={() => onSelectFolder(folder.id)}
                            onContextMenu={(e) => onContextMenu(e, { type: 'folder', id: folder.id })}
                            onDragOver={(e) => e.preventDefault()}
                            onDragEnter={() => setDraggedOverFolderId(folder.id)}
                            onDragLeave={() => setDraggedOverFolderId(null)}
                            onDrop={(e) => handleDrop(e, folder.id)}
                            className={`w-full text-left flex items-center px-2.5 py-1.5 rounded-lg transition-all duration-150 relative ${
                                isSelected ? 'bg-gradient-to-r from-white/10 to-transparent text-white font-semibold' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                            } ${
                                draggedOverFolderId === folder.id ? 'bg-yellow-500/20' : ''
                            }`}
                            >
                            {isSelected && <div className="absolute left-0 top-1 bottom-1 w-1 bg-[var(--accent-color)] rounded-r-full"></div>}
                            <folder.icon className={`w-4 h-4 mr-2.5 ${isSelected ? 'text-[var(--accent-color)]' : 'text-slate-500'}`} />
                            <span className="flex-1 text-sm">{folder.name}</span>
                            {folder.count && <span className="text-xs text-slate-500">{folder.count}</span>}
                            </button>
                        </li>
                    )
                })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex-shrink-0 p-2 border-t border-white/5">
        <button onClick={onOpenFilterPanel} className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-sm transition-colors ${isFilterActive ? 'text-[var(--accent-color)] font-semibold' : 'text-slate-400 hover:text-white'}`}>
           <FilterIcon className="w-4 h-4" />
            Filter
            {isFilterActive && <span className="w-2 h-2 ml-auto rounded-full bg-[var(--accent-color)]"></span>}
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
