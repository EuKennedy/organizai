/**
 * Controle de Gastos — seção "Relacionamento".
 *
 * Orçamento do casal no mês (padrão R$ 1.500), dates integrados no dia em que
 * aconteceram, lançamentos marcados como relacionamento e o caminho pra marcar
 * novos dias. Todo número vem de `summary`/`api`; toda escrita passa por `api`.
 */
import { errorMessage, parseMoney } from "@/lib/spend-control/input";
import { useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  CalendarHeart,
  CalendarPlus,
  Check,
  ChevronRight,
  Heart,
  Info,
  Loader2,
  Pencil,
  Receipt,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { NeonAreaChart, NeonBarChart, RingGauge } from "@/components/spend-control/charts";
import {
  EmptyGlass,
  GlassBadge,
  GlassCard,
  GlassSkeleton,
  GlassTabs,
  NeonNumber,
  ProgressBar,
  SectionTitle,
  StatusPill,
} from "@/components/spend-control/glass";
import type { StatusTone } from "@/components/spend-control/glass";
import { SPEND_GROUPS, dayOfMonth, formatBRL, formatBRLCompact, monthLabel, weekdayShort } from "@/lib/spend-control/engine";
import type { DaySummary, SectionProps, SpendControlApi, SpendGroup, SpendTx } from "@/lib/spend-control/types";
import { btnPrimarySm, btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { DateIdea } from "@/types";

// ---------------------------------------------------------------------------
// helpers (não exportados: o arquivo só exporta componente)
// ---------------------------------------------------------------------------

function toDraft(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
}

function costOf(date: DateIdea): number {
  const n = Number(date.actual_cost ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function dayLabel(date: string, weekday: number): string {
  return `${weekdayShort(weekday)}, dia ${dayOfMonth(date)}`;
}

function pctLabel(fraction: number): string {
  if (!Number.isFinite(fraction)) return "—";
  return `${Math.round(fraction * 100)}%`;
}

interface WeekBucket {
  label: string;
  total: number;
  count: number;
  current: boolean;
}

/** Semanas de calendário (seg→dom) recortadas no mês. */
function buildWeeks(days: ReadonlyArray<DaySummary>, today: string): WeekBucket[] {
  const weeks: { first: number; last: number; total: number; count: number; current: boolean }[] = [];
  for (const day of days) {
    const dom = dayOfMonth(day.date);
    let bucket = weeks[weeks.length - 1];
    if (bucket === undefined || day.weekday === 1) {
      bucket = { first: dom, last: dom, total: 0, count: 0, current: false };
      weeks.push(bucket);
    }
    bucket.last = dom;
    bucket.total += day.relationship;
    if (day.relationship > 0) bucket.count += 1;
    if (day.date === today) bucket.current = true;
  }
  return weeks.map((w) => ({
    label: w.first === w.last ? String(w.first) : `${w.first}–${w.last}`,
    total: Math.round(w.total * 100) / 100,
    count: w.count,
    current: w.current,
  }));
}

const INLINE_ICON_BTN =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50";

// ---------------------------------------------------------------------------
// DateCostEditor — valor real de um date, editável no lugar
// ---------------------------------------------------------------------------
function DateCostEditor({
  date,
  api,
  alwaysOpen = false,
}: {
  date: DateIdea;
  api: SpendControlApi;
  alwaysOpen?: boolean;
}) {
  const cost = costOf(date);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const open = alwaysOpen || editing;

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = draft.trim();
    const value = trimmed === "" ? null : parseMoney(trimmed);
    if (trimmed !== "" && value === null) {
      toast.error("Valor inválido. Usa algo como 120 ou 89,90.");
      return;
    }
    if (alwaysOpen && value === null) {
      toast.error("Coloca quanto vocês gastaram nesse date.");
      return;
    }
    setBusy(true);
    try {
      await api.updateDateCost(date.id, value);
      toast.success(value === null ? `Valor de "${date.name}" removido.` : `${date.name}: ${formatBRL(value)} anotado.`);
      setEditing(false);
      setDraft("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(toDraft(cost));
          setEditing(true);
        }}
        aria-label={cost > 0 ? `Editar valor de ${date.name}` : `Informar valor de ${date.name}`}
        className={cn(
          "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors",
          cost > 0
            ? "sc-num text-foreground hover:bg-[var(--sc-neon-soft)]"
            : "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)] hover:brightness-110",
        )}
      >
        {cost > 0 ? formatBRL(cost) : "Informar valor"}
        <Pencil className="size-3 opacity-60" aria-hidden="true" />
      </button>
    );
  }

  return (
    <form onSubmit={save} className="flex shrink-0 items-center gap-1">
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
          R$
        </span>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          inputMode="decimal"
          placeholder="0,00"
          autoFocus={!alwaysOpen}
          disabled={busy}
          aria-label={`Quanto gastaram em ${date.name}`}
          className="sc-num h-10 w-28 pl-9 text-right"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        aria-label="Salvar valor"
        className={cn(INLINE_ICON_BTN, "bg-primary text-primary-foreground hover:brightness-110")}
      >
        <Check className="size-4" aria-hidden="true" />
      </button>
      {!alwaysOpen && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setEditing(false)}
          aria-label="Cancelar"
          className={cn(INLINE_ICON_BTN, "text-muted-foreground hover:bg-muted/50 hover:text-foreground")}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// DayExpenseFinder — "Buscar gastos do dia": escolhe os lançamentos do rolê,
// soma, grava no date e marca como relacionamento (regra do max: não conta 2x)
// ---------------------------------------------------------------------------

/** Grupos que costumam ser gasto de date — já vêm marcados. */
const DATE_LIKE_GROUPS = new Set<SpendGroup>(["eating_out", "leisure", "delivery", "ride", "travel"]);

function finderCandidates(day: DaySummary): SpendTx[] {
  return day.transactions
    .filter((t) => t.type === "expense" && t.counts)
    .sort((a, b) => b.amount - a.amount);
}

function DayExpenseFinder({
  date,
  day,
  nextDay,
  api,
  onClose,
}: {
  date: DateIdea;
  day: DaySummary;
  nextDay: DaySummary | null;
  api: SpendControlApi;
  onClose: () => void;
}) {
  const sameDay = useMemo(() => finderCandidates(day), [day]);
  const following = useMemo(() => (nextDay ? finderCandidates(nextDay) : []), [nextDay]);
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(sameDay.filter((t) => t.relationship || DATE_LIKE_GROUPS.has(t.group)).map((t) => t.id)),
  );
  const [busy, setBusy] = useState(false);

  const all = [...sameDay, ...following];
  const total = Math.round(all.filter((t) => selected.has(t.id)).reduce((s, t) => s + t.amount, 0) * 100) / 100;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function apply() {
    if (total <= 0 || busy) return;
    setBusy(true);
    try {
      await api.updateDateCost(date.id, total);
      // Marca como relacionamento sem desmarcar o que já estava marcado no dia.
      const note = `Date: ${date.name}`;
      for (const d of [day, nextDay]) {
        if (!d) continue;
        const picked = d.transactions.filter((t) => selected.has(t.id)).map((t) => t.id);
        if (picked.length === 0) continue;
        const already = d.transactions.filter((t) => t.relationship).map((t) => t.id);
        const ids = Array.from(new Set([...already, ...picked]));
        await api.setRelationshipForDay(d.date, ids, d.review?.relationship_note ?? note);
      }
      toast.success(`${date.name}: ${formatBRL(total)} anotado e marcado como relacionamento.`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const row = (t: SpendTx) => {
    const meta = SPEND_GROUPS[t.group];
    const checked = selected.has(t.id);
    return (
      <li key={t.id}>
        <label
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors",
            checked ? "bg-[var(--sc-neon-soft)]" : "hover:bg-muted/40",
          )}
        >
          <input
            type="checkbox"
            checked={checked}
            onChange={() => toggle(t.id)}
            className="size-4 shrink-0 accent-[var(--primary)]"
          />
          <span aria-hidden="true" className="text-base leading-none">
            {meta.emoji}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{t.label}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              {meta.label}
              {t.relationship ? " · já marcado" : ""}
            </span>
          </span>
          <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(t.amount)}</span>
        </label>
      </li>
    );
  };

  return (
    <div className="mt-1 w-full basis-full rounded-2xl border border-[var(--sc-neon-soft)] bg-background/40 p-3">
      {all.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">
          Nenhum gasto lançado em {dayLabel(day.date, day.weekday)}
          {nextDay ? " nem no dia seguinte" : ""}. Se foi em dinheiro ou outro banco, digita o valor acima.
        </p>
      ) : (
        <>
          <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {dayLabel(day.date, day.weekday)}
          </p>
          {sameDay.length > 0 ? (
            <ul className="mt-1 space-y-0.5">{sameDay.map(row)}</ul>
          ) : (
            <p className="px-1 py-1.5 text-xs text-muted-foreground">Nada lançado nesse dia.</p>
          )}
          {nextDay && following.length > 0 && (
            <>
              <p className="mt-3 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {dayLabel(nextDay.date, nextDay.weekday)} · o cartão às vezes lança depois
              </p>
              <ul className="mt-1 space-y-0.5">{following.map(row)}</ul>
            </>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
            <span className="text-xs text-muted-foreground">
              {selected.size} selecionado{selected.size === 1 ? "" : "s"} ·{" "}
              <span className="sc-num font-semibold text-foreground">{formatBRL(total)}</span>
            </span>
            <span className="flex gap-2">
              <button type="button" onClick={onClose} className={cn(btnSecondarySm, "min-h-10")}>
                Fechar
              </button>
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy || total <= 0}
                className={cn(btnPrimarySm, "min-h-10")}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                Usar {formatBRL(total)}
              </button>
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function MissingCostRow({
  date,
  day,
  nextDay,
  api,
}: {
  date: DateIdea;
  day: DaySummary;
  nextDay: DaySummary | null;
  api: SpendControlApi;
}) {
  const [finding, setFinding] = useState(false);
  return (
    <li className="sc-glass-lite flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
      <DateTile day={day} />
      <span className="min-w-0 flex-1 basis-32">
        <span className="block truncate text-sm font-semibold">{date.name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {date.place_name ?? date.address ?? dayLabel(day.date, day.weekday)}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 max-sm:basis-full">
        <button
          type="button"
          onClick={() => setFinding((v) => !v)}
          aria-expanded={finding}
          className={cn(btnSecondarySm, "min-h-10")}
        >
          <Search className="size-3.5" aria-hidden="true" />
          Buscar gastos do dia
        </button>
        <DateCostEditor date={date} api={api} alwaysOpen />
      </span>
      {finding && (
        <DayExpenseFinder date={date} day={day} nextDay={nextDay} api={api} onClose={() => setFinding(false)} />
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// BudgetEditor — orçamento do mês + padrão
// ---------------------------------------------------------------------------
function BudgetEditor({
  api,
  month,
  budget,
  defaultBudget,
  hasOverride,
}: {
  api: SpendControlApi;
  month: string;
  budget: number;
  defaultBudget: number;
  hasOverride: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  function readDraft(): number | null {
    const value = parseMoney(draft);
    if (value === null || value <= 0) {
      toast.error("Coloca um valor maior que zero, tipo 1500.");
      return null;
    }
    return value;
  }

  async function run(task: () => Promise<void>, success: string) {
    setBusy(true);
    try {
      await task();
      toast.success(success);
      setEditing(false);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function saveMonth(event: FormEvent) {
    event.preventDefault();
    const value = readDraft();
    if (value === null) return;
    void run(
      () => api.upsertMonth(month, { relationship_budget: value }),
      `Orçamento de ${monthLabel(month)}: ${formatBRL(value)}.`,
    );
  }

  function saveDefault() {
    const value = readDraft();
    if (value === null) return;
    void run(async () => {
      await api.updateSettings({ relationship_monthly_budget: value });
      // sem isso o mês continuaria preso no valor antigo
      if (hasOverride) await api.upsertMonth(month, { relationship_budget: null });
    }, `Novo padrão do casal: ${formatBRL(value)} por mês.`);
  }

  function backToDefault() {
    void run(
      () => api.upsertMonth(month, { relationship_budget: null }),
      `${monthLabel(month)} voltou pro padrão de ${formatBRL(defaultBudget)}.`,
    );
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          onClick={() => {
            setDraft(toDraft(budget));
            setEditing(true);
          }}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[var(--sc-neon-ink)] transition-colors hover:bg-[var(--sc-neon-soft)]"
        >
          <Pencil className="size-3.5" aria-hidden="true" />
          Mudar orçamento
        </button>
        {hasOverride && (
          <button
            type="button"
            disabled={busy}
            onClick={backToDefault}
            className="inline-flex min-h-10 items-center rounded-full px-2 text-xs text-muted-foreground underline decoration-dotted underline-offset-4 transition-colors hover:text-foreground disabled:opacity-50"
          >
            Voltar pro padrão ({formatBRLCompact(defaultBudget)})
          </button>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={saveMonth} className="sc-glass-lite space-y-3 p-3">
      <label className="block text-xs font-medium text-muted-foreground" htmlFor="sc-rel-budget">
        Quanto vocês querem gastar juntos?
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
          R$
        </span>
        <Input
          id="sc-rel-budget"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          inputMode="decimal"
          placeholder="1500"
          autoFocus
          disabled={busy}
          className="sc-num h-11 pl-10 text-base font-semibold"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={cn(btnPrimarySm, "min-h-10")}>
          Só em {monthLabel(month).split(" de ")[0]}
        </button>
        <button type="button" disabled={busy} onClick={saveDefault} className={cn(btnSecondarySm, "min-h-10")}>
          Virar o padrão
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setEditing(false)}
          className="inline-flex min-h-10 items-center rounded-full px-3 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Cancelar
        </button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        O padrão hoje é {formatBRL(defaultBudget)} por mês e vale pra todo mês sem valor próprio.
      </p>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------
function MiniStat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="sc-glass-lite @container min-w-0 p-3">
      <p className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p className="sc-num mt-1 truncate text-[clamp(0.8125rem,13cqi,1.125rem)] font-semibold">{value}</p>
      {sub != null && <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{sub}</p>}
    </div>
  );
}

function DateTile({ day }: { day: DaySummary }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-11 shrink-0 flex-col items-center justify-center rounded-2xl bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]"
    >
      <span className="text-[9px] font-semibold uppercase leading-none tracking-wider">{weekdayShort(day.weekday)}</span>
      <span className="sc-num mt-0.5 text-base font-semibold leading-none">{dayOfMonth(day.date)}</span>
    </span>
  );
}

const TX_PREVIEW = 4;

function TimelineDay({
  day,
  api,
  onOpenDay,
}: {
  day: DaySummary;
  api: SpendControlApi;
  onOpenDay: (date: string) => void;
}) {
  const tagged = day.transactions.filter((tx) => tx.relationship && tx.counts && tx.type === "expense");
  const note = day.review?.relationship_note?.trim() ?? "";
  const both = day.datesCost > 0 && day.relationshipTx > 0;
  const parts: string[] = [];
  if (day.dates.length > 0) parts.push(day.dates.length === 1 ? "1 date" : `${day.dates.length} dates`);
  if (tagged.length > 0) parts.push(tagged.length === 1 ? "1 gasto marcado" : `${tagged.length} gastos marcados`);

  return (
    <li className="sc-glass-lite p-3">
      <button
        type="button"
        onClick={() => onOpenDay(day.date)}
        aria-label={`Abrir ${dayLabel(day.date, day.weekday)}: ${formatBRL(day.relationship)} de relacionamento`}
        className="flex min-h-11 w-full items-center gap-3 rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon)]"
      >
        <DateTile day={day} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {day.dates[0]?.name ?? (note !== "" ? note : "Gastos com a gente")}
          </span>
          <span className="block truncate text-[11px] text-muted-foreground">{parts.join(" · ")}</span>
        </span>
        <span className="sc-num sc-neon-text shrink-0 text-base font-semibold">{formatBRL(day.relationship)}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>

      {day.dates.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-[var(--sc-glass-border)] pt-2">
          {day.dates.map((date) => (
            <li key={date.id} className="flex items-center gap-2">
              <CalendarHeart className="size-4 shrink-0 text-[var(--sc-neon-ink)]" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{date.name}</span>
                {(date.place_name ?? date.address) && (
                  <span className="block truncate text-[11px] text-muted-foreground">
                    {date.place_name ?? date.address}
                  </span>
                )}
              </span>
              <DateCostEditor date={date} api={api} />
            </li>
          ))}
        </ul>
      )}

      {tagged.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-[var(--sc-glass-border)] pt-2">
          {tagged.slice(0, TX_PREVIEW).map((tx) => (
            <li key={tx.id} className="flex items-center gap-2 text-[13px]">
              <Receipt className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{tx.label}</span>
              <span className="sc-num shrink-0 text-muted-foreground">{formatBRL(tx.amount)}</span>
            </li>
          ))}
          {tagged.length > TX_PREVIEW && (
            <li className="pl-5 text-[11px] text-muted-foreground">
              + {tagged.length - TX_PREVIEW} no detalhe do dia
            </li>
          )}
        </ul>
      )}

      {note !== "" && (
        <p className="mt-2 border-l-2 border-[var(--sc-neon)] pl-2.5 font-serif text-[13px] italic text-foreground/80">
          {note}
        </p>
      )}

      {both && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Contou o maior: dates {formatBRL(day.datesCost)} × marcados {formatBRL(day.relationshipTx)}.
        </p>
      )}
    </li>
  );
}

function BreakdownRow({
  icon,
  label,
  value,
  max,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  max: number;
  tone: "accent" | "ok";
}) {
  return (
    <div>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-[var(--sc-neon-ink)]" aria-hidden="true">
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="sc-num shrink-0 font-semibold">{formatBRL(value)}</span>
      </div>
      <ProgressBar
        className="mt-2"
        value={value}
        max={max > 0 ? max : 1}
        tone={tone}
        overTone={null}
        size="sm"
        label={label}
        valueText={formatBRL(value)}
      />
    </div>
  );
}

type ChartMode = "cumulative" | "weeks";
const CHART_TABS: ReadonlyArray<{ value: ChartMode; label: string }> = [
  { value: "cumulative", label: "Acumulado" },
  { value: "weeks", label: "Por semana" },
];

const PICK_PREVIEW = 6;

// ---------------------------------------------------------------------------
// RelationshipSection
// ---------------------------------------------------------------------------
export function RelationshipSection({ summary, api, month, onOpenDay, onNavigate }: SectionProps) {
  const rel = summary.relationship;
  const today = api.input.today;
  const [chartMode, setChartMode] = useState<ChartMode>("cumulative");
  const [showAllPick, setShowAllPick] = useState(false);

  const monthRow = api.input.months.find((m) => m.month.slice(0, 7) === month);
  const hasOverride = monthRow?.relationship_budget != null;
  const defaultBudget = api.input.settings.relationship_monthly_budget;

  const pace = useMemo(() => {
    const totalDays = summary.days.length;
    let elapsed = 0;
    let weekendsLeft = 0;
    for (const day of summary.days) {
      if (day.date <= today) elapsed += 1;
      if (day.date >= today && day.weekday === 6) weekendsLeft += 1;
    }
    const isCurrent = summary.today !== null;
    const projected = isCurrent && elapsed > 0 ? (rel.spent / elapsed) * totalDays : rel.spent;
    const expected = totalDays > 0 ? (rel.budget * elapsed) / totalDays : 0;
    return {
      totalDays,
      elapsed,
      daysLeft: totalDays - elapsed,
      weekendsLeft,
      isCurrent,
      isFuture: elapsed === 0,
      projected: Math.round(projected * 100) / 100,
      expected,
    };
  }, [summary.days, summary.today, today, rel.spent, rel.budget]);

  const timeline = useMemo(() => [...rel.days].sort((a, b) => (a.date < b.date ? 1 : -1)), [rel.days]);

  const missingCost = useMemo(() => {
    const list: { day: DaySummary; date: DateIdea }[] = [];
    for (const day of summary.days) {
      for (const date of day.dates) {
        if (date.status === "done" && costOf(date) === 0) list.push({ day, date });
      }
    }
    return list.reverse();
  }, [summary.days]);

  const pickable = useMemo(
    () =>
      summary.days
        .filter((d) => d.date <= today && d.total > 0 && d.relationship === 0)
        .sort((a, b) => (a.date < b.date ? 1 : -1)),
    [summary.days, today],
  );

  const weeks = useMemo(() => buildWeeks(summary.days, today), [summary.days, today]);
  const currentWeek = weeks.find((w) => w.current)?.label ?? null;

  const cumulative = useMemo(
    () =>
      summary.cumulative.map((point) => ({
        day: String(point.day),
        gasto: point.relationship,
        ritmo: pace.totalDays > 0 ? Math.round(((rel.budget * point.day) / pace.totalDays) * 100) / 100 : 0,
      })),
    [summary.cumulative, rel.budget, pace.totalDays],
  );

  if (api.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando relacionamento">
        <GlassSkeleton className="h-72" />
        <GlassSkeleton className="h-40" />
        <GlassSkeleton className="h-56" />
      </div>
    );
  }

  const over = rel.remaining < 0;
  const tone: StatusTone = over ? "bad" : rel.pct >= 0.8 ? "warn" : "ok";
  const statusText = over ? "Passou do combinado" : rel.pct >= 0.8 ? "Chegando no limite" : "Dentro do combinado";
  const projectedOver = pace.projected > rel.budget;
  const perWeekend = !over && pace.isCurrent && pace.weekendsLeft > 0 ? rel.remaining / pace.weekendsLeft : null;
  const breakdownMax = Math.max(rel.datesCost, rel.taggedTx);
  const hasAnything = timeline.length > 0;
  const shownPick = showAllPick ? pickable : pickable.slice(0, PICK_PREVIEW);
  const monthName = monthLabel(month);

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------------------ gauge */}
      <GlassCard tone="tint" glow={over ? "bad" : "accent"} className="p-4 sm:p-6">
        <SectionTitle
          eyebrow={monthName}
          title="Gastos com"
          accent="a gente"
          action={<StatusPill tone={tone}>{statusText}</StatusPill>}
        />

        <div className="mt-5 grid items-center gap-5 sm:grid-cols-[auto_1fr] sm:gap-8">
          <RingGauge
            value={rel.spent}
            max={rel.budget > 0 ? rel.budget : 1}
            size={176}
            strokeWidth={14}
            className="mx-auto"
            ariaLabel={`${formatBRL(rel.spent)} de ${formatBRL(rel.budget)} do orçamento do relacionamento, ${pctLabel(rel.pct)}`}
          >
            <div className="text-center">
              <p className={cn("sc-num font-serif text-4xl italic leading-none", over ? "text-[var(--sc-bad)]" : "sc-neon-text")}>
                {pctLabel(rel.pct)}
              </p>
              <p className="mt-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                do orçamento
              </p>
            </div>
          </RingGauge>

          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Gasto no mês</p>
            <NeonNumber value={rel.spent} className="sc-num block text-4xl font-semibold leading-tight sm:text-5xl" />
            <p className="mt-1 text-sm text-muted-foreground">
              de <span className="sc-num font-semibold text-foreground">{formatBRL(rel.budget)}</span>
              {hasOverride ? ` só em ${monthName.split(" de ")[0]}` : " por mês"}
            </p>

            <ProgressBar
              className="mt-4"
              value={rel.spent}
              max={rel.budget > 0 ? rel.budget : 1}
              size="lg"
              marker={pace.isCurrent ? pace.expected : undefined}
              label="Orçamento do relacionamento usado"
              valueText={`${formatBRL(rel.spent)} de ${formatBRL(rel.budget)}`}
            />
            {pace.isCurrent && (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                O risquinho marca onde vocês estariam gastando igual todo dia ({formatBRLCompact(pace.expected)}).
              </p>
            )}

            <div className="mt-3">
              <BudgetEditor
                api={api}
                month={month}
                budget={rel.budget}
                defaultBudget={defaultBudget}
                hasOverride={hasOverride}
              />
            </div>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <MiniStat
            label={over ? "Passou" : "Sobra"}
            value={
              <span className={over ? "text-[var(--sc-bad)]" : "text-[var(--sc-ok)]"}>
                {formatBRL(Math.abs(rel.remaining))}
              </span>
            }
            sub={
              perWeekend !== null
                ? `${formatBRLCompact(perWeekend)} por sábado que falta`
                : pace.isCurrent
                  ? `${pace.daysLeft} ${pace.daysLeft === 1 ? "dia" : "dias"} pro mês virar`
                  : "no fechamento do mês"
            }
          />
          <MiniStat
            label={pace.isCurrent ? "No ritmo atual" : "Fechou em"}
            value={
              <span className={projectedOver ? "text-[var(--sc-warn)]" : undefined}>{formatBRL(pace.projected)}</span>
            }
            sub={
              pace.isFuture
                ? "mês ainda não começou"
                : projectedOver
                  ? `${formatBRLCompact(pace.projected - rel.budget)} acima do orçamento`
                  : `${formatBRLCompact(rel.budget - pace.projected)} de folga`
            }
          />
          <MiniStat
            label="Dias juntos"
            value={timeline.length}
            sub={timeline.length > 0 ? `média ${formatBRLCompact(rel.spent / timeline.length)} por dia` : "nenhum ainda"}
          />
          <MiniStat
            label="Dia mais caro"
            value={formatBRL(timeline.reduce((max, d) => Math.max(max, d.relationship), 0))}
            sub={(() => {
              const top = timeline.reduce<DaySummary | null>(
                (best, d) => (best === null || d.relationship > best.relationship ? d : best),
                null,
              );
              return top ? dayLabel(top.date, top.weekday) : "—";
            })()}
          />
        </div>

        {pace.isCurrent && pace.elapsed > 0 && (
          <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
            <TrendingUp className="mt-0.5 size-3.5 shrink-0 text-[var(--sc-neon-ink)]" aria-hidden="true" />
            <span>
              {projectedOver
                ? `Nesse ritmo o mês fecha em ${formatBRL(pace.projected)}, acima dos ${formatBRL(rel.budget)}. Vale segurar nos próximos rolês.`
                : `Nesse ritmo o mês fecha em ${formatBRL(pace.projected)}, dentro dos ${formatBRL(rel.budget)}.`}{" "}
              Conta com {pace.elapsed} de {pace.totalDays} dias.
            </span>
          </p>
        )}
      </GlassCard>

      {/* ------------------------------------------- breakdown + gráfico */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <GlassCard className="p-4 sm:p-5">
          <SectionTitle as="h3" title="De onde" accent="veio" />
          <div className="mt-4 space-y-4">
            <BreakdownRow
              icon={<CalendarHeart className="size-4" />}
              label="Dates feitos"
              value={rel.datesCost}
              max={breakdownMax}
              tone="accent"
            />
            <BreakdownRow
              icon={<Receipt className="size-4" />}
              label="Gastos marcados no extrato"
              value={rel.taggedTx}
              max={breakdownMax}
              tone="ok"
            />
          </div>
          <hr className="sc-neon-line my-4" />
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium">Conta no orçamento</span>
            <span className="sc-num sc-neon-text text-lg font-semibold">{formatBRL(rel.spent)}</span>
          </div>
          <p className="mt-3 flex items-start gap-2 text-[11px] text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Em cada dia vale o maior entre o valor dos dates e os gastos marcados, assim o jantar que também caiu no
              cartão não conta duas vezes.
            </span>
          </p>
        </GlassCard>

        <GlassCard className="min-w-0 p-4 sm:p-5">
          <SectionTitle
            as="h3"
            title="Ritmo do"
            accent="mês"
            action={<GlassTabs items={CHART_TABS} value={chartMode} onChange={setChartMode} label="Tipo de gráfico" />}
          />
          <div className="mt-4">
            {!hasAnything ? (
              <EmptyGlass
                compact
                icon={<TrendingUp />}
                title="Sem gasto de casal pra desenhar ainda"
                description="Quando um date tiver valor ou um gasto for marcado, a curva aparece aqui."
              />
            ) : chartMode === "cumulative" ? (
              <NeonAreaChart
                data={cumulative}
                xKey="day"
                series={[
                  { key: "gasto", label: "Gasto com a gente", color: "accent" },
                  { key: "ritmo", label: "Ritmo ideal", color: "muted", dashed: true },
                ]}
                referenceLine={{ value: rel.budget, label: `orçamento ${formatBRLCompact(rel.budget)}`, color: "warn" }}
                tooltipLabelFormatter={(x) => `dia ${x}`}
                valueFormatter={formatBRL}
                height={220}
                ariaLabel={`Gasto acumulado do relacionamento em ${monthName} contra o orçamento de ${formatBRL(rel.budget)}`}
              />
            ) : (
              <NeonBarChart
                data={weeks}
                xKey="label"
                yKey="total"
                label="Gasto com a gente"
                activeX={currentWeek}
                color={(w) => (w.total > rel.budget / Math.max(weeks.length, 1) ? "accent2" : "accent")}
                tooltipLabelFormatter={(x) => `dias ${x}`}
                valueFormatter={formatBRL}
                maxBarSize={44}
                height={220}
                ariaLabel={`Gasto do relacionamento por semana em ${monthName}`}
              />
            )}
          </div>
        </GlassCard>
      </div>

      {/* ------------------------------------------------ dates sem valor */}
      {missingCost.length > 0 && (
        <GlassCard glow="warn" className="p-4 sm:p-5">
          <SectionTitle
            as="h3"
            title="Dates sem"
            accent="valor"
            description="Esses rolês já aconteceram, mas ainda não entram na conta. Busca os gastos do dia ou digita quanto saiu."
            action={<GlassBadge tone="warn">{missingCost.length}</GlassBadge>}
          />
          <ul className="mt-4 space-y-2">
            {missingCost.map(({ day, date }) => (
              <MissingCostRow
                key={date.id}
                date={date}
                day={day}
                nextDay={summary.days.find((d) => d.date > day.date) ?? null}
                api={api}
              />
            ))}
          </ul>
        </GlassCard>
      )}

      {/* ------------------------------------------------------- timeline */}
      <section className="space-y-3">
        <SectionTitle
          as="h3"
          title="Dias"
          accent="juntos"
          description="Do mais recente pro mais antigo. Toca no dia pra ver tudo e ajustar."
          action={timeline.length > 0 ? <GlassBadge tone="accent">{timeline.length}</GlassBadge> : undefined}
        />
        {hasAnything ? (
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {timeline.map((day) => (
              <TimelineDay key={day.date} day={day} api={api} onOpenDay={onOpenDay} />
            ))}
          </ul>
        ) : (
          <EmptyGlass
            icon={<Heart />}
            title={`Nenhum gasto de casal em ${monthName}`}
            description={
              missingCost.length > 0
                ? "Tem date feito esperando valor aí em cima. Preenche e ele cai no dia certo."
                : pickable.length > 0
                  ? "Escolhe um dia aqui embaixo e marca o que foi gasto com vocês dois."
                  : "Quando um date for marcado como feito com o valor gasto, ou um lançamento for marcado como relacionamento, ele aparece aqui no dia em que rolou."
            }
            action={
              pickable.length === 0 && missingCost.length === 0 ? (
                <button type="button" onClick={() => onNavigate("statement")} className={cn(btnSecondarySm, "min-h-10")}>
                  Ver extrato
                </button>
              ) : undefined
            }
          />
        )}
      </section>

      {/* --------------------------------------------------- marcar um dia */}
      <GlassCard className="p-4 sm:p-5">
        <SectionTitle
          as="h3"
          title="Marcar um"
          accent="dia"
          description="Se viram e gastou a mais? Abre o dia, marca os gastos que foram de vocês dois e conta o que rolou."
        />
        {pickable.length === 0 ? (
          <EmptyGlass
            compact
            icon={<CalendarPlus />}
            title="Nenhum dia sobrando pra marcar"
            description={
              summary.transactions.length === 0
                ? "Ainda não tem lançamento nesse mês. Conecta o banco ou adiciona um gasto no extrato que os dias aparecem aqui."
                : "Todo dia com gasto nesse mês já tem a parte do relacionamento marcada."
            }
            action={
              summary.transactions.length === 0 ? (
                <button type="button" onClick={() => onNavigate("statement")} className={cn(btnSecondarySm, "min-h-10")}>
                  Ir pro extrato
                </button>
              ) : undefined
            }
          />
        ) : (
          <>
            <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {shownPick.map((day) => (
                <li key={day.date}>
                  <button
                    type="button"
                    onClick={() => onOpenDay(day.date)}
                    aria-label={`Marcar gastos de ${dayLabel(day.date, day.weekday)}, total ${formatBRL(day.total)}`}
                    className="sc-glass-lite sc-glass-interactive flex min-h-14 w-full items-center gap-3 p-2.5"
                  >
                    <DateTile day={day} />
                    <span className="min-w-0 flex-1">
                      <span className="sc-num block truncate text-sm font-semibold">{formatBRL(day.total)}</span>
                      <span className="line-clamp-2 block text-[11px] leading-snug text-muted-foreground">
                        {day.transactions.filter((tx) => tx.counts && tx.type === "expense").length} lançamentos
                        {day.over > 0 ? ` · ${formatBRLCompact(day.over)} acima do limite` : ""}
                      </span>
                    </span>
                    <CalendarPlus className="size-4 shrink-0 text-[var(--sc-neon-ink)]" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {pickable.length > PICK_PREVIEW && (
              <button
                type="button"
                onClick={() => setShowAllPick((v) => !v)}
                className="mt-3 inline-flex min-h-10 items-center rounded-full px-3 text-xs font-semibold text-[var(--sc-neon-ink)] hover:bg-[var(--sc-neon-soft)]"
              >
                {showAllPick ? "Mostrar menos" : `Ver os ${pickable.length} dias`}
              </button>
            )}
          </>
        )}
      </GlassCard>
    </div>
  );
}
