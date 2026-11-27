/**
 * Controle de Gastos — seção "Dia a dia": calendário heat-map do mês,
 * estatísticas do limite diário e a fila de dias pendentes de justificativa.
 * O detalhe do dia (DaySheet) é aberto pela página via `onOpenDay`.
 */
import { useMemo, type CSSProperties } from "react";
import { AlertTriangle, CalendarCheck2, ChevronRight, Flame, Heart, PartyPopper, Plus, ShieldCheck, Wallet } from "lucide-react";
import { NeonBarChart } from "@/components/spend-control/charts";
import {
  EmptyGlass,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  SectionTitle,
  StatTile,
  StatusPill,
} from "@/components/spend-control/glass";
import { dayOfMonth, formatBRL, monthLabel, weekdayShort } from "@/lib/spend-control/engine";
import type { DayStatus, DaySummary, SectionProps } from "@/lib/spend-control/types";
import { btnPrimarySm, btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";

/** Semana começando na segunda. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const WEEKDAY_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

const STATUS_LABEL: Record<DayStatus, string> = {
  future: "ainda não chegou",
  empty: "sem gasto",
  free: "dia livre",
  ok: "dentro do limite",
  over: "estourou, falta justificar",
  justified: "estourou, justificado",
};

/** Cor do status (token CSS) — null = sem cor (vazio/futuro). */
const STATUS_COLOR: Record<DayStatus, string | null> = {
  future: null,
  empty: null,
  // neutro de propósito: a cor de destaque do tema (coral) se confunde com "estourou"
  free: "color-mix(in oklab, var(--muted-foreground) 55%, transparent)",
  ok: "var(--sc-ok)",
  over: "var(--sc-bad)",
  justified: "var(--sc-warn)",
};

const LEGEND: ReadonlyArray<{ status: DayStatus; label: string }> = [
  { status: "ok", label: "No limite" },
  { status: "over", label: "Estourou" },
  { status: "justified", label: "Justificado" },
  { status: "free", label: "Dia livre" },
];

const CELL_NUMBER = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const CELL_K = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

/** Valor bem curto pra caber numa célula de ~40px: "8", "850", "1,2k". */
function cellAmount(n: number): string {
  if (n >= 1000) return `${CELL_K.format(n / 1000)}k`;
  return CELL_NUMBER.format(n);
}

function longDate(day: DaySummary): string {
  return `${WEEKDAY_LONG[day.weekday] ?? ""}, dia ${dayOfMonth(day.date)}`;
}

function hasHeart(day: DaySummary): boolean {
  return day.relationship > 0 || day.dates.length > 0;
}

function cellAria(day: DaySummary, isToday: boolean): string {
  const parts = [`${longDate(day)}${isToday ? " (hoje)" : ""}`, STATUS_LABEL[day.status]];
  if (day.total > 0) parts.push(`gastou ${formatBRL(day.total)}`);
  if (day.over > 0) parts.push(`${formatBRL(day.over)} acima do limite`);
  if (hasHeart(day)) parts.push("teve relacionamento");
  return parts.join(", ");
}

interface BarDatum {
  date: string;
  day: string;
  personal: number;
  status: DayStatus;
}

// ---------------------------------------------------------------------------
// Célula do calendário
// ---------------------------------------------------------------------------
function DayCell({
  day,
  isToday,
  maxTotal,
  onOpen,
}: {
  day: DaySummary;
  isToday: boolean;
  maxTotal: number;
  onOpen: (date: string) => void;
}) {
  const color = STATUS_COLOR[day.status];
  const intensity = maxTotal > 0 ? Math.min(1, Math.sqrt(day.total / maxTotal)) : 0;
  const heart = hasHeart(day);
  const future = day.status === "future";

  const style: CSSProperties = {};
  if (color !== null) {
    const fill = Math.round(9 + intensity * 30);
    style.background = `color-mix(in oklab, ${color} ${fill}%, transparent)`;
    style.boxShadow = `inset 0 0 0 1px color-mix(in oklab, ${color} ${Math.round(18 + intensity * 30)}%, transparent)`;
  }
  if (day.status === "over") {
    style.boxShadow = `inset 0 0 0 1px color-mix(in oklab, var(--sc-bad) 60%, transparent), 0 0 14px -4px color-mix(in oklab, var(--sc-bad) var(--sc-glow-spread), transparent)`;
  }
  if (isToday) {
    style.outline = "2px solid var(--sc-neon)";
    style.outlineOffset = "1px";
    style.boxShadow = `${style.boxShadow ? `${style.boxShadow}, ` : ""}0 0 18px -2px var(--sc-neon-glow)`;
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(day.date)}
      aria-label={cellAria(day, isToday)}
      aria-current={isToday ? "date" : undefined}
      style={style}
      className={cn(
        "relative flex min-h-[52px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 transition-transform duration-150 sm:min-h-[68px] sm:rounded-2xl",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sc-neon)] active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100",
        color === null && "bg-[var(--sc-track)]",
        future && "opacity-45",
      )}
    >
      {heart && (
        <Heart
          aria-hidden
          fill="currentColor"
          className="absolute left-1 top-1 size-2.5 text-[var(--sc-neon-ink)] sm:left-1.5 sm:top-1.5 sm:size-3"
        />
      )}
      {color !== null && (
        <span
          aria-hidden
          className="absolute right-1 top-1 size-1.5 rounded-full sm:right-1.5 sm:top-1.5 sm:size-2"
          style={{ background: color, boxShadow: `0 0 8px ${color}` }}
        />
      )}
      <span className={cn("sc-num text-[13px] font-semibold leading-none sm:text-sm", isToday && "sc-neon-text")}>
        {dayOfMonth(day.date)}
      </span>
      <span
        className={cn(
          "sc-num max-w-full truncate text-[10px] leading-none sm:text-[11px]",
          day.total > 0 ? "font-medium text-foreground/80" : "text-muted-foreground/60",
        )}
      >
        {day.total > 0 ? cellAmount(day.total) : future ? "" : "–"}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function DailySection({ summary, api, month, onOpenDay }: SectionProps) {
  const today = api.input.today;
  const { daily, days } = summary;

  const leadingBlanks = useMemo(() => {
    const first = days[0];
    return first ? (first.weekday + 6) % 7 : 0;
  }, [days]);

  const maxTotal = useMemo(() => days.reduce((max, d) => Math.max(max, d.total), 0), [days]);

  const barData = useMemo<BarDatum[]>(
    () =>
      days
        .filter((d) => d.status !== "future" && d.isLimitDay)
        .map((d) => ({ date: d.date, day: String(dayOfMonth(d.date)), personal: d.personal, status: d.status })),
    [days],
  );

  const hasAnySpend = maxTotal > 0;
  const hasAnyDate = days.some((d) => d.dates.length > 0);
  const limitLabel = formatBRL(daily.limit);
  const limitWeekdays = api.input.settings.limit_weekdays;
  const limitDaysText =
    limitWeekdays.length === 5 && [1, 2, 3, 4, 5].every((w) => limitWeekdays.includes(w))
      ? "de segunda a sexta"
      : WEEK_ORDER.filter((w) => limitWeekdays.includes(w))
          .map((w) => weekdayShort(w))
          .join(", ");

  if (api.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando o dia a dia">
        <GlassSkeleton className="h-16" />
        <GlassSkeleton className="h-80" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <GlassSkeleton />
          <GlassSkeleton />
          <GlassSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SectionTitle
        eyebrow={monthLabel(month)}
        title="Dia a"
        accent="dia"
        description={
          <>
            Teto de <strong className="sc-num font-semibold text-foreground">{limitLabel}</strong> por dia, {limitDaysText}.
            Toca num dia pra ver, marcar e justificar.
          </>
        }
        action={
          summary.today ? (
            <button type="button" className={cn(btnPrimarySm, "min-h-10")} onClick={() => onOpenDay(today)}>
              <Plus className="size-3.5" aria-hidden />
              Hoje
            </button>
          ) : undefined
        }
      />

      {daily.pending.length > 0 && (
        <GlassCard glow="bad" className="flex items-center gap-3 p-3.5 sm:p-4" role="status">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--sc-bad)_16%,transparent)] text-[var(--sc-bad)]">
            <AlertTriangle className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">
              {daily.pending.length === 1
                ? "1 dia estourou e tá sem justificativa"
                : `${daily.pending.length} dias estouraram e tão sem justificativa`}
            </p>
            <p className="text-xs text-muted-foreground">A lista tá logo abaixo do calendário.</p>
          </div>
        </GlassCard>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start">
        {/* ---------------- calendário ---------------- */}
        <GlassCard className="p-2.5 sm:p-4">
          <div className="grid grid-cols-7 gap-1 pb-1.5 sm:gap-1.5" aria-hidden>
            {WEEK_ORDER.map((w) => (
              <span
                key={w}
                className={cn(
                  "text-center text-[10px] font-semibold uppercase tracking-wider sm:text-[11px]",
                  limitWeekdays.includes(w) ? "text-muted-foreground" : "text-[var(--sc-neon-ink)]",
                )}
              >
                {weekdayShort(w)}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5" role="group" aria-label={`Calendário de ${monthLabel(month)}`}>
            {Array.from({ length: leadingBlanks }, (_, i) => (
              <span key={`blank-${i}`} aria-hidden />
            ))}
            {days.map((day) => (
              <DayCell key={day.date} day={day} isToday={day.date === today} maxTotal={maxTotal} onOpen={onOpenDay} />
            ))}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1 text-[11px] text-muted-foreground">
            {LEGEND.map((item) => {
              const color = STATUS_COLOR[item.status] ?? "var(--muted-foreground)";
              return (
                <span key={item.status} className="inline-flex items-center gap-1.5">
                  <span aria-hidden className="size-2 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
                  {item.label}
                </span>
              );
            })}
            <span className="inline-flex items-center gap-1.5">
              <Heart aria-hidden fill="currentColor" className="size-2.5 text-[var(--sc-neon-ink)]" />
              Relacionamento / date
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[4px] outline outline-2 outline-[var(--sc-neon)]" />
              Hoje
            </span>
          </div>
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground/80">Quanto mais forte a cor, maior o gasto do dia.</p>
        </GlassCard>

        {/* ---------------- stats + gráfico ---------------- */}
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatTile
              label="Dias ok"
              value={<NeonNumber value={daily.daysOk} format="number" glow={false} className="text-[var(--sc-ok)]" />}
              sub={`de ${daily.limitDays} ${daily.limitDays === 1 ? "dia" : "dias"} de limite`}
              icon={<ShieldCheck className="size-4" aria-hidden />}
            />
            <StatTile
              label="Estourados"
              value={
                <NeonNumber
                  value={daily.daysOver}
                  format="number"
                  glow={false}
                  className={daily.daysOver > 0 ? "text-[var(--sc-bad)]" : undefined}
                />
              }
              sub={daily.daysOver > 0 ? "sem justificativa" : "nada pendente"}
              icon={<AlertTriangle className="size-4" aria-hidden />}
              glow={daily.daysOver > 0 ? "bad" : undefined}
            />
            <StatTile
              label="Justificados"
              value={
                <NeonNumber
                  value={daily.daysJustified}
                  format="number"
                  glow={false}
                  className={daily.daysJustified > 0 ? "text-[var(--sc-warn)]" : undefined}
                />
              }
              sub="estourou, mas explicou"
              icon={<CalendarCheck2 className="size-4" aria-hidden />}
            />
            <StatTile
              label="Média pessoal"
              value={<NeonNumber value={daily.avgPersonal} glow={daily.avgPersonal <= daily.limit} />}
              sub={
                daily.limitDays === 0
                  ? "sem dias de limite ainda"
                  : daily.avgPersonal > daily.limit
                    ? `acima do teto de ${limitLabel}`
                    : `dentro do teto de ${limitLabel}`
              }
              icon={<Wallet className="size-4" aria-hidden />}
            />
            <StatTile
              label="Total estourado"
              value={
                <NeonNumber value={daily.totalOver} glow={false} className={daily.totalOver > 0 ? "text-[var(--sc-bad)]" : undefined} />
              }
              sub="soma do que passou do teto"
              icon={<AlertTriangle className="size-4" aria-hidden />}
            />
            <StatTile
              label="Sequência"
              value={<NeonNumber value={daily.streak} format="number" suffix={daily.streak === 1 ? " dia" : " dias"} />}
              sub={daily.streak > 0 ? "seguidos dentro do teto" : "começa de novo amanhã"}
              icon={<Flame className="size-4" aria-hidden />}
              glow={daily.streak >= 3 ? "accent" : undefined}
            />
          </div>

          {barData.some((d) => d.personal > 0) && (
            <GlassCard className="p-4">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">Gasto pessoal por dia</h3>
                <span className="text-[11px] text-muted-foreground">toque numa barra</span>
              </div>
              <NeonBarChart
                data={barData}
                xKey="day"
                yKey="personal"
                label="Pessoal"
                height={170}
                maxBarSize={14}
                color={(d) => (d.status === "over" ? "bad" : d.status === "justified" ? "warn" : "ok")}
                referenceLine={{ value: daily.limit, label: `teto ${limitLabel}` }}
                onBarClick={(d) => onOpenDay(d.date)}
                tooltipLabelFormatter={(x) => `Dia ${x}`}
                ariaLabel={`Gasto pessoal por dia de limite em ${monthLabel(month)}, com teto de ${limitLabel}`}
              />
            </GlassCard>
          )}
        </div>
      </div>

      {/* ---------------- pendentes ---------------- */}
      <section aria-labelledby="sc-daily-pending" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 id="sc-daily-pending" className="text-base font-semibold">
            Pendentes de <span className="sc-neon-text font-serif italic">justificativa</span>
          </h3>
          {daily.pending.length > 0 && <StatusPill tone="bad">{daily.pending.length}</StatusPill>}
        </div>

        {daily.pending.length === 0 ? (
          !hasAnySpend ? (
            <EmptyGlass
              icon={<Wallet className="size-6" aria-hidden />}
              title="Nenhum gasto nesse mês ainda"
              description={
                <>
                  {api.hasBankConnection
                    ? "Assim que o banco sincronizar, cada dia aparece aqui com o total gasto."
                    : "Conecta o banco pra importar tudo sozinho, ou toca num dia do calendário pra lançar um gasto na mão."}
                  {hasAnyDate ? " Os dias com coração já têm date registrado." : ""}
                </>
              }
              action={
                summary.today ? (
                  <button type="button" className={cn(btnSecondarySm, "min-h-10")} onClick={() => onOpenDay(today)}>
                    <Plus className="size-3.5" aria-hidden />
                    Lançar gasto de hoje
                  </button>
                ) : undefined
              }
            />
          ) : (
            <EmptyGlass
              icon={<PartyPopper className="size-6" aria-hidden />}
              title="Tudo em dia"
              description={
                daily.daysJustified > 0
                  ? "Todo dia que passou do teto já tem justificativa."
                  : "Nenhum dia de limite passou do teto nesse mês."
              }
            />
          )
        ) : (
          <ul className="grid gap-2.5 md:grid-cols-2">
            {daily.pending.map((day) => (
              <li key={day.date}>
                <button
                  type="button"
                  onClick={() => onOpenDay(day.date)}
                  className="sc-glass-lite sc-glow-bad flex min-h-16 w-full items-center gap-3 p-3 text-left transition-transform active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
                >
                  <span className="flex size-11 shrink-0 flex-col items-center justify-center rounded-xl bg-[color-mix(in_oklab,var(--sc-bad)_14%,transparent)] text-[var(--sc-bad)]">
                    <span className="text-[9px] font-semibold uppercase leading-none tracking-wider">{weekdayShort(day.weekday)}</span>
                    <span className="sc-num text-base font-bold leading-tight">{dayOfMonth(day.date)}</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="sc-num block truncate text-sm font-semibold">
                      {formatBRL(day.personal)} <span className="font-normal text-muted-foreground">de {formatBRL(day.limit)}</span>
                    </span>
                    <span className="sc-num block truncate text-xs text-[var(--sc-bad)]">passou {formatBRL(day.over)}</span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[color-mix(in_oklab,var(--sc-bad)_14%,transparent)] px-3 py-2 text-xs font-semibold text-[var(--sc-bad)]">
                    Justificar
                    <ChevronRight className="size-3.5" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
