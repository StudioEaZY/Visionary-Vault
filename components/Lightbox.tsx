import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { GalleryItem, Comment } from '../types';
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, PanIcon, SelectIcon, CopyIcon, CropIcon, CommentIcon } from './Icons';
import InteractiveImageViewer from './InteractiveImageViewer';

interface LightboxProps {
    items: GalleryItem[];
    initialItemId: number;
    onClose: () => void;
    onUpdateItem: (itemId: number, updates: Partial<GalleryItem>) => void;
}

type Tool = 'pan' | 'select';

const Lightbox: React.FC<LightboxProps> = ({ items, initialItemId, onClose, onUpdateItem }) => {
    const [activeItemId, setActiveItemId] = useState(initialItemId);
    const [isClosing, setIsClosing] = useState(false);
    const [tool, setTool] = useState<Tool>('pan');

    const { currentItem, currentIndex } = useMemo(() => {
        const index = items.findIndex(item => item.id === activeItemId);
        if (index === -1) {
            return { currentItem: null, currentIndex: -1 };
        }
        return { currentItem: items[index], currentIndex: index };
    }, [items, activeItemId]);
    
    const handleClose = useCallback(() => {
        setIsClosing(true);
        setTimeout(onClose, 200); 
    }, [onClose]);

    const handleNext = useCallback(() => {
        if (!currentItem || items.length < 2) return;
        setTool('pan');
        const nextIndex = (currentIndex + 1) % items.length;
        setActiveItemId(items[nextIndex].id);
    }, [currentItem, items, currentIndex]);

    const handlePrev = useCallback(() => {
        if (!currentItem || items.length < 2) return;
        setTool('pan');
        const prevIndex = (currentIndex - 1 + items.length) % items.length;
        setActiveItemId(items[prevIndex].id);
    }, [currentItem, items, currentIndex]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') handleClose();
            if (e.key === 'ArrowRight') handleNext();
            if (e.key === 'ArrowLeft') handlePrev();
            if (e.key === 'v') setTool('pan');
            if (e.key === 's') setTool('select');
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleClose, handleNext, handlePrev]);
    
    useEffect(() => {
        if (!currentItem) handleClose();
    }, [currentItem, handleClose]);
    
    const handleUpdateComments = (newComments: Comment[]) => {
        if (currentItem) {
            onUpdateItem(currentItem.id, { comments: newComments });
        }
    };

    if (!currentItem) return null;
    
    const fadeClass = isClosing ? 'opacity-0' : 'opacity-100';

    return (
        <div 
            className={`fixed inset-0 bg-black/80 z-50 flex flex-col items-center justify-center transition-opacity duration-200 ${fadeClass} backdrop-blur-sm cursor-default`}
            onClick={handleClose}
        >
            <header 
                className={`absolute top-0 left-0 right-0 h-16 bg-gradient-to-b from-black/50 to-transparent flex items-center justify-between p-4 transition-opacity duration-200 ${fadeClass}`}
                onClick={e => e.stopPropagation()}
            >
                <div>
                    <h3 className="text-white font-bold text-lg">{currentItem.title}</h3>
                    <p className="text-slate-300 text-sm">{currentIndex + 1} of {items.length}</p>
                </div>
                <button onClick={handleClose} className="p-2 text-white/70 hover:text-white rounded-full bg-black/20 hover:bg-black/40 cursor-pointer" aria-label="Close">
                    <CloseIcon className="w-6 h-6" />
                </button>
            </header>

            <div className="relative w-full h-full flex items-center justify-center">
                {items.length > 1 && (
                    <>
                    <button onClick={(e) => { e.stopPropagation(); handlePrev(); }} className={`absolute left-4 top-1/2 -translate-y-1/2 p-3 text-white/70 hover:text-white rounded-full bg-black/20 hover:bg-black/40 z-10 transition-opacity duration-200 ${fadeClass} cursor-pointer`} aria-label="Previous image">
                        <ChevronLeftIcon className="w-8 h-8" />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleNext(); }} className={`absolute right-4 top-1/2 -translate-y-1/2 p-3 text-white/70 hover:text-white rounded-full bg-black/20 hover:bg-black/40 z-10 transition-opacity duration-200 ${fadeClass} cursor-pointer`} aria-label="Next image">
                        <ChevronRightIcon className="w-8 h-8" />
                    </button>
                    </>
                )}
                
                <InteractiveImageViewer
                    item={currentItem}
                    tool={tool}
                    onUpdateComments={handleUpdateComments}
                    enableZoom
                    enableSelection
                    fitContainer={true}
                />
            </div>
            
            <footer 
                className={`absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t from-black/50 to-transparent flex items-center justify-center p-4 transition-opacity duration-200 ${fadeClass}`}
                onClick={e => e.stopPropagation()}
            >
                <div className="flex items-center gap-2 p-1 rounded-lg bg-black/30 backdrop-blur-sm border border-slate-700/50">
                   <button title="Pan (V)" onClick={() => setTool('pan')} className={`p-2 rounded-md ${tool === 'pan' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-700'} cursor-pointer`}>
                       <PanIcon className="w-5 h-5" />
                   </button>
                   <button title="Select (S)" onClick={() => setTool('select')} className={`p-2 rounded-md ${tool === 'select' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-700'} cursor-pointer`}>
                       <SelectIcon className="w-5 h-5" />
                   </button>
                   {/* Add more tools like zoom controls here if needed */}
                </div>
            </footer>
        </div>
    );
};

export default Lightbox;