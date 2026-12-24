import React from 'react';

interface BicNeonLighterProps {
  active?: boolean;
  onSpark?: () => void;
}

/**
 * Iconic BIC-style pocket lighter in obsidian & neon chrome with animated neon flame.
 * Uses pure SVG + GPU-composited CSS transforms (zero layout/paint jank on mobile).
 */
export const BicNeonLighter: React.FC<BicNeonLighterProps> = React.memo(
  ({ active = false, onSpark }) => {
    return (
      <button
        type="button"
        onClick={onSpark}
        title={active ? 'Llama neón encendida · Toca para avivar' : 'Encender llama neón BIC'}
        aria-label="Encendedor BIC con llama neón"
        className="group relative flex shrink-0 flex-col items-center justify-end focus:outline-none select-none"
      >
        {/* Animated Multi-Layer Neon Flame */}
        <div
          className={`bic-flame-wrap pointer-events-none relative -mb-1.5 flex items-end justify-center transition-transform duration-200 ${
            active ? 'scale-115' : 'scale-95 group-hover:scale-110'
          }`}
          aria-hidden="true"
        >
          {/* Outer neon glow halo */}
          <span
            className={`absolute bottom-0 h-8 w-8 rounded-full blur-md transition-opacity duration-200 ${
              active
                ? 'bg-[#39ff14]/55 opacity-100'
                : 'bg-[#00f5ff]/40 opacity-75 group-hover:opacity-100'
            }`}
          />
          <svg
            viewBox="0 0 36 48"
            className="bic-flame-svg relative h-9 w-7 overflow-visible"
          >
            <defs>
              <linearGradient id="bicFlameOuter" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#00f5ff" />
                <stop offset="48%" stopColor="#39ff14" />
                <stop offset="100%" stopColor="#e8ff47" />
              </linearGradient>
              <linearGradient id="bicFlameCore" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="55%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#f7ff8c" />
              </linearGradient>
            </defs>
            {/* Outer teardrop flame */}
            <path
              d="M18 3 C25 14, 30 24, 27 34 C25 41, 22 45, 18 45 C14 45, 11 41, 9 34 C6 24, 11 14, 18 3 Z"
              fill="url(#bicFlameOuter)"
            />
            {/* Bright white/cyan inner core */}
            <path
              d="M18 17 C22 24, 24 31, 22 37 C21 41, 19.5 43, 18 43 C16.5 43, 15 41, 14 37 C12 31, 14 24, 18 17 Z"
              fill="url(#bicFlameCore)"
            />
            {/* Tiny rising sparks */}
            <circle cx="13" cy="8" r="1.4" fill="#e8ff47" className="bic-spark-1" />
            <circle cx="24" cy="11" r="1.1" fill="#00f5ff" className="bic-spark-2" />
          </svg>
        </div>

        {/* Iconic BIC Lighter Body SVG */}
        <svg
          viewBox="0 0 46 86"
          className="h-14 w-8 drop-shadow-[0_6px_14px_rgba(0,0,0,0.85)] sm:h-16 sm:w-9"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="bicMetalHood" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#475569" />
              <stop offset="30%" stopColor="#e2e8f0" />
              <stop offset="58%" stopColor="#94a3b8" />
              <stop offset="85%" stopColor="#f8fafc" />
              <stop offset="100%" stopColor="#334155" />
            </linearGradient>
            <linearGradient id="bicBodyShell" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#071a0c" />
              <stop offset="28%" stopColor="#174d1b" />
              <stop offset="52%" stopColor="#39ff14" />
              <stop offset="76%" stopColor="#14532d" />
              <stop offset="100%" stopColor="#040d07" />
            </linearGradient>
            <linearGradient id="bicGasTrigger" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ff4d6d" />
              <stop offset="100%" stopColor="#be123c" />
            </linearGradient>
          </defs>

          {/* Chrome wind guard / hood */}
          <path
            d="M11 22 L11 6 C11 3.5 13 2 15.5 2 L24.5 2 C27 2 29 3.5 29 6 L29 22 Z"
            fill="url(#bicMetalHood)"
            stroke="#0f172a"
            strokeWidth="1"
          />
          {/* Wind guard vent slots */}
          <rect x="15" y="6" width="2.2" height="7" rx="1" fill="#0f172a" opacity="0.7" />
          <rect x="19" y="6" width="2.2" height="7" rx="1" fill="#0f172a" opacity="0.7" />
          <rect x="23" y="6" width="2.2" height="7" rx="1" fill="#0f172a" opacity="0.7" />

          {/* Spark wheel */}
          <circle
            cx="31.5"
            cy="11"
            r="4.2"
            fill="#cbd5e1"
            stroke="#334155"
            strokeWidth="1.2"
          />
          <circle cx="31.5" cy="11" r="1.4" fill="#0f172a" />

          {/* Iconic red thumb button */}
          <rect
            x="29.5"
            y="15.5"
            width="8.5"
            height="6.5"
            rx="2"
            fill="url(#bicGasTrigger)"
            stroke="#881337"
            strokeWidth="0.8"
          />

          {/* Black collar between hood and body */}
          <rect x="8.5" y="21" width="29" height="5" rx="1.5" fill="#0b1120" />

          {/* Oval BIC plastic body in luminescent neon obsidian */}
          <rect
            x="8"
            y="25.5"
            width="30"
            height="56"
            rx="9"
            fill="url(#bicBodyShell)"
            stroke="rgba(216,255,56,0.65)"
            strokeWidth="1.1"
          />

          {/* Glossy vertical highlight */}
          <rect
            x="13"
            y="30"
            width="3.5"
            height="46"
            rx="1.75"
            fill="#ffffff"
            opacity="0.28"
          />

          {/* Dark oval badge with crisp BIC-style mark */}
          <rect
            x="12"
            y="43"
            width="22"
            height="14"
            rx="4"
            fill="#020617"
            fillOpacity="0.86"
            stroke="#39ff14"
            strokeOpacity="0.65"
            strokeWidth="0.8"
          />
          <text
            x="23"
            y="53"
            textAnchor="middle"
            fill="#e8ff47"
            fontSize="8.5"
            fontWeight="900"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            letterSpacing="0.5"
          >
            BIC
          </text>

          {/* Bottom base cap */}
          <path
            d="M11 78 Q23 84 35 78"
            fill="none"
            stroke="#020617"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.55"
          />
        </svg>
      </button>
    );
  }
);

