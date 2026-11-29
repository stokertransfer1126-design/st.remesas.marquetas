import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MapPin,
  Navigation,
  Phone,
} from 'lucide-react';
import type { DirectoryRecord, ResolvedLocation } from '../types/directory';
import {
  buildFullAddress,
  calculateHaversineKm,
  formatDistance,
  getRecordProviders,
  getRemittanceStatusLabel,
} from '../utils/directoryLogic';

interface BusinessCardProps {
  record: DirectoryRecord;
  resolvedLocation?: ResolvedLocation;
  isSelected: boolean;
  isLocating: boolean;
  userLocation: { lat: number; lng: number } | null;
  onLocate: (record: DirectoryRecord) => void;
  onRoute: (record: DirectoryRecord) => void;
  onHover: (id: string | null) => void;
}

export const BusinessCard: React.FC<BusinessCardProps> = ({
  record,
  resolvedLocation,
  isSelected,
  isLocating,
  userLocation,
  onLocate,
  onRoute,
  onHover,
}) => {
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const providers = getRecordProviders(record);
  const fullAddress = buildFullAddress(record);
  const isSourceListed = record.remittance_status === 'source_listed';

  const distanceMeters =
    resolvedLocation && userLocation
      ? calculateHaversineKm(userLocation, {
          lat: resolvedLocation.lat,
          lng: resolvedLocation.lng,
        }) * 1000
      : null;

  const googleMapsSearchUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${record.name} ${fullAddress}`
  )}`;

  return (
    <article
      id={`record-${record.id}`}
      onMouseEnter={() => onHover(record.id)}
      onMouseLeave={() => onHover(null)}
      className={`rounded-2xl border p-4 transition-colors duration-150 ${
        isSelected
          ? 'border-cyan-400/70 bg-[#121c27]'
          : 'border-slate-800/90 bg-[#0e141c] hover:border-slate-700'
      }`}
    >
      {/* Quiet unboxed metadata kicker (Zero-pill discipline) */}
      <div className="flex items-center justify-between gap-3 text-xs text-slate-400">
        <div className="min-w-0 truncate">
          <span className="text-amber-300/90">{record.category || 'Comercio local'}</span>
          <span className="mx-1.5 text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-slate-300">{record.state}</span>
          {providers.length > 0 && (
            <>
              <span className="mx-1.5 text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="text-cyan-300/90">{providers.join(', ')}</span>
            </>
          )}
        </div>

        {distanceMeters !== null ? (
          <span className="font-mono text-xs text-cyan-300 tabular-nums shrink-0">
            {formatDistance(distanceMeters)}
          </span>
        ) : resolvedLocation ? (
          <span className="text-xs font-medium text-cyan-300 shrink-0">
            En mapa
          </span>
        ) : null}
      </div>

      {/* Business Title & Street Address */}
      <h3 className="mt-1.5 text-base font-semibold leading-snug text-white">
        {record.name}
      </h3>
      <p className="mt-1 text-sm text-slate-300">
        {record.address}
        {record.city ? `, ${record.city}` : ''}
        {record.state ? `, ${record.state}` : ''}
        {record.postal_code ? ` ${record.postal_code}` : ''}
      </p>

      {/* Contact & Evidence Status Line (unboxed text, semantic color + explicit text label) */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {record.phone ? (
          <a
            href={`tel:${record.phone.replace(/[^\d+]/g, '')}`}
            className="inline-flex items-center gap-1 font-mono text-cyan-300 hover:text-cyan-200 hover:underline"
          >
            <Phone className="h-3 w-3" />
            <span>{record.phone}</span>
          </a>
        ) : (
          <span className="text-slate-500">Sin teléfono publicado</span>
        )}

        <span className="text-slate-600" aria-hidden="true">
          ·
        </span>

        <span className={isSourceListed ? 'text-emerald-300/90' : 'text-amber-300/90'}>
          {getRemittanceStatusLabel(record.remittance_status)}
        </span>
      </div>

      {/* Primary Action Controls */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
        <button
          type="button"
          onClick={() => onLocate(record)}
          disabled={isLocating}
          aria-label={`Ubicar en minimapa: ${record.name}`}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            isSelected
              ? 'bg-cyan-400 text-slate-950 hover:bg-cyan-300'
              : 'border border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
          }`}
        >
          <MapPin className="h-3.5 w-3.5" />
          <span>
            {isLocating
              ? 'Ubicando…'
              : resolvedLocation
                ? 'Ver en minimapa'
                : 'Ubicar en minimapa'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onRoute(record)}
          aria-label={`Cómo llegar a ${record.name}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#090d12] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
        >
          <Navigation className="h-3.5 w-3.5 text-slate-400" />
          <span>Cómo llegar</span>
        </button>

        <button
          type="button"
          onClick={() => setSourcesOpen((prev) => !prev)}
          aria-expanded={sourcesOpen}
          aria-label={`Ver fuentes y cruzar datos de ${record.name}`}
          className="ml-auto inline-flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-100 whitespace-nowrap shrink-0"
        >
          <span>Fuentes</span>
          {sourcesOpen ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Expandable Documentary Evidence & Cross-Check Drawer */}
      {sourcesOpen && (
        <div className="mt-3 space-y-3 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
          {record.inclusion_basis && (
            <div>
              <span className="text-slate-500">Criterio de inclusión: </span>
              <span>{record.inclusion_basis}</span>
            </div>
          )}

          {record.notes && (
            <div>
              <span className="text-slate-500">Nota del archivo: </span>
              <span>{record.notes}</span>
            </div>
          )}

          {Array.isArray(record.evidence) && record.evidence.length > 0 && (
            <div className="space-y-1.5">
              <div className="font-medium text-slate-200">
                Evidencias registradas ({record.evidence.length})
              </div>
              <ul className="space-y-1.5">
                {record.evidence.slice(0, 4).map((ev, idx) => {
                  const label = ev.source_id || ev.provider || 'Fuente documental';
                  return (
                    <li
                      key={`${record.id}-ev-${idx}`}
                      className="rounded-lg bg-[#090d12] px-3 py-2 text-[11px] text-slate-400"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-200">
                        {ev.url ? (
                          <a
                            href={ev.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-cyan-300 hover:underline"
                          >
                            <span>{label}</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        ) : (
                          <span className="font-medium">{label}</span>
                        )}
                        {ev.observed_at && (
                          <span className="font-mono text-slate-500 tabular-nums">
                            {ev.observed_at}
                          </span>
                        )}
                      </div>
                      {ev.detail && (
                        <div className="mt-0.5 text-slate-300">{ev.detail}</div>
                      )}
                      {ev.source_file && (
                        <div className="mt-0.5 truncate text-slate-500">
                          {ev.source_file}
                          {ev.sheet ? ` · ${ev.sheet}` : ''}
                          {ev.row ? ` · Fila ${ev.row}` : ''}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={googleMapsSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
            >
              <span>Buscar en Google Maps</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={`https://www.manta.com/search?search=${encodeURIComponent(
                `${record.name} ${record.city} ${record.state}`
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 hover:underline"
            >
              <span>Manta</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={`https://opencorporates.com/companies?q=${encodeURIComponent(
                record.name
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 hover:underline"
            >
              <span>OpenCorporates</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}
    </article>
  );
};
