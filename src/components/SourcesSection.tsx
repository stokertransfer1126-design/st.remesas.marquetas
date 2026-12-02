import React from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type {
  DirectoryFacets,
  DirectoryMetadata,
  DirectoryStats,
  RecordOrigin,
} from '../types/directory';

interface SourcesSectionProps {
  metadata: DirectoryMetadata;
  sourceUrl: string;
  syncedAt: string;
  stats: DirectoryStats;
  facets: DirectoryFacets;
  onSelectCountry: (code: string) => void;
  onSelectState?: (country: string, state: string) => void;
  onSelectProvider: (name: string) => void;
  onSelectOrigin: (origin: RecordOrigin) => void;
  onResync: () => void;
  isSyncing: boolean;
}

export const SourcesSection: React.FC<SourcesSectionProps> = ({
  metadata,
  sourceUrl,
  syncedAt,
  stats,
  facets,
  onSelectCountry,
  onSelectState,
  onSelectProvider,
  onSelectOrigin,
  onResync,
  isSyncing,
}) => {
  const notes = Array.isArray(metadata.source_notes)
    ? metadata.source_notes
        .map((n) =>
          typeof n === 'string'
            ? n
            : [n.title, n.detail, n.description].filter(Boolean).join(': ')
        )
        .filter(Boolean)
    : [];

  const maxCountryCount = Math.max(
    1,
    ...(facets.countries || []).map((c) => c.count)
  );
  const topProviders = (facets.providers || []).slice(0, 8);
  const maxProviderCount = Math.max(1, ...topProviders.map((p) => p.count));

  const originColorBar: Record<RecordOrigin, string> = {
    both: 'bg-emerald-500',
    drive: 'bg-amber-500',
    github: 'bg-sky-400',
    vercel: 'bg-teal-500',
    commercial: 'bg-slate-400',
  };

  const totalUniverse =
    stats.totalAll +
    Math.max(0, (stats.totalCommercialAvailable || 0) - (stats.totalCommercialLoaded || 0));

  return (
    <section
      id="fuentes"
      aria-labelledby="fuentes-heading"
      className="mt-14 border-t border-slate-800/80 pt-10"
    >
      <div id="cobertura" className="mb-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-teal-300/90">
              Base Maestra Consolidada · {stats.sourcesIntegrated} fuentes auditadas ·{' '}
              {stats.shardCount} shards regionales
            </p>
            <h2
              id="fuentes-heading"
              className="mt-1 text-2xl font-bold tracking-[-0.02em] text-white"
            >
              Distribución del catálogo y trazabilidad documental
            </h2>
          </div>

          <button
            type="button"
            onClick={onResync}
            disabled={isSyncing}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-800 bg-[#0b111b] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-teal-400/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
            />
            <span>{isSyncing ? 'Sincronizando…' : 'Resincronizar base'}</span>
          </button>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Countries & Origins */}
          <div className="surface-card rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Cobertura por país y región
              </h3>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {stats.totalAll.toLocaleString('es-MX')} activos
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {(facets.countries || []).slice(0, 5).map((country) => {
                const pct = Math.max(
                  2,
                  Math.round((country.count / maxCountryCount) * 100)
                );
                const share =
                  stats.totalAll > 0
                    ? ((country.count / stats.totalAll) * 100).toFixed(1)
                    : '0.0';
                return (
                  <button
                    key={country.code}
                    type="button"
                    onClick={() => onSelectCountry(country.code)}
                    className="group block w-full text-left"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200 transition-colors group-hover:text-teal-300">
                        {country.name}{' '}
                        <span className="font-mono text-slate-500">
                          ({country.code})
                        </span>
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums">
                        {country.count.toLocaleString('es-MX')}{' '}
                        <span className="text-slate-500">({share}%)</span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                      <div
                        className="h-full rounded-full bg-teal-400/85 transition-all duration-300 group-hover:bg-teal-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            {facets.origins && facets.origins.length > 0 && (
              <div className="mt-5 border-t border-slate-800/80 pt-4">
                <div className="mb-2 text-xs font-medium text-slate-400">
                  Composición por fuente de origen (clic para filtrar)
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-900">
                  {facets.origins.map((orig) => {
                    const widthPct =
                      stats.totalAll > 0
                        ? (orig.count / stats.totalAll) * 100
                        : 0;
                    return (
                      <div
                        key={orig.code}
                        title={`${orig.label}: ${orig.count.toLocaleString('es-MX')}`}
                        className={`${originColorBar[orig.code]} h-full transition-opacity hover:opacity-85`}
                        style={{ width: `${Math.max(widthPct, 1)}%` }}
                      />
                    );
                  })}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                  {facets.origins.map((orig) => (
                    <button
                      key={orig.code}
                      type="button"
                      onClick={() => onSelectOrigin(orig.code)}
                      className="inline-flex items-center gap-1.5 text-slate-300 transition-colors hover:text-white"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${originColorBar[orig.code]}`}
                      />
                      <span>{orig.label}</span>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {orig.count.toLocaleString('es-MX')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Top Providers / Networks */}
          <div className="surface-card rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Principales redes de remesas y padrones MSB
              </h3>
              <span className="text-xs text-slate-500">Clic para filtrar</span>
            </div>

            <div className="mt-4 space-y-2.5">
              {topProviders.map((prov) => {
                const pct = Math.max(
                  3,
                  Math.round((prov.count / maxProviderCount) * 100)
                );
                return (
                  <button
                    key={prov.name}
                    type="button"
                    onClick={() => onSelectProvider(prov.name)}
                    className="group block w-full text-left"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate pr-3 font-medium text-slate-200 transition-colors group-hover:text-cyan-300">
                        {prov.name}
                      </span>
                      <span className="font-mono text-slate-300 tabular-nums shrink-0">
                        {prov.count.toLocaleString('es-MX')}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                      <div
                        className="h-full rounded-full bg-cyan-400/75 transition-all duration-300 group-hover:bg-cyan-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Methodology Pillars */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <div className="surface-card rounded-2xl p-5">
          <div className="font-mono text-xs text-teal-400">01.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Base Maestra Consolidada
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Unifica{' '}
            <span className="font-mono text-slate-200 tabular-nums">
              {totalUniverse.toLocaleString('es-MX')}
            </span>{' '}
            registros únicos depurados desde{' '}
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.rawRowsScanned.toLocaleString('es-MX')}
            </span>{' '}
            filas crudas (Base Maestra USA, NM FID, FL OFR, AR ASD, FinCEN, FINTRAC,
            SAM.gov, Google Drive y catálogo comercial).
          </p>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="font-mono text-xs text-[#c6ff6b]">02.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Propietarios verificables 🤑💸💵
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            <span className="owner-luminescent font-mono tabular-nums">
              {(stats.totalWithOwner || 0).toLocaleString('es-MX')}
            </span>{' '}
            fichas cuentan con nombre de propietario o titular corporativo
            documentado, resaltado con luminiscencia tanto en tarjetas como en el
            minimapa.
          </p>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="font-mono text-xs text-teal-400">03.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Cartografía Pro (GPS 0 ms + Calor + Clúster)
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.totalWithGps.toLocaleString('es-MX')}
            </span>{' '}
            ubicaciones poseen coordenadas exactas para trazado instantáneo con
            clústeres espaciales, mapa térmico, búsqueda por área y rutas OSRM.
          </p>
        </div>
      </div>

      {/* Official Government Extractions: NM, FL, AR */}
      <div className="surface-card mt-5 rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-300/90">
              Padrones Gubernamentales Oficiales Consolidados
            </p>
            <h3 className="mt-0.5 text-sm font-semibold text-white">
              Extracciones directas de reguladores estatales (Nuevo México · Florida · Arkansas)
            </h3>
          </div>
          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
            25,740 registros regulatorios oficiales exportados
          </span>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-3">
          {(() => {
            const isLocalOrGhPages =
              typeof window !== 'undefined' &&
              (window.location.hostname === 'localhost' ||
                window.location.hostname === '127.0.0.1' ||
                window.location.hostname.endsWith('github.io'));
            const csvBase = isLocalOrGhPages
              ? './data/gov-extractions'
              : 'https://stokertransfer1126-design.github.io/st.remesas.marquetas/data/gov-extractions';
            return [
              {
                code: 'NM',
                title: 'Nuevo México · NM RLD (FID)',
                detail: '5,094 delegados autorizados (PDF oficial 84 págs.)',
                csvUrl: `${csvBase}/nuevo_mexico_fid_delegados_oficial.csv`,
              },
              {
                code: 'FL',
                title: 'Florida · Office of Financial Regulation',
                detail: '12,607 licencias FT2/FT3 y agencias aprobadas (49,074 filas OFR)',
                csvUrl: `${csvBase}/florida_ofr_remesas_aprobados_oficial.csv`,
              },
              {
                code: 'AR',
                title: 'Arkansas · Securities Department',
                detail: '8,039 MSBs y delegados autorizados (XLS oficial sin EIN)',
                csvUrl: `${csvBase}/arkansas_asd_delegados_oficial.csv`,
              },
            ];
          })().map((item) => (
            <div
              key={item.code}
              className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#070b11]/80 p-3.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    {item.title}
                  </span>
                  <span className="rounded-md border border-teal-500/30 bg-teal-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-teal-300">
                    US-{item.code}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">{item.detail}</p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                {onSelectState && (
                  <button
                    type="button"
                    onClick={() => onSelectState('US', item.code)}
                    className="inline-flex h-7 items-center rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-teal-400/60 hover:text-white"
                  >
                    Filtrar {item.code}
                  </button>
                )}
                <a
                  href={item.csvUrl}
                  download
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 text-[11px] font-medium text-teal-200 transition-colors hover:bg-teal-500/20"
                >
                  <Download className="h-3 w-3" />
                  <span>CSV Oficial</span>
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {notes.length > 0 && (
        <details className="surface-card mt-6 rounded-2xl p-4">
          <summary className="cursor-pointer text-xs font-medium text-slate-300 hover:text-white">
            Notas técnicas y bitácora de consolidación ({notes.length})
          </summary>
          <ul className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-3 text-xs leading-relaxed text-slate-400">
            {notes.map((note, idx) => (
              <li key={idx}>• {note}</li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-[11px] text-slate-500">
            Fuente consolidada: {sourceUrl}
            {metadata.updated_at ? ` · Corte: ${metadata.updated_at}` : ''}
            {syncedAt
              ? ` · Sincronizado: ${new Date(syncedAt).toLocaleTimeString('es-ES')}`
              : ''}
          </p>
        </details>
      )}
    </section>
  );
};
