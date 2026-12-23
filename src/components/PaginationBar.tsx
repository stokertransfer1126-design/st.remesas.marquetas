import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CornerDownLeft,
} from 'lucide-react';

interface PaginationBarProps {
  page: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  compact?: boolean;
}

function buildPageWindow(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  if (start > 2) {
    pages.push('ellipsis');
  }

  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }

  if (end < total - 1) {
    pages.push('ellipsis');
  }

  pages.push(total);
  return pages;
}

export const PaginationBar: React.FC<PaginationBarProps> = React.memo(
  ({ page, totalPages, onPageChange, compact = false }) => {
    const [jumpValue, setJumpValue] = useState(String(page));

    useEffect(() => {
      setJumpValue(String(page));
    }, [page]);

    const pageWindow = useMemo(
      () => buildPageWindow(page, totalPages),
      [page, totalPages]
    );

    if (totalPages <= 1) return null;

    const commitJump = (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      const parsed = Number.parseInt(jumpValue.replace(/\D/g, ''), 10);
      if (!Number.isFinite(parsed)) {
        setJumpValue(String(page));
        return;
      }
      const clamped = Math.max(1, Math.min(totalPages, parsed));
      setJumpValue(String(clamped));
      if (clamped !== page) {
        onPageChange(clamped);
      }
    };

    if (compact) {
      return (
        <form
          onSubmit={commitJump}
          aria-label="Ir rápido a página"
          className="inline-flex items-center gap-1 rounded-lg border border-slate-800/90 bg-[#060a12] px-1.5 py-0.5 text-[11px]"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            aria-label="Página anterior"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-300 transition-colors hover:bg-slate-800 hover:text-[#39ff14] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="text-slate-400">Pág.</span>
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            aria-label="Número de página"
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value.replace(/\D/g, ''))}
            onFocus={(e) => e.currentTarget.select()}
            className="h-6 w-12 rounded border border-slate-700/80 bg-[#02050a] px-1.5 text-center font-mono text-[11px] font-semibold text-[#e8ff47] tabular-nums focus:border-[#39ff14] focus:outline-none"
          />
          <span className="font-mono text-slate-500 tabular-nums">
            /{totalPages.toLocaleString('es-MX')}
          </span>
          <button
            type="submit"
            title="Ir a esta página"
            className="inline-flex h-6 items-center rounded bg-[#39ff14]/15 px-1.5 font-semibold text-[#39ff14] transition-colors hover:bg-[#39ff14] hover:text-slate-950"
          >
            Ir
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            aria-label="Página siguiente"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-300 transition-colors hover:bg-slate-800 hover:text-[#39ff14] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </form>
      );
    }

    return (
      <nav
        aria-label="Paginación de resultados"
        className="surface-card mt-5 flex flex-col gap-3 rounded-2xl px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      >
        {/* Prev / Numbered Pages / Next */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(1)}
            title="Primera página"
            aria-label="Primera página"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#050911] text-slate-300 transition-colors hover:border-[#39ff14]/50 hover:text-[#39ff14] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronsLeft className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-800 bg-[#050911] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#39ff14]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden xs:inline sm:inline">Anterior</span>
          </button>

          <div className="flex items-center gap-1 px-0.5">
            {pageWindow.map((entry, idx) =>
              entry === 'ellipsis' ? (
                <span
                  key={`ellipsis-${idx}`}
                  className="px-1.5 font-mono text-xs text-slate-500"
                  aria-hidden="true"
                >
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  onClick={() => {
                    if (entry !== page) onPageChange(entry);
                  }}
                  aria-current={entry === page ? 'page' : undefined}
                  className={`inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-lg px-2 font-mono text-xs font-bold tabular-nums transition-colors ${
                    entry === page
                      ? 'border border-[#39ff14] bg-[#39ff14] text-slate-950 shadow-[0_0_14px_-2px_rgba(57,255,20,0.85)]'
                      : 'border border-slate-800/90 bg-[#050911] text-slate-300 hover:border-[#00f5ff]/50 hover:text-white'
                  }`}
                >
                  {entry.toLocaleString('es-MX')}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-800 bg-[#050911] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-[#39ff14]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
          >
            <span className="hidden xs:inline sm:inline">Siguiente</span>
            <ChevronRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(totalPages)}
            title="Última página"
            aria-label="Última página"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#050911] text-slate-300 transition-colors hover:border-[#39ff14]/50 hover:text-[#39ff14] disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ChevronsRight className="h-4 w-4" />
          </button>
        </div>

        {/* Direct Page Number Jump Form */}
        <form
          onSubmit={commitJump}
          className="flex items-center justify-center gap-2 border-t border-slate-800/70 pt-2.5 sm:justify-end sm:border-t-0 sm:pt-0"
        >
          <label
            htmlFor="jump-page-input"
            className="text-xs font-medium text-slate-400 whitespace-nowrap"
          >
            Ir a página
          </label>
          <input
            id="jump-page-input"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={jumpValue}
            onChange={(e) => setJumpValue(e.target.value.replace(/\D/g, ''))}
            onFocus={(e) => e.currentTarget.select()}
            aria-label="Escribir número de página"
            className="h-9 w-16 rounded-lg border border-[#39ff14]/35 bg-[#03060c] px-2 text-center font-mono text-xs font-bold text-[#e8ff47] tabular-nums focus:border-[#39ff14] focus:outline-none"
          />
          <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
            de {totalPages.toLocaleString('es-MX')}
          </span>
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1 rounded-lg bg-[#39ff14] px-3 text-xs font-extrabold text-slate-950 transition-all hover:brightness-110 active:scale-[0.98]"
          >
            <span>Ir</span>
            <CornerDownLeft className="h-3.5 w-3.5" />
          </button>
        </form>
      </nav>
    );
  }
);
