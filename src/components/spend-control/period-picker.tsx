import { useState } from "react";
import { CalendarRange, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { rangeLabel } from "@/lib/spend-control/engine";
import { isDate, periodPresets, rangeDays, sameRange, shiftRange } from "@/lib/spend-control/period";
import type { SpendRange } from "@/lib/spend-control/types";
import { btnPrimarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";

const iconBtn =
  "sc-glass-lite inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] disabled:pointer-events-none disabled:opacity-40";

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Seletor de período: ‹ [período] › + popover com atalhos e datas livres.
 */
export function PeriodPicker({
  range,
  onChange,
  today,
  closingDate,
}: {
  range: SpendRange;
  onChange: (next: SpendRange) => void;
  today: string;
  /** fechamento da fatura aberta, pro atalho "Ciclo da fatura" */
  closingDate?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const presets = periodPresets(today, closingDate);
  const active = presets.find((p) => sameRange(p.range, range));
  const days = rangeDays(range);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
      <button type="button" className={iconBtn} onClick={() => onChange(shiftRange(range, -1))} aria-label="Período anterior">
        <ChevronLeft className="size-4" aria-hidden />
      </button>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          className="sc-glass-lite inline-flex !h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border border-[var(--sc-glass-border)] px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] sm:w-60 sm:flex-none"
          aria-label={`Período: ${rangeLabel(range)}. Trocar período`}
        >
          <CalendarRange className="size-4 shrink-0 text-[var(--sc-neon-ink)]" aria-hidden />
          <span className="truncate">{capitalize(rangeLabel(range))}</span>
        </PopoverTrigger>
        <PopoverContent align="center" className="sc-root w-[min(92vw,340px)] rounded-3xl border-[var(--sc-glass-border)] p-3">
          <PeriodPanel
            key={`${range.from}:${range.to}`}
            range={range}
            presets={presets}
            activeKey={active?.key ?? null}
            onPick={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
          <p className="mt-2 px-1 text-[11px] text-muted-foreground">
            {days} dia{days === 1 ? "" : "s"} · orçamentos do mês entram proporcionais ao período.
          </p>
        </PopoverContent>
      </Popover>

      <button type="button" className={iconBtn} onClick={() => onChange(shiftRange(range, 1))} aria-label="Próximo período">
        <ChevronRight className="size-4" aria-hidden />
      </button>
    </div>
  );
}

function PeriodPanel({
  range,
  presets,
  activeKey,
  onPick,
}: {
  range: SpendRange;
  presets: ReturnType<typeof periodPresets>;
  activeKey: string | null;
  onPick: (next: SpendRange) => void;
}) {
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const valid = isDate(from) && isDate(to) && from <= to;

  return (
    <div>
      <p className="px-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Atalhos</p>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {presets.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => onPick(p.range)}
            className={cn(
              "flex min-h-10 items-center justify-between gap-2 rounded-xl px-3 text-left text-sm transition-colors",
              activeKey === p.key
                ? "bg-[var(--sc-neon-soft)] font-semibold text-[var(--sc-neon-ink)]"
                : "bg-muted/40 hover:bg-muted/70",
            )}
          >
            <span className="truncate">{p.label}</span>
            {activeKey === p.key && <Check className="size-3.5 shrink-0" aria-hidden />}
          </button>
        ))}
      </div>

      <p className="mt-4 px-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
        Escolher datas
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block px-1 text-[11px] text-muted-foreground">De</span>
          <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-10" />
        </label>
        <label className="block">
          <span className="mb-1 block px-1 text-[11px] text-muted-foreground">Até</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-10" />
        </label>
      </div>
      <button
        type="button"
        disabled={!valid}
        onClick={() => valid && onPick({ from, to })}
        className={cn(btnPrimarySm, "mt-3 min-h-10 w-full")}
      >
        Ver esse período
      </button>
    </div>
  );
}
