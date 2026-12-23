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

interface LuminousParticlesProps {
  paused?: boolean;
}

export const LuminousParticles: React.FC<LuminousParticlesProps> = React.memo(
  ({ paused: externalPaused = false }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const externalPausedRef = useRef(externalPaused);
    externalPausedRef.current = externalPaused;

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
      let isMobile = false;
      let particles: Particle[] = [];
      let paused = document.hidden;

      const init = () => {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = width;
        canvas.height = height;

        isMobile = width < 768;
        const count = isMobile ? 12 : 42;
        particles = Array.from({ length: count }, () => ({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: (Math.random() - 0.5) * (isMobile ? 0.16 : 0.28),
          vy: -(0.07 + Math.random() * (isMobile ? 0.18 : 0.3)),
          radius: 1.2 + Math.random() * 1.9,
          color: pickNeonColor(),
          alpha: 0.38 + Math.random() * 0.54,
          phase: Math.random() * Math.PI * 2,
          speed: 0.018 + Math.random() * 0.025,
        }));
      };

      init();

      let resizeTimer = 0;
      const onResize = () => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(init, 200);
      };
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
        if (paused || externalPausedRef.current) return;
        const minInterval = isMobile ? 62 : 42;
        if (ts - lastFrame < minInterval) return;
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
          const a = Math.max(0.16, Math.min(0.92, p.alpha * twinkle));

          // Soft luminous outer halo
          ctx.globalAlpha = a * 0.24;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius * 4.0, 0, Math.PI * 2);
          ctx.fill();

          // Mid neon ring
          ctx.globalAlpha = a * 0.58;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.radius * 1.85, 0, Math.PI * 2);
          ctx.fill();

          // Bright luminescent core
          ctx.globalAlpha = Math.min(1, a + 0.16);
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
        window.clearTimeout(resizeTimer);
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
  }
);
