import React from 'react';

interface BicNeonLighterProps {
  active?: boolean;
  onSpark?: () => void;
}

/**
 * Iconic BIC-style pocket lighter in obsidian & neon chrome with a TALL, dramatic
 * multi-layer animated neon flame (GPU-composited SVG + CSS transforms).
 */
export const BicNeonLighter: React.FC<BicNeonLighterProps> = React.memo(
  ({ active = false, onSpark }) => {
    return (
      <button
        type="button"
        onClick={onSpark}
        title={active ? 'Llama neón alta encendida · Toca para avivar' : 'Encender llama neón BIC'}
        aria-label="Encendedor BIC con llama neón alta"
        className="group relative flex shrink-0 flex-col items-center justify-end focus:outline-none select-none pt-1"
      >
        {/* Tall Multi-Layer Neon Flame */}
        <div
          className={`bic-flame-wrap pointer-events-none relative -mb-2 flex items-end justify-center transition-transform duration-200 ${
            active ? 'scale-115' : 'scale-100 group-hover:scale-112'
          }`}
          aria-hidden="true"
        >
          {/* Tall luminous outer aura */}
          <span
            className={`absolute bottom-1 h-16 w-11 rounded-full blur-lg transition-opacity duration-200 sm:h-20 sm:w-12 ${
              active
                ? 'bg-[#39ff14]/65 opacity-100'
                : 'bg-[#39ff14]/45 opacity-85 group-hover:opacity-100'
            }`}
          />
          <span
            className="absolute bottom-0 h-8 w-8 rounded-full bg-[#00f5ff]/55 blur-md"
          />
          <svg
            viewBox="0 0 44 84"
            className="bic-flame-svg relative h-16 w-9 overflow-visible sm:h-20 sm:w-11"
          >
            <defs>
              <linearGradient id="bicFlameOuter" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#00f5ff" />
                <stop offset="35%" stopColor="#39ff14" />
                <stop offset="75%" stopColor="#b8ff2c" />
                <stop offset="100%" stopColor="#f4ff8a" />
              </linearGradient>
              <linearGradient id="bicFlameMid" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#00f5ff" />
                <stop offset="55%" stopColor="#52ff2a" />
                <stop offset="100%" stopColor="#ffffff" />
              </linearGradient>
              <linearGradient id="bicFlameCore" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#38bdf8" />
                <stop offset="50%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#f7ff8c" />
              </linearGradient>
            </defs>

            {/* Tall outer neon teardrop flame */}
            <path
              d="M22 2 C31 19, 39 40, 35 61 C32 74, 27 81, 22 81 C17 81, 12 74, 9 61 C5 40, 13 19, 22 2 Z"
              fill="url(#bicFlameOuter)"
            />
            {/* Mid intense green-white tongue */}
            <path
              d="M22 18 C28 32, 32 48, 29 64 C27 74, 24.5 79, 22 79 C19.5 79, 17 74, 15 64 C12 48, 16 32, 22 18 Z"
              fill="url(#bicFlameMid)"
              opacity="0.92"
            />
            {/* Bright white/electric-blue inner core */}
            <path
              d="M22 38 C26 48, 28 58, 26 69 C25 75, 23.5 78, 22 78 C20.5 78, 19 75, 18 69 C16 58, 18 48, 22 38 Z"
              fill="url(#bicFlameCore)"
            />

            {/* Rising luminous sparks */}
            <circle cx="15" cy="14" r="1.7" fill="#e8ff47" className="bic-spark-1" />
            <circle cx="30" cy="18" r="1.4" fill="#00f5ff" className="bic-spark-2" />
            <circle cx="22" cy="6" r="1.3" fill="#ffffff" className="bic-spark-3" />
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

          {/* Dark oval badge with crisp BIC mark */}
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
 * Wider oval glass bulb on one end of the horizontal test tube with a small
 * circular orifice directly on the oval bulb emitting luminous neon particles.
 */
export const TestTubeMouthParticles: React.FC<TestTubeMouthParticlesProps> =
  React.memo(({ active = false }) => {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none relative -ml-3 flex h-[64px] w-[62px] shrink-0 items-center justify-start sm:h-[72px] sm:w-[74px]"
      >
        {/* Wider Oval Borosilicate Glass Bulb SVG */}
        <svg
          viewBox="0 0 84 76"
          className="h-full w-full overflow-visible drop-shadow-[0_0_16px_rgba(0,245,255,0.35)]"
        >
          <defs>
            <radialGradient id="ovalBulbGlass" cx="42%" cy="32%" r="65%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
              <stop offset="45%" stopColor="rgba(8,24,38,0.88)" />
              <stop offset="82%" stopColor="rgba(4,16,24,0.96)" />
              <stop offset="100%" stopColor="rgba(57,255,20,0.32)" />
            </radialGradient>
            <linearGradient id="ovalBulbVapor" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor="#39ff14" stopOpacity="0.65" />
              <stop offset="55%" stopColor="#00f5ff" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#00f5ff" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* Oval wider bulb connected seamlessly to the horizontal test tube */}
          <ellipse
            cx="42"
            cy="38"
            rx="34"
            ry="29"
            fill="url(#ovalBulbGlass)"
            stroke={active ? '#39ff14' : '#00f5ff'}
            strokeOpacity={active ? '0.88' : '0.6'}
            strokeWidth="1.8"
          />

          {/* Glowing neon vapor/liquid pool inside lower half of oval bulb */}
          <path
            d="M14 44 Q42 54 70 44 C66 59 54 66 42 66 C30 66 18 59 14 44 Z"
            fill="url(#ovalBulbVapor)"
          />

          {/* Curved borosilicate glass highlight along upper dome */}
          <path
            d="M22 20 Q40 12 58 20"
            fill="none"
            stroke="#ffffff"
            strokeOpacity="0.45"
            strokeWidth="2.4"
            strokeLinecap="round"
          />

          {/* Small circular orifice directly on top-center of the oval bulb */}
          <ellipse
            cx="44"
            cy="10.5"
            rx="6.2"
            ry="3.2"
            fill="#020612"
            stroke={active ? '#e8ff47' : '#39ff14'}
            strokeWidth="1.6"
          />
          <ellipse
            cx="44"
            cy="10.5"
            rx="3.2"
            ry="1.5"
            fill={active ? '#e8ff47' : '#39ff14'}
            opacity="0.85"
          />
        </svg>

        {/* Luminous neon particles rising & drifting out of the small orifice on the oval bulb */}
        <div
          className={`tube-particles-stream absolute left-[52%] top-[10%] h-12 w-12 -translate-x-1/2 -translate-y-full overflow-visible ${
            active ? 'is-boosted' : ''
          }`}
        >
          <span className="tube-particle tp-1" />
          <span className="tube-particle tp-2" />
          <span className="tube-particle tp-3" />
          <span className="tube-particle tp-4" />
          <span className="tube-particle tp-5" />
          <span className="tube-particle tp-6" />
        </div>
      </div>
    );
  });
