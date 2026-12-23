import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Map as MapIcon,
  MapPin,
  Maximize2,
  MessageCircle,
  Navigation,
  Pause,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  RotateCcw,
  StickyNote,
  UserCheck,
} from 'lucide-react';
import type { DirectoryRecord, ResolvedLocation } from '../types/directory';
import {
  buildFullAddress,
  getOriginDisplayLabel,
  getRecordProviders,
  getRemittanceStatusLabel,
  hasOwnerName,
} from '../utils/directoryLogic';

export type CallOutcome =
  | 'contesto'
  | 'interesado'
  | 'volver_a_llamar'
  | 'no_contesto'
  | 'incorrecto';

export interface SavedCallLog {
  outcome?: CallOutcome;
  note?: string;
  contactName?: string;
  updatedAt: number;
}

const CALL_LOGS_STORAGE_KEY = 'st_remesas_call_logs_v1';

const OUTCOME_OPTIONS: Array<{
  value: CallOutcome;
  label: string;
  activeClass: string;
}> = [
  {
    value: 'interesado',
    label: 'Interesado',
    activeClass: 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200',
  },
  {
    value: 'contesto',
    label: 'Contestó',
    activeClass: 'border-teal-400/70 bg-teal-500/20 text-teal-200',
  },
  {
    value: 'volver_a_llamar',
    label: 'Volver a llamar',
    activeClass: 'border-amber-400/70 bg-amber-500/20 text-amber-200',
  },
  {
    value: 'no_contesto',
    label: 'No contestó',
    activeClass: 'border-slate-500/80 bg-slate-700/40 text-slate-200',
  },
  {
    value: 'incorrecto',
    label: 'No existe / Mal',
    activeClass: 'border-rose-400/70 bg-rose-500/20 text-rose-200',
  },
];

