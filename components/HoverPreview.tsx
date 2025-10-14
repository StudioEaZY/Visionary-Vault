import React, { useState, useEffect } from 'react';
import type { GalleryItem } from '../types';
import InteractiveImageViewer from './InteractiveImageViewer';

interface HoverPreviewProps {
    item: GalleryItem;
    targetRect: DOMRect;
    onMouseEnter: () => void;
    onMouseLeave: () => void;
}

const PREVIEW_WIDTH = 320; // 20rem
const PREVIEW_MARGIN = 16; // 1rem

const HoverPreview: React.FC<HoverPreviewProps> = ({ item, targetRect, onMouseEnter, onMouseLeave }) => {
    const [position, setPosition] = useState({ top: -9999, left: -9999 });
    const [size, setSize] = useState({ width: PREVIEW_WIDTH, height: PREVIEW_WIDTH });

    useEffect(() => {
        const aspectRatio = item.width / item.height;
        const previewHeight = PREVIEW_WIDTH / aspectRatio;
        setSize({ width: PREVIEW_WIDTH, height: previewHeight });

        let left = targetRect.right + PREVIEW_MARGIN;
        if (left + PREVIEW_WIDTH > window.innerWidth) {
            left = targetRect.left - PREVIEW_WIDTH - PREVIEW_MARGIN;
        }

        let top = targetRect.top + (targetRect.height / 2) - (previewHeight / 2);
        if (top < PREVIEW_MARGIN) {
            top = PREVIEW_MARGIN;
        } else if (top + previewHeight > window.innerHeight - PREVIEW_MARGIN) {
            top = window.innerHeight - previewHeight - PREVIEW_MARGIN;
        }

        setPosition({ top, left });
    }, [item, targetRect]);

    return (
        <div
            style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: `${size.width}px`,
                height: `${size.height}px`,
            }}
            className="z-50 p-1 bg-[#1e2025] border border-slate-700 rounded-lg shadow-2xl animate-fade-in pointer-events-auto overflow-hidden"
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <InteractiveImageViewer 
                item={item} 
                tool="pan"
                enableZoom
                enableSelection={false}
                fitContainer={true}
            />
        </div>
    );
};

export default HoverPreview;