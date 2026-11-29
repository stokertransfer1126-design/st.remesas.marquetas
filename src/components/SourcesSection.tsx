import React from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { DirectoryMetadata } from '../types/directory';

interface SourcesSectionProps {
  metadata: DirectoryMetadata;
  sourceUrl: string;
  syncedAt: string;
  totalAll: number;
  onResync: () => void;
  isSyncing: boolean;
}

export const SourcesSection: React.FC<SourcesSectionProps> = ({
  metadata,
  sourceUrl,
  syncedAt,
  totalAll,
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

  return (
    <section
      id="fuentes"
      aria-labelledby="fuentes-heading"
      className="mt-14 border-t border-slate-800/90 pt-10"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-amber-300/90">
            Conexión documental en vivo
          </p>
          <h2
            id="fuentes-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-white"
          >
            Fuentes y criterios de ST Remesas
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onResync}
            disabled={isSyncing}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#0e141c] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-400/60 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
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
            className="inline-flex h-9 items-center gap-1.5 text-xs font-medium text-cyan-300 hover:text-cyan-200 hover:underline whitespace-nowrap shrink-0"
          >
            <span>Abrir st-remesas.vercel.app</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-800/90 bg-[#0e141c] p-5">
          <div className="font-mono text-xs text-cyan-400">01.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Negocios locales primero
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Sincroniza las{' '}
            <span className="font-mono text-slate-200 tabular-nums">
              {totalAll.toLocaleString('es-MX')}
            </span>{' '}
            fichas activas de tiendas mexicanas, comercios latinos y minoristas
            independientes, manteniendo excluidas las grandes cadenas.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-[#0e141c] p-5">
          <div className="font-mono text-xs text-cyan-400">02.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Ubicaciones sin coordenadas ficticias
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Cada pin del minimapa se resuelve en tiempo real con Google Maps
            Platform a partir de la dirección documental del negocio, conservando
            trazabilidad y precisión.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800/90 bg-[#0e141c] p-5">
          <div className="font-mono text-xs text-cyan-400">03.</div>
          <h3 className="mt-2 text-base font-semibold text-white">
            Cruza antes de confirmar
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
            Un registro histórico no garantiza que el comercio siga operando o
            ofrezca remesas hoy. Verifica siempre por teléfono o mediante Google
            Maps antes de visitar.
          </p>
        </div>
      </div>

      {notes.length > 0 && (
        <details className="mt-6 rounded-2xl border border-slate-800/90 bg-[#0e141c] p-4">
          <summary className="cursor-pointer text-xs font-medium text-slate-300 hover:text-white">
            Notas técnicas de la base sincronizada ({notes.length})
          </summary>
          <ul className="mt-3 space-y-1.5 border-t border-slate-800/80 pt-3 text-xs leading-relaxed text-slate-400">
            {notes.map((note, idx) => (
              <li key={idx}>• {note}</li>
            ))}
          </ul>
          <p className="mt-3 font-mono text-[11px] text-slate-500">
            Origen: {sourceUrl}
            {metadata.updated_at ? ` · Base: ${metadata.updated_at}` : ''}
            {syncedAt
              ? ` · Sincronizado: ${new Date(syncedAt).toLocaleTimeString('es-ES')}`
              : ''}
          </p>
        </details>
      )}
    </section>
  );
};
