import React from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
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
  };

  return (
    <section
      id="fuentes"
      aria-labelledby="fuentes-heading"
      className="mt-14 border-t border-slate-800/80 pt-10"
    >
      {/* Coverage & Distribution Overview */}
      <div id="cobertura" className="mb-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-teal-300/90">
              Cobertura unificada · {stats.sourcesIntegrated} fuentes integradas ·{' '}
              {stats.shardCount} shards estatales
            </p>
            <h2
              id="fuentes-heading"
              className="mt-1 text-2xl font-bold tracking-[-0.02em] text-white"
            >
              Distribución del catálogo y trazabilidad documental
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onResync}
              disabled={isSyncing}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0d131d] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-teal-400/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              />
              <span>{isSyncing ? 'Sincronizando…' : 'Resincronizar base'}</span>
            </button>

            <a
              href="https://st-remesas.vercel.app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 text-xs font-medium text-teal-300 hover:text-teal-200 hover:underline whitespace-nowrap shrink-0"
            >
              <span>st-remesas.vercel.app</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>

        {/* Clean 2-Column Analytical Breakdown (Countries + Top Providers) */}
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Countries & Origins */}
          <div className="surface-card rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Cobertura por país y región
              </h3>
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                {stats.totalAll.toLocaleString('es-MX')} registros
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

            {/* Origin Proportional Bar */}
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
                Principales redes y registros MSB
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
            Consolidación total sin duplicados
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Integra{' '}
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.totalAll.toLocaleString('es-MX')}
            </span>{' '}
            fichas activas depuradas desde{' '}
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.rawRowsScanned.toLocaleString('es-MX')}
            </span>{' '}
            filas crudas combinando Vercel en vivo, 93 shards de Google Drive y
            la Base Maestra GitHub.
          </p>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="font-mono text-xs text-teal-400">02.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            GPS exacto instantáneo (0 ms)
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.totalWithGps.toLocaleString('es-MX')}
            </span>{' '}
            negocios incluyen latitud y longitud verificadas para trazado
            inmediato en el minimapa, y el resto se geocodifica bajo demanda sin
            inventar coordenadas.
          </p>
        </div>

        <div className="surface-card rounded-2xl p-5">
          <div className="font-mono text-xs text-teal-400">03.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Enriquecimiento y verificación directa
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            <span className="font-mono text-slate-200 tabular-nums">
              {stats.totalEnriched.toLocaleString('es-MX')}
            </span>{' '}
            fichas de Vercel fueron cruzadas con titular corporativo, sitio web o
            GPS. Confirma siempre vigencia y horarios por teléfono o Google Maps
            antes de acudir.
          </p>
        </div>
      </div>

      {notes.length > 0 && (
        <details className="surface-card mt-6 rounded-2xl p-4">
          <summary className="cursor-pointer text-xs font-medium text-slate-300 hover:text-white">
            Notas técnicas y bitácora de sincronización ({notes.length})
          </summary>
          <ul className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-3 text-xs leading-relaxed text-slate-400">
            {notes.map((note, idx) => (
              <li key={idx}>• {note}</li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-[11px] text-slate-500">
            Origen en vivo: {sourceUrl}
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
