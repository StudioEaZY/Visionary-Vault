import React, { useRef, useEffect, useState } from 'react';

interface ImageColorPickerProps {
    imageUrl: string;
    onColorSelect: (color: string) => void;
}

const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map(x => {
    const hex = x.toString(16);
    return hex.length === 1 ? '0' + hex : hex;
}).join('');

const ImageColorPicker: React.FC<ImageColorPickerProps> = ({ imageUrl, onColorSelect }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [hoverData, setHoverData] = useState<{ color: string, x: number, y: number } | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const container = containerRef.current;
        const context = canvas?.getContext('2d');
        if (!canvas || !container || !context) return;

        let img: HTMLImageElement | null = null;
        
        const drawImage = () => {
            if (!img || !context || !canvas) return;

            const canvasWidth = canvas.width;
            const canvasHeight = canvas.height;
            const imgAspectRatio = img.width / img.height;
            const canvasAspectRatio = canvasWidth / canvasHeight;
            
            let renderWidth, renderHeight, x, y;

            if (imgAspectRatio > canvasAspectRatio) {
                renderWidth = canvasWidth;
                renderHeight = renderWidth / imgAspectRatio;
                x = 0;
                y = (canvasHeight - renderHeight) / 2;
            } else {
                renderHeight = canvasHeight;
                renderWidth = renderHeight * imgAspectRatio;
                y = 0;
                x = (canvasWidth - renderWidth) / 2;
            }

            context.clearRect(0, 0, canvasWidth, canvasHeight);
            context.drawImage(img, x, y, renderWidth, renderHeight);
        };
        
        const resizeObserver = new ResizeObserver(entries => {
            if (!entries || entries.length === 0) return;
            const { width, height } = entries[0].contentRect;
            canvas.width = width;
            canvas.height = height;
            drawImage();
        });
        resizeObserver.observe(container);
        
        const currentImg = new Image();
        currentImg.crossOrigin = 'Anonymous';
        currentImg.src = imageUrl;
        currentImg.onload = () => {
            img = currentImg;
            drawImage();
        };
        currentImg.onerror = () => {
            console.error("Failed to load image for color picker.");
        };

        return () => {
            resizeObserver.disconnect();
            img = null;
        };
    }, [imageUrl]);

    const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext('2d', { willReadFrequently: true });
        if (!canvas || !context) return;

        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        try {
            const pixel = context.getImageData(x, y, 1, 1).data;
            if (pixel[3] === 0) { // transparent pixel
                setHoverData(null);
                return;
            }
            const color = rgbToHex(pixel[0], pixel[1], pixel[2]);
            setHoverData({ color, x, y });
        } catch (error) {
            // This can happen if the mouse moves off the drawn image onto a blank part of the canvas
            setHoverData(null);
        }
    };
    
    const handleClick = () => {
        if (hoverData) {
            onColorSelect(hoverData.color);
        }
    };

    return (
        <div className="space-y-3 h-full flex flex-col">
            <div ref={containerRef} className="relative flex-grow min-h-0">
                <canvas
                    ref={canvasRef}
                    className="rounded-md cursor-crosshair absolute top-0 left-0 w-full h-full"
                    onMouseMove={handleMouseMove}
                    onMouseLeave={() => setHoverData(null)}
                    onClick={handleClick}
                />
                 {hoverData && (
                    <div 
                        className="absolute w-6 h-6 rounded-full border-2 border-white pointer-events-none ring-1 ring-black/50"
                        style={{ 
                            left: hoverData.x, 
                            top: hoverData.y, 
                            transform: 'translate(-50%, -50%)',
                            backgroundColor: hoverData.color,
                        }} 
                    />
                )}
            </div>
            <div className="flex items-center gap-2 bg-black/20 p-2 rounded-md h-12 flex-shrink-0">
                <div 
                    className="w-8 h-8 rounded-full border-2 border-white/20 flex-shrink-0" 
                    style={{ backgroundColor: hoverData?.color || 'transparent' }} 
                />
                <div className="font-mono text-sm text-slate-300">
                    {hoverData?.color.toUpperCase() || 'Hover over image'}
                </div>
            </div>
        </div>
    );
};

export default ImageColorPicker;