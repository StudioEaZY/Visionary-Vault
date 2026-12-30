import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface SoulReleaseEffectProps {
  colors: string[];
  count: number;
  onComplete: () => void;
}

class SoulOrb {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;

  constructor(w: number, h: number, colors: string[]) {
    this.x = w / 2 + (Math.random() - 0.5) * 200;
    this.y = h + 50;
    this.vx = (Math.random() - 0.5) * 2;
    this.vy = -Math.random() * 5 - 5;
    this.size = Math.random() * 8 + 4;
    this.color =
      colors.length > 0 ? colors[Math.floor(Math.random() * colors.length)] : '#ffffff';
    this.alpha = 1;
    this.maxLife = 100 + Math.random() * 50;
    this.life = this.maxLife;
  }

  update() {
    this.x += this.vx + Math.sin(this.life * 0.1) * 0.5;
    this.y += this.vy;
    this.alpha = Math.max(0, this.life / this.maxLife);
    this.life -= 1;
  }

  draw(ctx: CanvasRenderingContext2D) {
    ctx.globalAlpha = this.alpha;
    ctx.fillStyle = this.color;
    ctx.shadowBlur = 15;
    ctx.shadowColor = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = this.alpha * 0.8;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}

export const SoulReleaseEffect: React.FC<SoulReleaseEffectProps> = ({
  colors,
  count,
  onComplete,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const total = Math.min(count * 10, 150);
    const souls: SoulOrb[] = Array.from(
      { length: total },
      () => new SoulOrb(canvas.width, canvas.height, colors),
    );
    let raf = 0;

    const animate = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'lighter';

      let alive = false;
      for (let i = souls.length - 1; i >= 0; i -= 1) {
        const s = souls[i];
        s.update();
        s.draw(ctx);
        if (s.life > 0) alive = true;
      }
      if (alive) {
        raf = requestAnimationFrame(animate);
      } else {
        onComplete();
      }
    };

    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, [colors, count, onComplete]);

  return createPortal(
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: 1200,
      }}
    />,
    document.body,
  );
};