export function loadAllCallLogs(): Record<string, SavedCallLog> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(CALL_LOGS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCallLogEntry(recordId: string, entry: SavedCallLog): Record<string, SavedCallLog> {
  const all = loadAllCallLogs();
  all[recordId] = entry;
  try {
    window.localStorage.setItem(CALL_LOGS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
  return all;
}

export function getOutcomeLabel(outcome?: CallOutcome): string {
  if (!outcome) return '';
  return OUTCOME_OPTIONS.find((o) => o.value === outcome)?.label || '';
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildWhatsAppUrl(phone: string, country?: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    const prefix = (country || '').toUpperCase() === 'MX' ? '52' : '1';
    return `https://wa.me/${prefix}${digits}`;
  }
  return `https://wa.me/${digits}`;
}

interface CallTimerProps {
  callStartedAt: number;
  recordId: string;
}

const CallTimer: React.FC<CallTimerProps> = React.memo(({ callStartedAt, recordId }) => {
  const [elapsedSec, setElapsedSec] = useState(() =>
    Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000))
  );
  const [timerPaused, setTimerPaused] = useState(false);

  useEffect(() => {
    setElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    setTimerPaused(false);
  }, [callStartedAt, recordId]);

  useEffect(() => {
    if (timerPaused) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerPaused]);

  return (
    <>
      <span className="inline-flex items-center gap-1 rounded-md border border-[#39ff14]/40 bg-[#39ff14]/10 px-2 py-0.5 font-mono text-xs font-semibold text-[#e8ff47] tabular-nums">
        <Clock className="h-3 w-3 text-[#39ff14]" />
        {formatElapsed(elapsedSec)}
      </span>
      <button
        type="button"
        onClick={() => setTimerPaused((p) => !p)}
        title={timerPaused ? 'Reanudar cronómetro' : 'Pausar cronómetro'}
        aria-label={timerPaused ? 'Reanudar cronómetro' : 'Pausar cronómetro'}
        className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-[#39ff14]/60 hover:text-white"
      >
        {timerPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
      </button>
      <button
        type="button"
        onClick={() => setElapsedSec(0)}
        title="Reiniciar cronómetro"
        aria-label="Reiniciar cronómetro"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-[#39ff14]/60 hover:text-white"
      >
        <RotateCcw className="h-3 w-3" />
      </button>
    </>
  );
});

interface CallSidebarDockProps {
  record: DirectoryRecord;
  resolvedLocation?: ResolvedLocation | null;
  callStartedAt: number;
  isMapCompressed: boolean;
  onToggleMapCompressed: () => void;
  onEndCall: () => void;
  onRedial: (record: DirectoryRecord) => void;
  onStartRoute: (record: DirectoryRecord) => void;
  savedLog?: SavedCallLog;
  onSaveLog: (recordId: string, log: SavedCallLog) => void;
}

export const CallSidebarDock: React.FC<CallSidebarDockProps> = React.memo(({
  record,
  resolvedLocation,
  callStartedAt,
  isMapCompressed,
  onToggleMapCompressed,
  onEndCall,
  onRedial,
  onStartRoute,
  savedLog,
  onSaveLog,
}) => {
  const [copiedField, setCopiedField] = useState<'phone' | 'address' | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | undefined>(savedLog?.outcome);
  const [note, setNote] = useState(savedLog?.note || '');
  const [contactName, setContactName] = useState(savedLog?.contactName || '');
  const [isDirty, setIsDirty] = useState(false);

  const saveTimerRef = React.useRef<number | null>(null);
  const latestDraftRef = React.useRef({
    recordId: record.id,
    outcome: savedLog?.outcome,
    note: savedLog?.note || '',
    contactName: savedLog?.contactName || '',
  });

  // Sync local editor fields when switching the active call record
  useEffect(() => {
    setOutcome(savedLog?.outcome);
    setNote(savedLog?.note || '');
    setContactName(savedLog?.contactName || '');
    setIsDirty(false);
    latestDraftRef.current = {
      recordId: record.id,
      outcome: savedLog?.outcome,
      note: savedLog?.note || '',
      contactName: savedLog?.contactName || '',
    };
  }, [record.id]);

  // Flush any pending debounced save on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        const d = latestDraftRef.current;
        onSaveLog(d.recordId, {
          outcome: d.outcome,
          note: d.note,
          contactName: d.contactName,
          updatedAt: Date.now(),
        });
      }
    };
  }, [onSaveLog]);

  const providers = useMemo(() => getRecordProviders(record), [record]);
  const fullAddress = useMemo(() => buildFullAddress(record), [record]);
  const hasOwner = hasOwnerName(record);
  const cleanTelHref = useMemo(() => {
    const raw = (record.phone || '').trim();
    if (!raw) return '';
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return '';
    return raw.startsWith('+') ? `tel:+${digits}` : `tel:${digits}`;
  }, [record.phone]);
  const whatsappUrl = record.phone ? buildWhatsAppUrl(record.phone, record.country) : '';

  const safeCoords = useMemo(() => {
    const rawLat = resolvedLocation?.lat ?? record.lat;
    const rawLng = resolvedLocation?.lng ?? record.lng;
    const lat = typeof rawLat === 'number' ? rawLat : Number(rawLat);
    const lng = typeof rawLng === 'number' ? rawLng : Number(rawLng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
      return { lat, lng };
    }
    return null;
  }, [resolvedLocation?.lat, resolvedLocation?.lng, record.lat, record.lng]);

  const googleMapsUrl =
    resolvedLocation?.googleMapsURI ||
    record.profiles?.google_maps ||
    (safeCoords
      ? `https://www.google.com/maps/search/?api=1&query=${safeCoords.lat},${safeCoords.lng}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          `${record.name} ${fullAddress}`
        )}`);

  const flushSaveNow = (override?: Partial<SavedCallLog>) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const merged: SavedCallLog = {
      outcome: override?.outcome !== undefined ? override.outcome : latestDraftRef.current.outcome,
      note: override?.note !== undefined ? override.note : latestDraftRef.current.note,
      contactName:
        override?.contactName !== undefined
          ? override.contactName
          : latestDraftRef.current.contactName,
      updatedAt: Date.now(),
    };
    latestDraftRef.current = {
      recordId: record.id,
      outcome: merged.outcome,
      note: merged.note || '',
      contactName: merged.contactName || '',
    };
    setIsDirty(false);
    onSaveLog(record.id, merged);
  };

  const scheduleDebouncedSave = (next: Partial<SavedCallLog>) => {
    latestDraftRef.current = {
      recordId: record.id,
      outcome: next.outcome !== undefined ? next.outcome : latestDraftRef.current.outcome,
      note: next.note !== undefined ? next.note : latestDraftRef.current.note,
      contactName:
        next.contactName !== undefined ? next.contactName : latestDraftRef.current.contactName,
    };
    setIsDirty(true);
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const d = latestDraftRef.current;
      setIsDirty(false);
      onSaveLog(d.recordId, {
        outcome: d.outcome,
        note: d.note,
        contactName: d.contactName,
        updatedAt: Date.now(),
      });
    }, 450);
  };

  const handleCopy = async (kind: 'phone' | 'address', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <aside
      id="barra-llamada-activa"
      aria-label="Barra lateral de ficha en llamada"
      className="flex flex-col overflow-hidden rounded-2xl border border-[#39ff14]/45 bg-[#060b14] shadow-[0_14px_40px_rgba(0,0,0,0.65),0_0_24px_-6px_rgba(57,255,20,0.22)]"
    >
      {/* Live Call Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#39ff14]/25 bg-gradient-to-r from-[#092012] via-[#07131e] to-[#060b14] px-4 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#39ff14] shadow-[0_0_10px_#39ff14]" />
          </span>
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#e8ff47]">
            En llamada
          </span>
          <CallTimer callStartedAt={callStartedAt} recordId={record.id} />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMapCompressed}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/80 bg-[#0b1320] px-2.5 text-[11px] font-medium text-[#00f5ff] transition-colors hover:border-[#00f5ff]/60 hover:text-white"
          >
            {isMapCompressed ? (
              <>
                <Maximize2 className="h-3 w-3" />
                <span>Ver mapa</span>
              </>
            ) : (
              <>
                <MapIcon className="h-3 w-3" />
                <span>Comprimir mapa</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onEndCall}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-rose-500/45 bg-rose-500/15 px-2.5 text-[11px] font-semibold text-rose-200 transition-colors hover:bg-rose-500/25"
          >
            <PhoneOff className="h-3 w-3" />
            <span>Colgar</span>
          </button>
        </div>
      </div>

      {/* Selected Business Complete Ficha */}
      <div className="max-h-[72vh] space-y-3.5 overflow-y-auto p-4">
        {/* Title + Origin + Owner */}
        <div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="rounded-md border border-teal-500/35 bg-teal-500/10 px-2 py-0.5 font-medium text-teal-300">
              {getOriginDisplayLabel(record.origin)}
            </span>
            <span className="rounded-md border border-slate-700/80 bg-slate-900/80 px-2 py-0.5 text-slate-300">
              {getRemittanceStatusLabel(record.remittance_status)}
            </span>
            {record.category && (
              <span className="rounded-md border border-slate-800 bg-slate-900/60 px-2 py-0.5 text-slate-400">
                {record.category}
              </span>
            )}
          </div>

          <h3 className="mt-2 text-base font-bold leading-snug text-white">
            {record.name}
          </h3>

          {hasOwner && (
            <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-lime-400/35 bg-lime-400/10 px-2.5 py-1 text-xs">
              <span className="text-slate-300">Propietario:</span>
              <span className="owner-lumen font-bold">
                {record.owner} 🤑💸💵
              </span>
            </div>
          )}
        </div>

        {/* Big Phone Callout & Quick Dial Actions */}
        <div className="rounded-xl border border-emerald-500/30 bg-[#0d1824] p-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Teléfono del comercio
          </div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-lg font-bold tracking-tight text-emerald-300">
              {record.phone || 'Sin teléfono publicado'}
            </span>
            {record.phone && cleanTelHref && (
              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={cleanTelHref}
                  onClick={() => onRedial(record)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#39ff14] px-3 text-xs font-extrabold text-slate-950 transition-all hover:brightness-110"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  <span>Marcar</span>
                </a>
                {whatsappUrl && (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>WhatsApp</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopy('phone', record.phone || '')}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  {copiedField === 'phone' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Full Address & Location Details */}
        <div className="rounded-xl border border-slate-800/90 bg-[#0d1420] p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
              <div className="min-w-0 text-xs leading-relaxed text-slate-200">
                <div className="font-medium text-white">
                  {record.address || 'Dirección no especificada'}
                </div>
                <div className="text-slate-400">
                  {[record.city, record.state, record.postal_code, record.country]
                    .filter(Boolean)
                    .join(', ')}
                </div>
                {safeCoords && (
                  <div className="mt-0.5 font-mono text-[10px] text-emerald-300/85">
                    GPS: {safeCoords.lat.toFixed(5)}, {safeCoords.lng.toFixed(5)}
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy('address', fullAddress)}
              title="Copiar dirección"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 text-[11px] text-slate-300 hover:text-white"
            >
              {copiedField === 'address' ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onStartRoute(record)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/25"
            >
              <Navigation className="h-3 w-3" />
              <span>Trazar ruta</span>
            </button>
            <a
              href={googleMapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-200 hover:border-slate-500"
            >
              <ExternalLink className="h-3 w-3" />
              <span>Google Maps</span>
            </a>
            {record.website && (
              <a
                href={record.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/50"
              >
                <Globe className="h-3 w-3" />
                <span>Sitio web</span>
              </a>
            )}
          </div>
        </div>

        {/* Remittance Providers & Source Metadata */}
        <div className="rounded-xl border border-slate-800/90 bg-[#0d1420] p-3 space-y-2">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Remesadoras y fuente
          </div>
          {providers.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {providers.map((prov) => (
                <span
                  key={prov}
                  className="rounded-md border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-medium text-cyan-200"
                >
                  {prov}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Remesadora por confirmar durante la llamada
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-slate-400">
            <span className="font-mono text-slate-500">ID: {record.id}</span>
            {record.drive_source && (
              <span className="truncate">Fuente: {record.drive_source}</span>
            )}
            {record.evidence_url && record.evidence_url.startsWith('http') && (
              <a
                href={record.evidence_url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-teal-300 underline hover:text-teal-200"
              >
                Ver evidencia ↗
              </a>
            )}
          </div>
        </div>

        {/* Live Call Outcome & Notes (persisted in localStorage) */}
        <div className="rounded-xl border border-slate-800/90 bg-[#0d1420] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              <StickyNote className="h-3.5 w-3.5 text-teal-400" />
              Bitácora rápida de llamada
            </span>
            {isDirty ? (
              <span className="text-[10px] text-amber-300">Guardando…</span>
            ) : savedLog?.updatedAt ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                <CheckCircle2 className="h-3 w-3" />
                Guardado
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {OUTCOME_OPTIONS.map((opt) => {
              const active = outcome === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    const nextOutcome = active ? undefined : opt.value;
                    setOutcome(nextOutcome);
                    flushSaveNow({ outcome: nextOutcome });
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? opt.activeClass
                      : 'border-slate-700/80 bg-slate-900/70 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            <label className="block">
              <span className="mb-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
                <UserCheck className="h-3 w-3 text-lime-300" />
                Persona que contestó / Dueño confirmado
              </span>
              <input
                type="text"
                value={contactName}
                onChange={(e) => {
                  const val = e.target.value;
                  setContactName(val);
                  scheduleDebouncedSave({ contactName: val });
                }}
                onBlur={() => flushSaveNow()}
                placeholder="Ej. Sr. Juan Pérez (dueño)"
                className="w-full rounded-lg border border-slate-700/80 bg-[#070c13] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-[#39ff14] focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] text-slate-400">
                Notas durante la llamada
              </span>
              <textarea
                rows={3}
                value={note}
                onChange={(e) => {
                  const val = e.target.value;
                  setNote(val);
                  scheduleDebouncedSave({ note: val });
                }}
                onBlur={() => flushSaveNow()}
                placeholder="Horario del dueño, remesadoras que manejan, seguimiento..."
                className="w-full resize-none rounded-lg border border-slate-700/80 bg-[#070c13] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-[#39ff14] focus:outline-none"
              />
            </label>
          </div>
        </div>
      </div>
    </aside>
  );
});
