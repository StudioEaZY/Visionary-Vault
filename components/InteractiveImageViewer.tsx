import React, { useState, useRef, useEffect, useCallback } from 'react';
import type { GalleryItem, Comment } from '../types';
import { CopyIcon, CropIcon, CommentIcon } from './Icons';

type Tool = 'pan' | 'select';

interface Rect { x: number; y: number; width: number; height: number; }

interface InteractiveImageViewerProps {
    item: GalleryItem;
    tool: Tool;
    onUpdateComments?: (comments: Comment[]) => void;
    enableZoom?: boolean;
    enableSelection?: boolean;
    fitContainer?: boolean;
}

const InteractiveImageViewer: React.FC<InteractiveImageViewerProps> = ({
    item, tool, onUpdateComments, enableZoom = false, enableSelection = false, fitContainer = true
}) => {
    const [scale, setScale] = useState(1);
    const [translate, setTranslate] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [startPos, setStartPos] = useState({ x: 0, y: 0 });
    const [selection, setSelection] = useState<Rect | null>(null);
    const [activeSelection, setActiveSelection] = useState<Rect | null>(null);
    const [minScale, setMinScale] = useState(1);

    const containerRef = useRef<HTMLDivElement>(null);
    const imageRef = useRef<HTMLImageElement>(null);

    const calculateAndSetInitialTransform = useCallback(() => {
        const container = containerRef.current;
        if (!container) return;

        const containerRect = container.getBoundingClientRect();
        if (containerRect.width === 0 || containerRect.height === 0) {
            return; // Container not rendered yet
        }

        let initialFitScale: number;
        
        const scaleX = containerRect.width / item.width;
        const scaleY = containerRect.height / item.height;
        
        if (fitContainer) {
            // For both lightbox and hover preview, we want the image to fit the container.
            // This might mean scaling up small images.
            initialFitScale = Math.min(scaleX, scaleY);
        } else {
            // When not fitting, it's a 1:1 view.
            initialFitScale = 1;
        }

        const initialX = (containerRect.width - (item.width * initialFitScale)) / 2;
        const initialY = (containerRect.height - (item.height * initialFitScale)) / 2;
        
        const minFitScale = Math.min(scaleX, scaleY);

        setScale(initialFitScale);
        setTranslate({ x: initialX, y: initialY });
        setMinScale(minFitScale);
        
        // Reset interaction states when transform is recalculated
        setIsDragging(false);
        setSelection(null);
        setActiveSelection(null);

    }, [item.id, item.width, item.height, fitContainer]);

    // Recalculate transform when the image item changes
    useEffect(() => {
        calculateAndSetInitialTransform();
    }, [calculateAndSetInitialTransform]);

    // Also, recalculate transform when the container's size changes.
    // This is crucial for components like HoverPreview where the container size might
    // update after the initial render.
    useEffect(() => {
        const containerElement = containerRef.current;
        if (!containerElement) return;

        const observer = new ResizeObserver(() => {
            calculateAndSetInitialTransform();
        });
        
        observer.observe(containerElement);

        return () => {
            observer.disconnect();
        };
    }, [calculateAndSetInitialTransform]);


    const getMousePos = (e: React.MouseEvent) => {
        if (!containerRef.current) return { x: 0, y: 0 };
        const rect = containerRef.current.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const handleWheel = (e: React.WheelEvent) => {
        if (!enableZoom || !containerRef.current) return;
        e.preventDefault();
        const { x: mouseX, y: mouseY } = getMousePos(e as unknown as React.MouseEvent);

        const scaleFactor = 1.1;
        const oldScale = scale;
        const newScale = e.deltaY < 0 ? oldScale * scaleFactor : oldScale / scaleFactor;
        
        const clampedScale = Math.max(minScale, Math.min(newScale, 10));

        // This formula calculates the new translation required to keep the point under the cursor stationary.
        const newTranslateX = mouseX - (mouseX - translate.x) * (clampedScale / oldScale);
        const newTranslateY = mouseY - (mouseY - translate.y) * (clampedScale / oldScale);
        
        setScale(clampedScale);
        setTranslate({ x: newTranslateX, y: newTranslateY });
    };

    const handleMouseDown = (e: React.MouseEvent) => {
        if (!containerRef.current || !imageRef.current) return;
        const pos = getMousePos(e);
        setStartPos(pos);
        setIsDragging(true);

        if (tool === 'select' && enableSelection) {
            setSelection({ x: pos.x, y: pos.y, width: 0, height: 0 });
            setActiveSelection(null);
        }
    };
    
    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging || !containerRef.current) return;
        const pos = getMousePos(e);

        if (tool === 'pan') {
            setTranslate(prev => ({ x: prev.x + e.movementX, y: prev.y + e.movementY }));
        } else if (tool === 'select' && selection && enableSelection) {
            setSelection({
                x: Math.min(startPos.x, pos.x),
                y: Math.min(startPos.y, pos.y),
                width: Math.abs(pos.x - startPos.x),
                height: Math.abs(pos.y - startPos.y),
            });
        }
    };

    const handleMouseUp = () => {
        setIsDragging(false);
        if (tool === 'select' && selection && (selection.width > 5 || selection.height > 5)) {
            setActiveSelection(selection);
        }
        setSelection(null);
    };

    const screenToImageRect = (rect: Rect): Rect => {
        const imgX = (rect.x - translate.x) / scale;
        const imgY = (rect.y - translate.y) / scale;
        const imgWidth = rect.width / scale;
        const imgHeight = rect.height / scale;
        return { x: imgX, y: imgY, width: imgWidth, height: imgHeight };
    };

    const imageToScreenRect = (rect: Rect): Rect => {
        const screenX = rect.x * scale + translate.x;
        const screenY = rect.y * scale + translate.y;
        const screenWidth = rect.width * scale;
        const screenHeight = rect.height * scale;
        return { x: screenX, y: screenY, width: screenWidth, height: screenHeight };
    };

    const handleComment = () => {
        if (!activeSelection || !onUpdateComments) return;
        const text = prompt("Enter your comment:");
        if (text) {
            const imgRect = screenToImageRect(activeSelection);
            const newComment: Comment = { id: Date.now().toString(), text, rect: imgRect };
            onUpdateComments([...item.comments, newComment]);
        }
        setActiveSelection(null);
    };

    const handleCopy = async () => {
        if (!activeSelection || !imageRef.current) return;
        const imgRect = screenToImageRect(activeSelection);

        const canvas = document.createElement('canvas');
        canvas.width = imgRect.width;
        canvas.height = imgRect.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        
        ctx.drawImage(imageRef.current, imgRect.x, imgRect.y, imgRect.width, imgRect.height, 0, 0, imgRect.width, imgRect.height);
        canvas.toBlob(async (blob) => {
            if (blob) {
                try {
                    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
                } catch (err) {
                    console.error('Failed to copy image:', err);
                }
            }
        });
        setActiveSelection(null);
    };
    
    const handleCrop = () => {
        if (!activeSelection || !containerRef.current) return;
        const containerRect = containerRef.current.getBoundingClientRect();

        const newFitScale = Math.min(
            containerRect.width / activeSelection.width,
            containerRect.height / activeSelection.height
        );
        const newScale = scale * newFitScale;
        
        const newTranslateX = (containerRect.width / 2) - (activeSelection.x + activeSelection.width / 2) * newFitScale;
        const newTranslateY = (containerRect.height / 2) - (activeSelection.y + activeSelection.height / 2) * newFitScale;
        
        setScale(newScale);
        setTranslate({ x: newTranslateX, y: newTranslateY });
        setActiveSelection(null);
    };
    
    const cursor = tool === 'pan' ? (isDragging ? 'grabbing' : 'grab') : 'crosshair';

    return (
        <div
            ref={containerRef}
            className="w-full h-full overflow-hidden touch-none relative select-none"
            style={{ cursor }}
            onWheel={handleWheel}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
        >
            <div
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
                    transformOrigin: 'top left',
                    transition: isDragging ? 'none' : 'transform 0.1s ease-out'
                }}
                onClick={e => e.stopPropagation()}
            >
                <img
                    ref={imageRef}
                    key={item.id}
                    src={item.src}
                    alt={item.title}
                    className="max-w-none max-h-none block"
                    style={{ width: item.width, height: item.height }}
                    draggable="false"
                />
            </div>

            {/* SVG Overlay for selections and comments */}
            <svg className="absolute top-0 left-0 w-full h-full pointer-events-none z-10">
                {/* Current selection */}
                {selection && (
                    <rect x={selection.x} y={selection.y} width={selection.width} height={selection.height} className="fill-blue-500/20 stroke-blue-400 stroke-2" />
                )}
                {/* Existing comments */}
                {item.comments.map(comment => {
                    const rect = imageToScreenRect(comment.rect);
                    return <rect key={comment.id} x={rect.x} y={rect.y} width={rect.width} height={rect.height} className="fill-yellow-500/30 stroke-yellow-400 stroke-2 stroke-dashed" />
                })}
            </svg>
            
            {/* Context menu for active selection */}
            {activeSelection && onUpdateComments && (
                <div
                    className="absolute flex items-center gap-1 p-1 rounded-md bg-slate-900/80 border border-slate-700 z-20"
                    style={{ left: activeSelection.x + activeSelection.width + 5, top: activeSelection.y }}
                >
                    <button title="Comment" onClick={handleComment} className="p-1.5 hover:bg-slate-700 rounded"><CommentIcon className="w-4 h-4 text-white" /></button>
                    <button title="Copy Section" onClick={handleCopy} className="p-1.5 hover:bg-slate-700 rounded"><CopyIcon className="w-4 h-4 text-white" /></button>
                    <button title="Crop" onClick={handleCrop} className="p-1.5 hover:bg-slate-700 rounded"><CropIcon className="w-4 h-4 text-white" /></button>
                </div>
            )}
        </div>
    );
};

export default InteractiveImageViewer;