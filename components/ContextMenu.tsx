import React, { useRef, useEffect, useState, useMemo } from 'react';
import type { ContextMenuOption } from '../types';
import { SearchIcon } from './Icons';

interface ContextMenuProps {
    x: number;
    y: number;
    options: ContextMenuOption[];
    onClose: () => void;
}

// FIX: Define a type for action options and a type guard function
// to help TypeScript correctly narrow down the union type.
type ActionOption = Extract<ContextMenuOption, { isSeparator?: false | undefined }>;
const isActionOption = (opt: ContextMenuOption): opt is ActionOption => !opt.isSeparator;


const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, options, onClose }) => {
    const menuRef = useRef<HTMLDivElement>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [showSearch, setShowSearch] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);

    // Close on outside click
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
                onClose();
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [onClose]);

    // Handle keyboard input for search
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            } else if (/^[a-zA-Z0-9]$/.test(e.key) && !showSearch) {
                setShowSearch(true);
                setSearchTerm(e.key);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [showSearch, onClose]);

    useEffect(() => {
        if (showSearch && searchInputRef.current) {
            searchInputRef.current.focus();
        }
    }, [showSearch]);

    const { headerOptions, mainOptions } = useMemo(() => {
        // FIX: Using the `isActionOption` type guard ensures TypeScript knows
        // that `headers` only contains action items, resolving property access errors.
        const headers = options.filter(isActionOption).filter(opt => opt.isHeader);
        const mains = options.filter(opt => {
            if (isActionOption(opt)) {
                return !opt.isHeader;
            }
            return true; // It's a separator
        });
        return { headerOptions: headers, mainOptions: mains };
    }, [options]);
    
    const filteredMainOptions = useMemo(() => {
      if (!searchTerm) return mainOptions;
      // FIX: Use the type guard to safely access `opt.label`.
      return mainOptions.filter(opt => {
        if (!isActionOption(opt)) return false; // Don't show separators in search results
        return opt.label.toLowerCase().includes(searchTerm.toLowerCase());
      });
    }, [searchTerm, mainOptions]);


    const [position, setPosition] = useState({ top: y, left: x });

    useEffect(() => {
        if (menuRef.current) {
            const menuRect = menuRef.current.getBoundingClientRect();
            let newX = x;
            let newY = y;
            if (y + menuRect.height > window.innerHeight) {
                newY = y - menuRect.height;
            }
            if (x + menuRect.width > window.innerWidth) {
                newX = x - menuRect.width;
            }
            setPosition({ top: Math.max(0, newY), left: Math.max(0, newX) });
        }
    }, [x, y, filteredMainOptions, showSearch]);


    return (
        <div
            ref={menuRef}
            style={position}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            className="fixed bg-[#1F2024]/80 backdrop-blur-xl border border-white/10 rounded-lg shadow-2xl w-64 z-50 text-sm animate-fade-in text-slate-200 flex flex-col"
        >
            {headerOptions.length > 0 && (
                <div className="flex items-center justify-around px-2 py-2 border-b border-white/5">
                    {/* FIX: `headerOptions` is now correctly typed, so properties can be accessed safely. */}
                    {headerOptions.map(option => (
                        <button
                            key={option.label}
                            onClick={() => { option.action(); onClose(); }}
                            disabled={option.disabled}
                            title={option.label}
                            className="flex-1 flex flex-col items-center justify-center p-1 rounded-md text-slate-300 hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent"
                        >
                            {option.icon}
                            <span className="text-xs mt-1">{option.label}</span>
                        </button>
                    ))}
                </div>
            )}
            
            {showSearch && (
                 <div className="relative px-2 pb-2">
                    <input
                        ref={searchInputRef}
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="Search options..."
                        className="w-full bg-black/20 border border-white/10 rounded-md py-1 pl-8 pr-2 text-xs focus:outline-none focus:ring-1 focus:ring-[var(--accent-color)]"
                    />
                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">
                      <SearchIcon className="w-4 h-4" />
                    </div>
                </div>
            )}

            <ul className="py-1.5 max-h-[60vh] overflow-y-auto">
                {filteredMainOptions.map((option, index) => {
                    // FIX: Checking `isActionOption` correctly narrows the type for safe property access.
                    if (!isActionOption(option)) {
                        return <li key={`sep-${index}`} className="h-px bg-white/5 my-1 mx-2" />;
                    }
                    return (
                        <li key={option.label}>
                            <button
                                onClick={() => { option.action(); onClose(); }}
                                disabled={option.disabled}
                                className="w-full text-left px-3 py-1.5 flex items-center gap-3 text-slate-200 hover:bg-[var(--accent-color)] hover:text-[var(--accent-text-color)] font-medium rounded-md mx-1 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                            >
                                <span className="w-4">{option.icon}</span>
                                <span className="flex-1">{option.label}</span>
                                {option.shortcut && <span className="text-xs text-slate-400">{option.shortcut}</span>}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};

export default ContextMenu;