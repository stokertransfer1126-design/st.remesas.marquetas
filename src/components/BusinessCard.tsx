import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  MapPin,
  Navigation,
  Phone,
  Radar,
  UserCheck,
} from 'lucide-react';
import type { DirectoryRecord, RecordOrigin, ResolvedLocation } from '../types/directory';
import {
  buildFullAddress,
  calculateHaversineKm,
  formatDistance,
  getOriginDisplayLabel,
  getRecordProviders,
  getRemittanceStatusLabel,
} from '../utils/directoryLogic';

function getOriginDotClass(origin?: RecordOrigin | string): string {
  switch (origin) {
    case 'both':
      return 'bg-emerald-500';
    case 'drive':
      return 'bg-amber-500';
    case 'github':
      return 'bg-sky-400';
    case 'vercel':
    default:
      return 'bg-teal-500';
  }
}

function getOriginTextClass(origin?: RecordOrigin | string): string {
  switch (origin) {
    case 'both':
      return 'text-emerald-300';
    case 'drive':
      return 'text-amber-300';
    case 'github':
      return 'text-sky-300';
    case 'vercel':
    default:
      return 'text-teal-300';
  }
}

interface BusinessCardProps {
  record: DirectoryRecord;
  resolvedLocation?: ResolvedLocation;
  isSelected: boolean;
  isLocating: boolean;
  density?: 'cards' | 'rows';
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
  density = 'cards',
  userLocation,
  onLocate,
  onRoute,
  onHover,
}) => {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const providers = getRecordProviders(record);
  const fullAddress = buildFullAddress(record);
  const isSourceListed = record.remittance_status === 'source_listed';
  const hasBuiltInGps =
    Boolean(record.has_gps) || (record.lat != null && record.lng != null);

  const coords =
    resolvedLocation
      ? { lat: resolvedLocation.lat, lng: resolvedLocation.lng }
      : record.lat != null && record.lng != null
        ? { lat: record.lat, lng: record.lng }
        : null;

  const distanceMeters =
    coords && userLocation ? calculateHaversineKm(userLocation, coords) * 1000 : null;

  const googleMapsSearchUrl = coords
    ? `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${record.name} ${fullAddress}`
      )}`;

  const websiteUrl =
    record.profiles?.website ||
    (record.website && !/google\.com\/maps/i.test(record.website)
      ? record.website
      : undefined);

  const handleCopyAddress = async () => {
    try {
      await navigator.clipboard.writeText(fullAddress);
      setCopiedAddr(true);
      window.setTimeout(() => setCopiedAddr(false), 1800);
    } catch {
      // ignore
    }
  };

  if (density === 'rows') {
    return (
      <article
        id={`record-${record.id}`}
        onMouseEnter={() => onHover(record.id)}
        onMouseLeave={() => onHover(null)}
        className={`rounded-xl border px-3.5 py-2.5 transition-all duration-150 ${
          isSelected
            ? 'border-teal-400/65 bg-[#101c28]'
            : 'border-slate-800/80 bg-[#0c121c] hover:border-slate-700/90 hover:bg-[#101825]'
        }`}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${getOriginDotClass(
                  record.origin
                )}`}
                title={getOriginDisplayLabel(record.origin)}
              />
              <h3 className="truncate text-sm font-semibold text-white">
                {record.name}
              </h3>
              {hasBuiltInGps && (
                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300 shrink-0">
                  <Radar className="h-2.5 w-2.5" />
                  GPS
                </span>
              )}
              {distanceMeters !== null && (
                <span className="font-mono text-[11px] text-teal-300 tabular-nums shrink-0">
                  {formatDistance(distanceMeters)}
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-400">
              <span className="truncate">
                {record.address}
                {record.city ? `, ${record.city}` : ''}
                {record.state ? `, ${record.state}` : ''}
                {record.country && record.country !== 'US'
                  ? ` · ${record.country}`
                  : ''}
              </span>
              {record.phone && (
                <>
                  <span className="text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <a
                    href={`tel:${record.phone.replace(/[^\d+]/g, '')}`}
                    className="font-mono text-teal-300/90 hover:underline shrink-0"
                  >
                    {record.phone}
                  </a>
                </>
              )}
              {providers.length > 0 && (
                <>
                  <span className="text-slate-700" aria-hidden="true">
                    ·
                  </span>
                  <span className="truncate text-cyan-300/85">
                    {providers.slice(0, 3).join(', ')}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onLocate(record)}
              disabled={isLocating}
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                isSelected
                  ? 'bg-teal-400 text-slate-950'
                  : 'border border-teal-500/35 bg-teal-500/10 text-teal-200 hover:bg-teal-500/20'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>{isLocating ? '…' : 'Mapa'}</span>
            </button>
            <button
              type="button"
              onClick={() => onRoute(record)}
              aria-label={`Ruta a ${record.name}`}
              className="inline-flex h-8 items-center justify-center rounded-lg border border-slate-700/80 bg-[#080d14] px-2 text-xs text-slate-300 hover:border-slate-600 hover:text-white"
            >
              <Navigation className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setSourcesOpen((prev) => !prev)}
              aria-expanded={sourcesOpen}
              aria-label={`Detalles de ${record.name}`}
              className="inline-flex h-8 items-center justify-center rounded-lg px-2 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              {sourcesOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {sourcesOpen && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-800/70 pt-2.5 text-xs text-slate-400">
            <span className={getOriginTextClass(record.origin)}>
              {getOriginDisplayLabel(record.origin)}
              {record.drive_source ? ` (${record.drive_source})` : ''}
            </span>
            {record.owner && (
              <span className="inline-flex items-center gap-1 text-amber-200/90">
                <UserCheck className="h-3 w-3" />
                {record.owner}
              </span>
            )}
            {websiteUrl && (
              <a
                href={websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
              >
                <Globe className="h-3 w-3" />
                Sitio web
              </a>
            )}
            <a
              href={googleMapsSearchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-slate-300 hover:text-white hover:underline"
            >
              Google Maps <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </article>
    );
  }

  return (
    <article
      id={`record-${record.id}`}
      onMouseEnter={() => onHover(record.id)}
      onMouseLeave={() => onHover(null)}
      className={`rounded-2xl border p-4 transition-all duration-150 ${
        isSelected
          ? 'border-teal-400/70 bg-[#101c28] shadow-lg shadow-teal-950/30'
          : 'surface-card hover:border-slate-700/90'
      }`}
    >
      {/* Top Meta Line: Origin + Category + Region + GPS/Distance */}
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 truncate text-slate-400">
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${getOriginDotClass(
              record.origin
            )}`}
          />
          <span className={`font-medium shrink-0 ${getOriginTextClass(record.origin)}`}>
            {getOriginDisplayLabel(record.origin)}
          </span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="truncate text-slate-300">
            {record.category || 'Comercio local'}
          </span>
          <span className="text-slate-700" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-slate-200 shrink-0">
            {record.state}
            {record.country && record.country !== 'US' ? ` (${record.country})` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {distanceMeters !== null ? (
            <span className="font-mono text-xs text-teal-300 tabular-nums">
              {formatDistance(distanceMeters)}
            </span>
          ) : hasBuiltInGps ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300">
              <Radar className="h-3 w-3" />
              <span>GPS 0 ms</span>
            </span>
          ) : resolvedLocation ? (
            <span className="text-xs font-medium text-teal-300">En mapa</span>
          ) : null}
        </div>
      </div>

      {/* Business Name & Full Address */}
      <h3 className="mt-2 text-base font-semibold leading-snug text-white">
        {record.name}
      </h3>
      <p className="mt-1 text-sm text-slate-300">
        {record.address}
        {record.city ? `, ${record.city}` : ''}
        {record.state ? `, ${record.state}` : ''}
        {record.postal_code ? ` ${record.postal_code}` : ''}
      </p>

      {/* Remittance Providers + Legal Owner */}
      {(providers.length > 0 || record.owner) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {providers.length > 0 && (
            <span className="font-medium text-cyan-300/95">
              {providers.slice(0, 4).join(' · ')}
              {providers.length > 4 ? ` +${providers.length - 4}` : ''}
            </span>
          )}
          {record.owner && (
            <span className="inline-flex items-center gap-1 text-amber-200/90">
              <UserCheck className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
              <span className="truncate max-w-[260px]">{record.owner}</span>
            </span>
          )}
        </div>
      )}

      {/* Contact & Evidence Status Line */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {record.phone ? (
          <a
            href={`tel:${record.phone.replace(/[^\d+]/g, '')}`}
            className="inline-flex items-center gap-1 font-mono text-teal-300 hover:text-teal-200 hover:underline"
          >
            <Phone className="h-3 w-3" />
            <span>{record.phone}</span>
          </a>
        ) : (
          <span className="text-slate-500">Sin teléfono publicado</span>
        )}

        {websiteUrl && (
          <>
            <span className="text-slate-700" aria-hidden="true">
              ·
            </span>
            <a
              href={websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-cyan-300 hover:text-cyan-200 hover:underline"
            >
              <Globe className="h-3 w-3" />
              <span>Sitio web</span>
            </a>
          </>
        )}

        <span className="text-slate-700" aria-hidden="true">
          ·
        </span>

        <span className={isSourceListed ? 'text-emerald-300/90' : 'text-amber-300/85'}>
          {getRemittanceStatusLabel(record.remittance_status)}
        </span>
      </div>

      {/* Primary Action Bar */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
        <button
          type="button"
          onClick={() => onLocate(record)}
          disabled={isLocating}
          aria-label={`Ubicar en minimapa: ${record.name}`}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            isSelected
              ? 'bg-teal-400 text-slate-950 hover:bg-teal-300'
              : 'border border-teal-500/40 bg-teal-500/12 text-teal-200 hover:bg-teal-500/22'
          }`}
        >
          <MapPin className="h-3.5 w-3.5" />
          <span>
            {isLocating
              ? 'Ubicando…'
              : coords
                ? 'Ver en mapa'
                : 'Ubicar en mapa'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onRoute(record)}
          aria-label={`Cómo llegar a ${record.name}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#080d14] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
        >
          <Navigation className="h-3.5 w-3.5 text-slate-400" />
          <span>Cómo llegar</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopyAddress()}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-800 bg-[#080d14] px-2.5 text-xs font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 whitespace-nowrap shrink-0"
        >
          {copiedAddr ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-300">Copiada</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Copiar</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => setSourcesOpen((prev) => !prev)}
          aria-expanded={sourcesOpen}
          aria-label={`Ver fuentes y verificación de ${record.name}`}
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

      {/* Expandable Provenance & Cross-Check Drawer */}
      {sourcesOpen && (
        <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span>
              <strong className="text-slate-300">ID:</strong>{' '}
              <span className="font-mono">{record.id}</span>
            </span>
            {record.drive_source && (
              <span>
                <strong className="text-slate-300">Archivo fuente:</strong>{' '}
                <span className="font-mono text-amber-200/90">
                  {record.drive_source}
                </span>
              </span>
            )}
            {coords && (
              <span className="font-mono text-emerald-300/90 tabular-nums">
                {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
              </span>
            )}
          </div>

          {record.inclusion_basis && (
            <div>
              <span className="text-slate-500">Criterio de inclusión: </span>
              <span>{record.inclusion_basis}</span>
            </div>
          )}

          {record.notes && (
            <div>
              <span className="text-slate-500">Nota documental: </span>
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
                      className="rounded-lg bg-[#080d14] px-3 py-2 text-[11px] text-slate-400"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-200">
                        {ev.url ? (
                          <a
                            href={ev.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-teal-300 hover:underline"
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
              className="inline-flex items-center gap-1 text-teal-300 hover:underline"
            >
              <span>Google Maps</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            {coords && (
              <a
                href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${coords.lat},${coords.lng}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white hover:underline"
              >
                <span>Street View</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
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
