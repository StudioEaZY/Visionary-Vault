import React, { useState, useEffect, useMemo } from 'react';

type SelectableItem = { id: string; name: string };

interface ItemSelectorModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    itemType: string;
    allItems: SelectableItem[];
    selectedItems: SelectableItem[];
    suggestions?: SelectableItem[];
    onApply: (selected: SelectableItem[]) => void;
    allowCreation: boolean;
}

const ItemSelectorModal: React.FC<ItemSelectorModalProps> = ({
    isOpen, onClose, title, itemType, allItems, selectedItems, suggestions = [], onApply, allowCreation
}) => {
    const [currentSelection, setCurrentSelection] = useState<Map<string, SelectableItem>>(new Map());
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        if (isOpen) {
            setCurrentSelection(new Map(selectedItems.map(item => [item.id, item])));
        }
    }, [isOpen, selectedItems]);

    const filteredItems = useMemo(() => {
        if (!searchTerm) return allItems;
        return allItems.filter(item => item.name.toLowerCase().includes(searchTerm.toLowerCase()));
    }, [searchTerm, allItems]);
    
    const suggestionItems = useMemo(() => {
       return suggestions.filter(s => allItems.some(i => i.id === s.id));
    }, [suggestions, allItems]);

    const handleToggleItem = (item: SelectableItem) => {
        const newSelection = new Map(currentSelection);
        if (newSelection.has(item.id)) {
            newSelection.delete(item.id);
        } else {
            newSelection.set(item.id, item);
        }
        setCurrentSelection(newSelection);
    };

    const handleCreateAndSelect = () => {
        if (!searchTerm || !allowCreation) return;
        const newItem = { id: searchTerm.toLowerCase().replace(/\s+/g, '-'), name: searchTerm };
        if (!allItems.some(item => item.name.toLowerCase() === newItem.name.toLowerCase())) {
            handleToggleItem(newItem);
            setSearchTerm('');
        }
    };
    
    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') handleCreateAndSelect();
    };

    if (!isOpen) return null;

    const isNewItem = allowCreation && searchTerm && !allItems.some(item => item.name.toLowerCase() === searchTerm.toLowerCase());

    return (
        <div className="absolute inset-0 bg-black/60 flex items-center justify-center z-10" onClick={onClose}>
            <div className="bg-[#3a3f4b] rounded-lg shadow-xl p-6 w-full max-w-sm flex flex-col max-h-[80vh]" onClick={e => e.stopPropagation()}>
                <h3 className="text-lg font-bold text-white mb-4 flex-shrink-0">{title}</h3>
                <div className="relative mb-4 flex-shrink-0">
                    <input
                        type="text"
                        placeholder={`Search or create ${itemType.toLowerCase()}...`}
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        onKeyDown={handleKeyDown}
                        className="w-full bg-[#1e2025] border border-slate-600 rounded-md py-2 pl-4 pr-2 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                </div>
                
                <div className="flex-grow overflow-y-auto space-y-4 pr-1">
                    {/* Suggestions */}
                    {suggestionItems.length > 0 && !searchTerm && (
                        <div>
                           <h4 className="text-xs font-bold text-slate-400 mb-2">Suggestions</h4>
                           <div className="flex flex-wrap gap-2">
                               {suggestionItems.map(item => (
                                    <button key={item.id} onClick={() => handleToggleItem(item)} className={`text-xs px-2 py-1 rounded-md transition-colors ${currentSelection.has(item.id) ? 'bg-blue-600 text-white' : 'bg-[#292c33] hover:bg-slate-600'}`}>
                                        {currentSelection.has(item.id) ? '✓ ' : '+ '}{item.name}
                                    </button>
                               ))}
                           </div>
                        </div>
                    )}

                    {/* All Items */}
                    <div>
                         <h4 className="text-xs font-bold text-slate-400 mb-2">All {itemType}s</h4>
                         <div className="flex flex-wrap gap-2">
                            {isNewItem && (
                                <button onClick={handleCreateAndSelect} className="text-xs px-2 py-1 rounded-md text-green-300 bg-green-900/50 hover:bg-green-800/50">
                                    + Create "{searchTerm}"
                                </button>
                            )}
                            {filteredItems.map(item => (
                                <button key={item.id} onClick={() => handleToggleItem(item)} className={`text-xs px-2 py-1 rounded-md transition-colors ${currentSelection.has(item.id) ? 'bg-blue-600 text-white' : 'bg-[#292c33] hover:bg-slate-600'}`}>
                                    {item.name}
                                </button>
                            ))}
                         </div>
                    </div>
                </div>

                <div className="flex-shrink-0 pt-4 mt-4 border-t border-slate-600">
                     <div className="h-16 overflow-y-auto mb-4">
                        <p className="text-xs text-slate-400 mb-2">Selected:</p>
                        <div className="flex flex-wrap gap-2">
{/* Fix: Explicitly type `item` as `SelectableItem` to help TypeScript inference. */}
                            {Array.from(currentSelection.values()).map((item: SelectableItem) => (
                                <span key={item.id} className="bg-[#3a3f4b] text-slate-200 text-xs px-2 py-1 rounded-md flex items-center">
                                    {item.name}
                                    <button onClick={() => handleToggleItem(item)} className="ml-1.5 text-slate-400 hover:text-white">&times;</button>
                                </span>
                            ))}
                        </div>
                    </div>
                    <button onClick={() => { onApply(Array.from(currentSelection.values())); onClose(); }} className="w-full bg-blue-600 text-white font-semibold py-2 rounded-md hover:bg-blue-500">
                        Apply ({currentSelection.size})
                    </button>
                    <button onClick={onClose} className="w-full text-slate-400 text-sm py-2 mt-2 hover:text-white">Cancel</button>
                </div>
            </div>
        </div>
    );
};

export default ItemSelectorModal;