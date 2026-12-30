import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SuckItem } from './trashFxStore';

interface BlackHoleSuckEffectProps {
  items: SuckItem[];
  startPos: { x: number; y: number };
  targetPos: { x: number; y: number };
  onComplete: () => void;
}

export const BlackHoleSuckEffect: React.FC<BlackHoleSuckEffectProps> = ({
  items,
  startPos,
  targetPos,
  onComplete,
}) => {
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsAnimating(true));
    const timer = window.setTimeout(onComplete, 600);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [onComplete]);

  const displayItems = items.slice(0, 5);
  const randomOffsets = displayItems.map(() => ({
    x: (Math.random() - 0.5) * 40,
    y: (Math.random() - 0.5) * 40,
  }));

  return createPortal(
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 9999,
        overflow: 'hidden',
      }}
    >
      {displayItems.map((item, index) => {
        const offset = randomOffsets[index];
        const delay = index * 50;
        const left = startPos.x + offset.x;
        const top = startPos.y + offset.y;
        return (
          <div
            key={`${item.id}-${index}`}
            style={{
              position: 'absolute',
              width: 48,
              height: 48,
              left,
              top,
              borderRadius: 6,
              backgroundColor: 'var(--theme-thumbnail-bg, #1f2937)',
              border: '1px solid rgba(255,255,255,0.2)',
              boxShadow: '0 25px 50px -12px rgba(0,0,0,0.45)',
              overflow: 'hidden',
              transformOrigin: 'center',
              transition: `all 0.6s cubic-bezier(0.16, 1, 0.3, 1) ${delay}ms`,
              transform: isAnimating
                ? `translate(${targetPos.x - left}px, ${targetPos.y - top}px) scale(0.1) rotate(720deg)`
                : 'translate(0, 0) scale(1) rotate(0deg)',
              opacity: isAnimating ? 0 : 1,
            }}
          >
            <img
              src={item.src}
              alt=""
              draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          </div>
        );
      })}
    </div>,
    document.body,
  );
};
