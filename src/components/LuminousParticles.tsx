import React, { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  alpha: number;
  phase: number;
  speed: number;
}

const NEON_PALETTE: Array<{ color: string; weight: number }> = [
  { color: '#39ff14', weight: 34 }, // Ultra Neon Green
  { color: '#d4ff2a', weight: 22 }, // Acid Lime Lumen
  { color: '#00f5ff', weight: 20 }, // Electric Cyan
  { color: '#00ffa6', weight: 10 }, // Emerald Pulse
  { color: '#ffd166', weight: 7 },  // Luminous Gold
  { color: '#e879f9', weight: 7 },  // Neon Magenta
];

function pickNeonColor(): string {
  let r = Math.random() * 100;
  for (const item of NEON_PALETTE) {
    r -= item.weight;
    if (r <= 0) return item.color;
  }
  return NEON_PALETTE[0].color;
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

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let animId = 0;
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let paused = document.hidden;

    const init = () => {
      // Keep 1x CSS pixel canvas for ultra-low GPU memory on mobile alongside Maps
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width;
      canvas.height = height;

      const isMobile = width < 768;
      const count = isMobile ? 22 : 52;
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * (isMobile ? 0.18 : 0.3),
        vy: -(0.07 + Math.random() * (isMobile ? 0.2 : 0.32)),
        radius: 1.2 + Math.random() * 2.0,
        color: pickNeonColor(),
        alpha: 0.35 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2,
        speed: 0.018 + Math.random() * 0.025,
      }));
    };

    init();

    const onResize = () => init();
    const onVisibility = () => {
      paused = document.hidden;
    };
    const onBlur = () => {
      paused = true;
    };
    const onFocus = () => {
      paused = document.hidden;
    };

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    let lastFrame = 0;
    const render = (ts: number) => {
      animId = window.requestAnimationFrame(render);
      if (paused) return;
      if (ts - lastFrame < 38) return; // Smooth ~26fps ultra-lightweight loop
      lastFrame = ts;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.phase += p.speed;

        if (p.y < -10) {
          p.y = height + 10;
          p.x = Math.random() * width;
        }
        if (p.x < -10) p.x = width + 10;
        if (p.x > width + 10) p.x = -10;

        const twinkle = 0.5 + 0.5 * Math.sin(p.phase);
        const a = Math.max(0.14, Math.min(0.92, p.alpha * twinkle));

        // Soft luminous outer halo (no per-frame gradient allocation!)
        ctx.globalAlpha = a * 0.22;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 4.2, 0, Math.PI * 2);
        ctx.fill();

        // Mid neon ring
        ctx.globalAlpha = a * 0.55;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Bright luminescent core
        ctx.globalAlpha = Math.min(1, a + 0.15);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 0.68, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    animId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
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
