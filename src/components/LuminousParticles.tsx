import React, { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  glow: string;
  alpha: number;
  phase: number;
  speed: number;
}

const NEON_PALETTE: Array<{ color: string; glow: string; weight: number }> = [
  { color: '#39ff14', glow: 'rgba(57, 255, 20, 0.85)', weight: 32 }, // Ultra Neon Green
  { color: '#ccff00', glow: 'rgba(204, 255, 0, 0.85)', weight: 22 }, // Acid Lime Lumen
  { color: '#00f5ff', glow: 'rgba(0, 245, 255, 0.82)', weight: 20 }, // Electric Cyan
  { color: '#00ffa6', glow: 'rgba(0, 255, 166, 0.8)', weight: 10 },  // Emerald Pulse
  { color: '#ffd166', glow: 'rgba(255, 209, 102, 0.8)', weight: 8 }, // Luminous Gold
  { color: '#e879f9', glow: 'rgba(232, 121, 249, 0.78)', weight: 8 }, // Neon Magenta
];

function pickNeonColor(): { color: string; glow: string } {
  let r = Math.random() * 100;
  for (const item of NEON_PALETTE) {
    r -= item.weight;
    if (r <= 0) return { color: item.color, glow: item.glow };
  }
  return NEON_PALETTE[0];
}

export const LuminousParticles: React.FC = React.memo(() => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles: Particle[] = [];
    let isHidden = document.hidden;

    const init = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const isMobile = width < 768;
      const count = isMobile ? 30 : 62;
      particles = Array.from({ length: count }, () => {
        const swatch = pickNeonColor();
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * (isMobile ? 0.22 : 0.34),
          vy: -(0.08 + Math.random() * (isMobile ? 0.24 : 0.36)),
          radius: 1.1 + Math.random() * 2.1,
          color: swatch.color,
          glow: swatch.glow,
          alpha: 0.32 + Math.random() * 0.58,
          phase: Math.random() * Math.PI * 2,
          speed: 0.015 + Math.random() * 0.025,
        };
      });
    };

    init();

    const onResize = () => init();
    const onVisibility = () => {
      isHidden = document.hidden;
    };
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);

    let lastFrame = 0;
    const render = (ts: number) => {
      animId = window.requestAnimationFrame(render);
      if (isHidden) return;
      // Smooth 30-45fps cap to stay feather-light on mobile GPU alongside Google Maps
      if (ts - lastFrame < 26) return;
      lastFrame = ts;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.phase += p.speed;

        if (p.y < -12) {
          p.y = height + 12;
          p.x = Math.random() * width;
        }
        if (p.x < -12) p.x = width + 12;
        if (p.x > width + 12) p.x = -12;

        const twinkle = 0.52 + 0.48 * Math.sin(p.phase);
        const a = Math.max(0.14, Math.min(0.95, p.alpha * twinkle));

        // Soft luminous outer aura
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius * 5.2);
        grad.addColorStop(0, p.glow);
        grad.addColorStop(0.35, p.color);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.globalAlpha = a * 0.62;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 5.2, 0, Math.PI * 2);
        ctx.fill();

        // Bright luminescent core
        ctx.globalAlpha = Math.min(1, a + 0.18);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    animId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 opacity-85"
    />
  );
});