interface TestTubeMouthParticlesProps {
  active?: boolean;
}

/**
 * Small rounded opening on the right end of the horizontal glass test tube
 * emitting luminous neon particles smoothly via GPU-only CSS animations.
 */
export const TestTubeMouthParticles: React.FC<TestTubeMouthParticlesProps> =
  React.memo(({ active = false }) => {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none relative hidden sm:flex h-11 w-9 shrink-0 items-center justify-start"
      >
        {/* Narrowed borosilicate glass neck & rim */}
        <div className="relative flex h-6 w-3.5 items-center justify-end rounded-r-full border-y border-r border-[#00f5ff]/55 bg-gradient-to-r from-[#04111d]/90 to-[#00f5ff]/15 shadow-[inset_0_1px_1px_rgba(255,255,255,0.35),0_0_12px_rgba(0,245,255,0.4)]">
          {/* Small glowing aperture */}
          <span
            className={`h-3.5 w-1 rounded-full transition-all duration-200 ${
              active
                ? 'bg-[#e8ff47] shadow-[0_0_10px_#39ff14,0_0_16px_#00f5ff]'
                : 'bg-[#39ff14]/80 shadow-[0_0_8px_#39ff14]'
            }`}
          />
        </div>

        {/* Emitted luminous particles drifting out of the small opening */}
        <div
          className={`tube-particles-stream relative h-11 w-7 overflow-visible ${
            active ? 'is-boosted' : ''
          }`}
        >
          <span className="tube-particle tp-1" />
          <span className="tube-particle tp-2" />
          <span className="tube-particle tp-3" />
          <span className="tube-particle tp-4" />
          <span className="tube-particle tp-5" />
        </div>
      </div>
    );
  });
