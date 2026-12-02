/**
 * Controle de Gastos — seção "Visão geral".
 * Tudo que aparece aqui vem de `summary` (engine) e `api` (hook); nada é fixo.
 */
import { errorMessage } from "@/lib/spend-control/input";
import { useId, useMemo, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowRight,
  CalendarHeart,
  ChevronRight,
  Flame,
  Landmark,
  Loader2,
  PartyPopper,
  PiggyBank,
  RefreshCw,
  ShieldCheck,
  Siren,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { DeliveryRuleCard } from "./delivery-rule";
import { cn } from "@/lib/utils";
import { btnPrimary, btnSecondarySm } from "@/lib/ui";
import { dayOfMonth, formatBRL, formatBRLCompact, weekdayShort } from "@/lib/spend-control/engine";
import type {
  BudgetGauge,
  DayStatus,
  DaySummary,
  GroupSlice,
  MonthSummary,
  SectionProps,
  SpendTab,
} from "@/lib/spend-control/types";
import {
  EmptyGlass,
  GlassBadge,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  ProgressBar,
  SectionTitle,
  StatTile,
  StatusPill,
  type GlassGlow,
  type StatusTone,
} from "@/components/spend-control/glass";
import {
  ChartTooltip,
  NeonBarChart,
  NeonDonut,
  RingGauge,
  type ChartColor,
  type NeonDonutSlice,
} from "@/components/spend-control/charts";

const EASE = [0.2, 0.8, 0.2, 1] as const;
const MAX_PENDING_CHIPS = 8;
const DONUT_SLICES = 5;
const RANK_COLLAPSED = 6;

function hueColor(hue: number): string {
  return `oklch(var(--sc-hue-l) var(--sc-hue-c) ${hue})`;
}

function dayLabel(day: Pick<DaySummary, "date" | "weekday">): string {
  return `${weekdayShort(day.weekday)} ${dayOfMonth(day.date)}`;
}

function pctText(fraction: number): string {
  return `${Math.round(fraction * 100)}%`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const STATUS_BAR_COLOR: Record<DayStatus, ChartColor> = {
  future: "muted",
  empty: "muted",
  free: "accent",
  ok: "ok",
  over: "bad",
  justified: "warn",
};

// ---------------------------------------------------------------------------
// Entrada suave das seções
// ---------------------------------------------------------------------------
function Reveal({ index, className, children }: { index: number; className?: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  if (reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE, delay: Math.min(index * 0.06, 0.42) }}
    >
      {children}
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// Hero — hoje (ou resumo do mês quando o mês selecionado não é o atual)
// ---------------------------------------------------------------------------
interface HeroCopy {
  tone: StatusTone;
  glow: GlassGlow | undefined;
  pill: string;
  headline: ReactNode;
  detail: string;
}

function todayCopy(day: DaySummary): HeroCopy {
  const limit = formatBRL(day.limit);
  switch (day.status) {
    case "over":
      return {
        tone: "bad",
        glow: "bad",
        pill: "falta justificar",
        headline: <>Estourou {formatBRL(day.over)}</>,
        detail: `O teto de hoje era ${limit}. Toca aqui pra justificar ou marcar o que foi gasto do casal.`,
      };
    case "justified":
      return {
        tone: "warn",
        glow: "warn",
        pill: "justificado",
        headline: <>Passou {formatBRL(day.over)}, mas tá explicado</>,
        detail: `O teto de hoje era ${limit} e você já deixou a justificativa registrada.`,
      };
    case "ok":
      return {
        tone: "ok",
        glow: "ok",
        pill: "dentro do limite",
        headline: <>Dentro do limite</>,
        detail:
          day.personal > 0
            ? `Ainda sobram ${formatBRL(Math.max(day.limit - day.personal, 0))} dos ${limit} de hoje.`
            : `Nenhum gasto pessoal hoje. Os ${limit} do dia estão inteiros.`,
      };
    case "free":
      return {
        tone: "accent",
        glow: "accent",
        pill: "dia livre",
        headline: <>Hoje não tem teto</>,
        detail: "O limite diário só vale nos dias que você escolheu. Mesmo assim, tudo fica registrado aqui.",
      };
    default:
      return day.isLimitDay
        ? {
            tone: "ok",
            glow: "accent",
            pill: "zerado",
            headline: <>Nada gasto hoje</>,
            detail: `Você tem ${limit} pra usar hoje sem estourar.`,
          }
        : {
            tone: "accent",
            glow: "accent",
            pill: "dia livre",
            headline: <>Nada gasto hoje</>,
            detail: "Hoje não tem teto diário. O que aparecer no banco cai aqui sozinho.",
          };
  }
}

function TodayHero({ day, onOpen }: { day: DaySummary; onOpen: () => void }) {
  const copy = todayCopy(day);
  const hasLimit = day.isLimitDay && day.limit > 0;
  return (
    <GlassCard
      as="button"
      tone="tint"
      glow={copy.glow}
      onClick={onOpen}
      aria-label={`Abrir o dia de hoje: ${formatBRL(day.personal)} de gasto pessoal`}
      className="p-5 text-left sm:p-6"
    >
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-7">
        <RingGauge
          value={hasLimit ? day.personal : day.personal > 0 ? 1 : 0}
          max={hasLimit ? day.limit : 1}
          size={176}
          strokeWidth={13}
          overColor={day.status === "justified" ? "warn" : "bad"}
          ariaLabel={
            hasLimit
              ? `Gasto pessoal de hoje: ${formatBRL(day.personal)} de ${formatBRL(day.limit)}`
              : `Gasto pessoal de hoje: ${formatBRL(day.personal)}, sem teto`
          }
        >
          <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">hoje</span>
          <NeonNumber value={day.personal} className="mt-1 text-[26px] font-semibold leading-none" />
          <span className="sc-num mt-1.5 text-[11px] text-muted-foreground">
            {hasLimit ? `de ${formatBRL(day.limit)}` : "sem teto"}
          </span>
        </RingGauge>

        <div className="min-w-0 flex-1 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <StatusPill tone={copy.tone}>{copy.pill}</StatusPill>
            <span className="text-xs capitalize text-muted-foreground">{dayLabel(day)}</span>
          </div>
          <p className="mt-3 text-balance font-serif text-2xl italic leading-tight sm:text-3xl">{copy.headline}</p>
          <p className="mt-2 text-pretty text-sm text-muted-foreground">{copy.detail}</p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <GlassBadge tone="neutral">total do dia {formatBRL(day.total)}</GlassBadge>
            {day.relationship > 0 && <GlassBadge tone="accent">casal {formatBRL(day.relationship)}</GlassBadge>}
            {day.delivery > 0 && <GlassBadge tone="neutral">delivery {formatBRL(day.delivery)}</GlassBadge>}
            {day.ride > 0 && <GlassBadge tone="neutral">corridas {formatBRL(day.ride)}</GlassBadge>}
            {day.silly > 0 && <GlassBadge tone="warn">besteiras {formatBRL(day.silly)}</GlassBadge>}
          </div>

          <span className="mt-4 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-[var(--sc-neon-ink)]">
            {day.status === "over" ? "Justificar agora" : "Ver o dia"}
            <ChevronRight aria-hidden="true" className="size-4" />
          </span>
        </div>
      </div>
    </GlassCard>
  );
}

function MonthHero({ summary, onOpen }: { summary: MonthSummary; onOpen: () => void }) {
  const { daily } = summary;
  const isFuture = summary.cumulative.length === 0 && summary.days.every((d) => d.status === "future");
  const pendingCount = daily.pending.length;
  const tone: StatusTone = pendingCount > 0 ? "bad" : daily.daysJustified > 0 ? "warn" : "ok";
  return (
    <GlassCard
      as="button"
      tone="tint"
      glow={pendingCount > 0 ? "bad" : "accent"}
      onClick={onOpen}
      aria-label={`Abrir o dia a dia de ${summary.label}`}
      className="p-5 text-left sm:p-6"
    >
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-7">
        <RingGauge
          value={daily.daysOk}
          max={Math.max(daily.limitDays, 1)}
          size={176}
          strokeWidth={13}
          color="ok"
          ariaLabel={`${daily.daysOk} de ${daily.limitDays} dias dentro do limite em ${summary.label}`}
        >
          <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">no limite</span>
          <span className="sc-num mt-1 text-[30px] font-semibold leading-none">
            <NeonNumber value={daily.daysOk} format="number" />
            <span className="text-base text-muted-foreground">/{daily.limitDays}</span>
          </span>
          <span className="mt-1.5 text-[11px] text-muted-foreground">dias</span>
        </RingGauge>
        <div className="min-w-0 flex-1 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <StatusPill tone={isFuture ? "neutral" : tone}>
              {isFuture
                ? "mês ainda não começou"
                : pendingCount > 0
                  ? `${plural(pendingCount, "dia", "dias")} sem justificativa`
                  : "mês fechado e explicado"}
            </StatusPill>
          </div>
          <p className="mt-3 text-balance font-serif text-2xl italic capitalize leading-tight sm:text-3xl">
            {summary.label}
          </p>
          <p className="mt-2 text-pretty text-sm text-muted-foreground">
            {isFuture
              ? "Quando esse mês chegar, o seu dia a dia aparece aqui."
              : `Média pessoal de ${formatBRL(daily.avgPersonal)} por dia com teto de ${formatBRL(daily.limit)}. No total, ${formatBRL(daily.totalOver)} acima do combinado.`}
          </p>
          <span className="mt-4 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-[var(--sc-neon-ink)]">
            Ver dia a dia
            <ChevronRight aria-hidden="true" className="size-4" />
          </span>
        </div>
      </div>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Alerta — dias estourados sem justificativa + sequência
// ---------------------------------------------------------------------------
function AlertStrip({
  summary,
  onOpenDay,
  onNavigate,
}: {
  summary: MonthSummary;
  onOpenDay: (date: string) => void;
  onNavigate: (tab: SpendTab) => void;
}) {
  const { daily } = summary;
  const pending = useMemo(
    () => [...daily.pending].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    [daily.pending],
  );
  const shown = pending.slice(0, MAX_PENDING_CHIPS);
  const hidden = pending.length - shown.length;
  const pendingOver = pending.reduce((sum, d) => sum + d.over, 0);

  const streak = (
    <span
      className="sc-pill"
      data-tone={daily.streak > 0 ? "accent" : "neutral"}
      title="Dias de limite seguidos dentro do teto"
    >
      <Flame aria-hidden="true" className="size-3" />
      {daily.streak > 0 ? `${plural(daily.streak, "dia seguido", "dias seguidos")} no limite` : "sem sequência ainda"}
    </span>
  );

  if (pending.length === 0) {
    const nothingYet = daily.limitDays === 0;
    return (
      <GlassCard glow={nothingYet ? undefined : "ok"} className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-full"
            style={{
              color: "var(--sc-ok)",
              background: "color-mix(in oklab, var(--sc-ok) 14%, transparent)",
            }}
          >
            <ShieldCheck className="size-5" />
          </span>
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-sm font-semibold">
              {nothingYet ? "Nenhum dia com teto por aqui ainda" : "Tudo justificado"}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {nothingYet
                ? `O alerta aparece quando um dia passar de ${formatBRL(daily.limit)}.`
                : daily.daysJustified > 0
                  ? `${plural(daily.daysOk, "dia", "dias")} no limite e ${plural(daily.daysJustified, "estouro explicado", "estouros explicados")}. Nada pendente.`
                  : `${plural(daily.daysOk, "dia", "dias")} dentro dos ${formatBRL(daily.limit)}. Nada pendente.`}
            </p>
          </div>
          {streak}
        </div>
      </GlassCard>
    );
  }

  return (
    <GlassCard glow="bad" className="p-4 sm:p-5" role="region" aria-label="Dias que estouraram o limite">
      <div className="flex flex-wrap items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-full"
          style={{
            color: "var(--sc-bad)",
            background: "color-mix(in oklab, var(--sc-bad) 14%, transparent)",
          }}
        >
          <Siren className="size-5" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-semibold">
            {plural(pending.length, "dia passou", "dias passaram")} de {formatBRL(daily.limit)} e{" "}
            {pending.length === 1 ? "precisa" : "precisam"} de justificativa
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Somando, <span className="sc-num font-semibold text-[var(--sc-bad)]">{formatBRL(pendingOver)}</span> acima
            do combinado. Toca num dia pra explicar ou marcar como gasto do casal.
          </p>
        </div>
        {streak}
      </div>

      <ul className="mt-4 flex flex-wrap gap-2">
        {shown.map((day) => (
          <li key={day.date}>
            <button
              type="button"
              onClick={() => onOpenDay(day.date)}
              aria-label={`Justificar ${dayLabel(day)}: ${formatBRL(day.over)} acima do limite`}
              className="sc-glass-lite sc-glass-interactive inline-flex min-h-11 items-center gap-2 rounded-full px-3.5 text-left"
            >
              <span className="text-xs font-semibold capitalize">{dayLabel(day)}</span>
              <span className="sc-num text-xs font-semibold text-[var(--sc-bad)]">+{formatBRL(day.over)}</span>
            </button>
          </li>
        ))}
        {hidden > 0 && (
          <li>
            <button
              type="button"
              onClick={() => onNavigate("daily")}
              className="inline-flex min-h-11 items-center gap-1 rounded-full px-3.5 text-xs font-semibold text-[var(--sc-neon-ink)]"
            >
              +{hidden} no dia a dia
              <ChevronRight aria-hidden="true" className="size-3.5" />
            </button>
          </li>
        )}
      </ul>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------
function KpiTiles({ summary, onNavigate }: { summary: MonthSummary; onNavigate: (tab: SpendTab) => void }) {
  const prev = summary.previous;
  const delta = prev ? prev.deltaPct : 0;
  const deltaRounded = Math.round(Math.abs(delta) * 100);
  const expenseTrend = prev
    ? {
        direction: deltaRounded === 0 ? ("flat" as const) : delta > 0 ? ("up" as const) : ("down" as const),
        label: deltaRounded === 0 ? "igual" : `${delta > 0 ? "+" : "−"}${deltaRounded}%`,
        tone: deltaRounded === 0 ? ("neutral" as const) : delta > 0 ? ("bad" as const) : ("ok" as const),
      }
    : undefined;
  const positive = summary.balance >= 0;
  const cashNames = summary.cash.accounts
    .map((a) => `${shortAccount(a.name)} ${formatBRLCompact(a.balance)}`)
    .join(" · ");
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatTile
        label="Na conta"
        icon={<Landmark />}
        tone="tint"
        value={<NeonNumber value={summary.cash.total} />}
        sub={summary.cash.accounts.length > 0 ? `saldo agora · ${cashNames}` : "conecte a conta pra ver o saldo"}
        onClick={() => onNavigate("cards")}
      />
      <StatTile
        label="Entradas"
        icon={<TrendingUp />}
        value={<NeonNumber value={summary.income} glow={false} />}
        sub={summary.income > 0 ? "Pix e depósitos que caíram · sem limite do cartão" : "nenhuma entrada no período"}
        onClick={() => onNavigate("statement")}
      />
      <StatTile
        label="Despesas"
        icon={<TrendingDown />}
        value={<NeonNumber value={summary.expense} />}
        trend={expenseTrend}
        sub={
          summary.refunds > 0
            ? `já descontando ${formatBRLCompact(summary.refunds)} de estornos`
            : prev
              ? `vs ${formatBRLCompact(prev.expense)} no período anterior`
              : "sem período anterior pra comparar"
        }
        onClick={() => onNavigate("statement")}
      />
      <StatTile
        label="Sobrou"
        icon={<Wallet />}
        value={
          <span style={{ color: positive ? "var(--sc-ok)" : "var(--sc-bad)" }}>
            <NeonNumber value={summary.balance} glow={false} />
          </span>
        }
        sub={positive ? "entradas menos despesas (não é o saldo da conta)" : "gastou mais do que entrou"}
        glow={positive ? undefined : "bad"}
      />
      <StatTile
        label="Guardado"
        icon={<PiggyBank />}
        glow="accent"
        className="col-span-2 lg:col-span-1"
        value={<NeonNumber value={summary.saved} />}
        sub={
          <>
            <span className="sc-num font-semibold text-foreground">{formatBRL(summary.availableToAllocate)}</span> livre
            pra metas{summary.savedIsManual ? " · valor ajustado" : ""}
          </>
        }
        onClick={() => onNavigate("goals")}
      />
    </div>
  );
}

/** "PICPAY INSTITUIÇÃO DE PAGAMENTO S.A (Conta Pré-paga)" → "Picpay"; "itau" → "Itaú". */
function shortAccount(name: string): string {
  const first = name.replace(/\(.*?\)/g, "").trim().split(/\s+/)[0] ?? name;
  if (/^ita[uú]$/i.test(first)) return "Itaú";
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
}

// ---------------------------------------------------------------------------
// Orçamentos — relacionamento e lazer
// ---------------------------------------------------------------------------
function BudgetCard({
  title,
  icon,
  gauge,
  pace,
  lines,
  emptyHint,
  cta,
  onClick,
}: {
  title: string;
  icon: ReactNode;
  gauge: BudgetGauge;
  /** ritmo esperado até hoje, em R$ (só no mês atual) */
  pace: number | null;
  lines: string[];
  emptyHint: string;
  cta: string;
  onClick: () => void;
}) {
  const hasBudget = gauge.budget > 0;
  const over = hasBudget && gauge.spent > gauge.budget;
  const near = hasBudget && !over && gauge.pct >= 0.8;
  const tone: StatusTone = !hasBudget ? "neutral" : over ? "bad" : near ? "warn" : "ok";
  return (
    <GlassCard
      as="button"
      glow={over ? "bad" : undefined}
      onClick={onClick}
      className="p-4 text-left sm:p-5"
      aria-label={`${title}: ${formatBRL(gauge.spent)}${hasBudget ? ` de ${formatBRL(gauge.budget)}` : ""}. ${cta}`}
    >
      <div className="flex items-center gap-4">
        <RingGauge
          value={hasBudget ? gauge.spent : 0}
          max={hasBudget ? gauge.budget : 1}
          size={92}
          strokeWidth={9}
          color={near ? "warn" : undefined}
          ariaLabel={hasBudget ? `${pctText(gauge.pct)} do orçamento usado` : "Sem orçamento definido"}
          className="mx-0"
        >
          <span className="sc-num text-sm font-semibold">{hasBudget ? pctText(gauge.pct) : "—"}</span>
        </RingGauge>
        <div className="@container min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            <span aria-hidden="true" className="text-[var(--sc-neon-ink)] [&_svg]:size-3.5">
              {icon}
            </span>
            <span className="truncate">{title}</span>
          </div>
          <p className="sc-num mt-1.5 truncate text-[clamp(1rem,13cqi,1.5rem)] font-semibold leading-none">
            <NeonNumber value={gauge.spent} />
          </p>
          <p className="sc-num mt-1 truncate text-xs text-muted-foreground">
            {hasBudget ? `de ${formatBRL(gauge.budget)}` : emptyHint}
          </p>
        </div>
      </div>

      {hasBudget && (
        <ProgressBar
          className="mt-4"
          value={gauge.spent}
          max={gauge.budget}
          tone={near ? "warn" : "accent"}
          marker={pace ?? undefined}
          label={title}
          valueText={`${formatBRL(gauge.spent)} de ${formatBRL(gauge.budget)}`}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {hasBudget && (
          <StatusPill tone={tone}>
            {over ? `passou ${formatBRL(Math.abs(gauge.remaining))}` : `sobram ${formatBRL(gauge.remaining)}`}
          </StatusPill>
        )}
        {lines.map((line) => (
          <span key={line} className="sc-num text-[11px] text-muted-foreground">
            {line}
          </span>
        ))}
        <span className="ml-auto inline-flex items-center gap-0.5 text-xs font-semibold text-[var(--sc-neon-ink)]">
          {cta}
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </span>
      </div>
    </GlassCard>
  );
}

function BudgetsRow({ summary, onNavigate }: { summary: MonthSummary; onNavigate: (tab: SpendTab) => void }) {
  const { relationship, leisure } = summary;
  const totalDays = summary.days.length;
  const elapsed = summary.today && totalDays > 0 ? summary.cumulative.length / totalDays : null;
  const relLines: string[] = [];
  if (relationship.datesCost > 0) relLines.push(`dates ${formatBRL(relationship.datesCost)}`);
  if (relationship.taggedTx > 0) relLines.push(`marcados ${formatBRL(relationship.taggedTx)}`);
  if (relationship.days.length > 0) relLines.push(plural(relationship.days.length, "dia", "dias"));
  const leisureLines: string[] = [];
  if (leisure.plans.length > 0) {
    leisureLines.push(`planejado ${formatBRL(leisure.planned)}`);
    const done = leisure.plans.filter((p) => p.done).length;
    leisureLines.push(`${done}/${leisure.plans.length} feitos`);
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <BudgetCard
        title="Relacionamento"
        icon={<CalendarHeart />}
        gauge={relationship}
        pace={elapsed != null ? relationship.budget * elapsed : null}
        lines={relLines}
        emptyHint="sem teto definido pro casal"
        cta="Ver casal"
        onClick={() => onNavigate("relationship")}
      />
      <BudgetCard
        title="Lazer do mês"
        icon={<PartyPopper />}
        gauge={leisure}
        pace={elapsed != null ? leisure.budget * elapsed : null}
        lines={leisureLines}
        emptyHint={leisure.plans.length > 0 ? "defina o teto de lazer" : "escolha o lazer do mês"}
        cta={leisure.budget > 0 || leisure.plans.length > 0 ? "Ver lazer" : "Planejar"}
        onClick={() => onNavigate("leisure")}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gráfico acumulado (recharts direto pra ter o marcador de "hoje")
// ---------------------------------------------------------------------------
type CumulativeMode = "split" | "total";

interface CumulativeRow {
  day: number;
  spent: number;
  personal: number;
  relationship: number;
}

interface CumulativeSeries {
  key: keyof CumulativeRow & string;
  label: string;
  color: string;
}

const SPLIT_SERIES: ReadonlyArray<CumulativeSeries> = [
  { key: "personal", label: "Pessoal", color: "var(--sc-neon)" },
  { key: "relationship", label: "Casal", color: "var(--sc-neon-2)" },
];
const TOTAL_SERIES: ReadonlyArray<CumulativeSeries> = [{ key: "spent", label: "Tudo", color: "var(--sc-neon)" }];

function CumulativeChart({
  rows,
  daysInMonth,
  todayDay,
  mode,
  ariaLabel,
}: {
  rows: CumulativeRow[];
  daysInMonth: number;
  todayDay: number | null;
  mode: CumulativeMode;
  ariaLabel: string;
}) {
  const reduce = useReducedMotion();
  const baseId = `sc-cum-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const series = mode === "split" ? SPLIT_SERIES : TOTAL_SERIES;
  const ticks = useMemo(() => {
    const out = [1, 5, 10, 15, 20, 25].filter((d) => d < daysInMonth - 2);
    out.push(daysInMonth);
    return out;
  }, [daysInMonth]);
  const todayRow = todayDay != null ? rows.find((r) => r.day === todayDay) : undefined;
  const lead = series[0];
  return (
    <div className="sc-chart">
      <div role="img" aria-label={ariaLabel} style={{ height: 230 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <ComposedChart data={rows} margin={{ top: 18, right: 14, bottom: 0, left: 10 }}>
            <defs>
              <filter id={`${baseId}-glow`} filterUnits="userSpaceOnUse" x="-10%" y="-10%" width="120%" height="120%">
                <feGaussianBlur in="SourceGraphic" stdDeviation={4} result="b" />
                <feColorMatrix in="b" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.7 0" result="g" />
                <feMerge>
                  <feMergeNode in="g" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              {series.map((s) => (
                <linearGradient key={s.key} id={`${baseId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" style={{ stopColor: s.color, stopOpacity: 0.42 }} />
                  <stop offset="70%" style={{ stopColor: s.color, stopOpacity: 0.06 }} />
                  <stop offset="100%" style={{ stopColor: s.color, stopOpacity: 0 }} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke="var(--sc-grid)" strokeDasharray="3 5" />
            <XAxis
              dataKey="day"
              type="number"
              domain={[1, daysInMonth]}
              ticks={ticks}
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 10, fill: "var(--sc-axis)" }}
              tickMargin={8}
            />
            <YAxis hide domain={[0, "auto"]} />
            <Tooltip
              cursor={{ stroke: "var(--sc-neon)", strokeOpacity: 0.5, strokeDasharray: "3 4" }}
              content={
                <ChartTooltip
                  valueFormatter={(v) => formatBRL(v)}
                  labelFormatter={(l) => `até o dia ${l}`}
                  hideName={series.length === 1}
                />
              }
            />
            {series.map((s) => (
              <Area
                key={`a-${s.key}`}
                type="monotone"
                dataKey={s.key}
                stroke="none"
                fill={`url(#${baseId}-${s.key})`}
                fillOpacity={1}
                tooltipType="none"
                legendType="none"
                activeDot={false}
                isAnimationActive={!reduce}
                animationDuration={900}
              />
            ))}
            {series.map((s) => (
              <Line
                key={`l-${s.key}`}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={s.color}
                strokeWidth={2.25}
                strokeLinecap="round"
                dot={false}
                activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--background)", fill: s.color }}
                filter={`url(#${baseId}-glow)`}
                isAnimationActive={!reduce}
                animationDuration={900}
              />
            ))}
            {todayDay != null && (
              <ReferenceLine
                x={todayDay}
                stroke="var(--sc-neon)"
                strokeOpacity={0.7}
                strokeDasharray="2 4"
                label={{
                  value: "hoje",
                  position: todayDay > daysInMonth * 0.8 ? "insideTopRight" : "insideTopLeft",
                  fontSize: 10,
                  fontWeight: 700,
                  fill: "var(--sc-neon-ink)",
                }}
              />
            )}
            {todayRow &&
              series.map((s) => (
                <ReferenceDot
                  key={`d-${s.key}`}
                  x={todayRow.day}
                  y={todayRow[s.key]}
                  r={s.key === lead?.key ? 5 : 4}
                  fill={s.color}
                  stroke="var(--background)"
                  strokeWidth={2}
                  filter={`url(#${baseId}-glow)`}
                />
              ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {series.length > 1 && (
        <ul className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
          {series.map((s) => (
            <li key={s.key} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-0.5 w-3.5 rounded-full"
                style={{ background: s.color, boxShadow: `0 0 8px ${s.color}` }}
              />
              {s.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CumulativeCard({ summary }: { summary: MonthSummary }) {
  const [mode, setMode] = useState<CumulativeMode>("split");
  const rows = useMemo<CumulativeRow[]>(
    () =>
      summary.cumulative.map((p) => ({
        day: p.day,
        spent: p.spent,
        personal: p.personal,
        relationship: p.relationship,
      })),
    [summary.cumulative],
  );
  const last = rows[rows.length - 1];
  const todayDay = summary.today ? dayOfMonth(summary.today.date) : null;
  const hasAny = last !== undefined && (last.spent > 0 || last.relationship > 0 || last.personal > 0);
  const modes: ReadonlyArray<{ value: CumulativeMode; label: string }> = [
    { value: "split", label: "Pessoal e casal" },
    { value: "total", label: "Tudo" },
  ];
  return (
    <GlassCard className="p-4 sm:p-5">
      <SectionTitle
        as="h3"
        eyebrow="acumulado"
        title="O mês"
        accent="subindo"
        description={
          last
            ? `Até o dia ${last.day}: ${formatBRL(last.spent)} no total, ${formatBRL(last.personal)} pessoal e ${formatBRL(last.relationship)} com o casal.`
            : undefined
        }
        action={
          hasAny ? (
            <div role="group" aria-label="O que mostrar no gráfico" className="flex gap-1.5">
              {modes.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  aria-pressed={mode === m.value}
                  onClick={() => setMode(m.value)}
                  className={cn(
                    "min-h-10 rounded-full px-3 text-xs font-semibold transition-colors",
                    mode === m.value
                      ? "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)] shadow-[inset_0_0_0_1px_var(--sc-neon-glow)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
          ) : undefined
        }
      />
      <div className="mt-4">
        {hasAny ? (
          <CumulativeChart
            rows={rows}
            daysInMonth={summary.days.length}
            todayDay={todayDay}
            mode={mode}
            ariaLabel={`Gasto acumulado em ${summary.label}`}
          />
        ) : (
          <EmptyGlass
            compact
            icon={<TrendingUp />}
            title="Ainda não tem gasto pra desenhar"
            description="Assim que os lançamentos e os dates com valor entrarem, a curva do período aparece aqui."
          />
        )}
      </div>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Barras por dia
// ---------------------------------------------------------------------------
interface DayBarRow {
  date: string;
  day: number;
  weekday: number;
  personal: number;
  status: DayStatus;
}

function DailyBarsCard({
  summary,
  onOpenDay,
  onNavigate,
}: {
  summary: MonthSummary;
  onOpenDay: (date: string) => void;
  onNavigate: (tab: SpendTab) => void;
}) {
  const rows = useMemo<DayBarRow[]>(
    () =>
      summary.days.map((d) => ({
        date: d.date,
        day: dayOfMonth(d.date),
        weekday: d.weekday,
        personal: d.personal,
        status: d.status,
      })),
    [summary.days],
  );
  const hasAny = rows.some((r) => r.personal > 0);
  const { daily } = summary;
  const byDay = useMemo(() => new Map(rows.map((r) => [String(r.day), r])), [rows]);
  return (
    <GlassCard className="p-4 sm:p-5">
      <SectionTitle
        as="h3"
        eyebrow="dia a dia"
        title="Gasto pessoal"
        accent="por dia"
        description={`Teto de ${formatBRL(daily.limit)} nos dias combinados. Média até agora: ${formatBRL(daily.avgPersonal)}.`}
        action={
          <button type="button" onClick={() => onNavigate("daily")} className={cn(btnSecondarySm, "min-h-10")}>
            Abrir dia a dia
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </button>
        }
      />
      <div className="mt-4">
        {hasAny ? (
          <>
            <NeonBarChart
              data={rows}
              xKey="day"
              yKey="personal"
              label="Pessoal"
              height={210}
              maxBarSize={18}
              color={(d) => STATUS_BAR_COLOR[d.status]}
              referenceLine={daily.limit > 0 ? { value: daily.limit, label: `teto ${formatBRLCompact(daily.limit)}` } : undefined}
              onBarClick={(d) => onOpenDay(d.date)}
              tooltipLabelFormatter={(x) => {
                const row = byDay.get(x);
                return row ? dayLabel(row) : `dia ${x}`;
              }}
              ariaLabel={`Gasto pessoal por dia em ${summary.label}. Toque numa barra pra abrir o dia.`}
            />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusPill tone="ok">{daily.daysOk} no limite</StatusPill>
              <StatusPill tone="warn">{plural(daily.daysJustified, "justificado", "justificados")}</StatusPill>
              <StatusPill tone="bad">{daily.pending.length} sem justificar</StatusPill>
              <span className="ml-auto text-[11px] text-muted-foreground">toque numa barra pra abrir o dia</span>
            </div>
          </>
        ) : (
          <EmptyGlass
            compact
            icon={<Wallet />}
            title="Nenhum gasto pessoal nesse mês"
            description="Os dias aparecem em barras, coloridos por quem ficou no teto, quem estourou e quem já foi justificado."
          />
        )}
      </div>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Pra onde foi o dinheiro
// ---------------------------------------------------------------------------
function RadarTile({
  emoji,
  label,
  total,
  detail,
  hue,
  onClick,
}: {
  emoji: string;
  label: string;
  total: number;
  detail: string;
  hue: number;
  onClick: () => void;
}) {
  return (
    <GlassCard as="button" onClick={onClick} className="p-3.5 text-left" aria-label={`${label}: ${formatBRL(total)}. Abrir radar.`}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-2xl text-lg"
          style={{
            background: `color-mix(in oklab, ${hueColor(hue)} 16%, transparent)`,
            boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${hueColor(hue)} 30%, transparent)`,
          }}
        >
          {emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
          <p className="sc-num mt-0.5 truncate text-lg font-semibold leading-tight" style={{ color: hueColor(hue) }}>
            {formatBRL(total)}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">{detail}</p>
        </div>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </div>
    </GlassCard>
  );
}

function GroupsCard({ summary, onNavigate }: { summary: MonthSummary; onNavigate: (tab: SpendTab) => void }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const groups = useMemo(() => summary.groups.filter((g) => g.total > 0), [summary.groups]);

  const donutData = useMemo<NeonDonutSlice[]>(() => {
    const top = groups.slice(0, DONUT_SLICES);
    const rest = groups.slice(DONUT_SLICES);
    const data: NeonDonutSlice[] = top.map((g) => ({ key: g.group, label: g.label, value: g.total, hue: g.hue }));
    const restTotal = rest.reduce((sum, g) => sum + g.total, 0);
    if (restTotal > 0) data.push({ key: "__rest", label: "Demais grupos", value: restTotal, color: "muted" });
    return data;
  }, [groups]);

  const topKeys = useMemo(() => new Set(groups.slice(0, DONUT_SLICES).map((g) => g.group as string)), [groups]);
  const sliceKeyOf = (g: GroupSlice) => (topKeys.has(g.group) ? g.group : "__rest");
  const active = activeKey == null ? null : (groups.find((g) => g.group === activeKey) ?? null);
  const visible = expanded ? groups : groups.slice(0, RANK_COLLAPSED);
  const maxTotal = groups[0]?.total ?? 0;
  const { delivery, ride, silly } = summary;
  const hasRadar = (delivery?.total ?? 0) > 0 || (ride?.total ?? 0) > 0 || silly.total > 0;

  return (
    <GlassCard className="p-4 sm:p-5">
      <SectionTitle
        as="h3"
        eyebrow="categorias"
        title="Pra onde foi"
        accent="o dinheiro"
        description="Agrupado sozinho pelo nome do estabelecimento: delivery, corridas, besteiras e o resto."
        action={
          <button type="button" onClick={() => onNavigate("radar")} className={cn(btnSecondarySm, "min-h-10")}>
            Abrir radar
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </button>
        }
      />

      {groups.length === 0 ? (
        <EmptyGlass
          compact
          className="mt-2"
          icon={<Landmark />}
          title="Sem despesas categorizadas nesse mês"
          description="Quando os lançamentos chegarem, cada gasto cai no seu grupo e o gráfico se monta sozinho."
        />
      ) : (
        <div className="mt-5 grid items-center gap-6 md:grid-cols-[auto_minmax(0,1fr)]">
          <NeonDonut
            data={donutData}
            size={208}
            thickness={0.26}
            activeKey={active ? sliceKeyOf(active) : null}
            onSliceClick={(slice) =>
              setActiveKey((cur) => (slice.key === "__rest" || cur === slice.key ? null : slice.key))
            }
            ariaLabel="Despesas por grupo"
          >
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              {active ? active.label : "despesas"}
            </span>
            <span className="sc-num sc-neon-text mt-1 text-lg font-semibold leading-none">
              {formatBRLCompact(active ? active.total : summary.expense)}
            </span>
            <span className="sc-num mt-1 text-[11px] text-muted-foreground">
              {active ? `${pctText(active.share)} do total` : plural(groups.length, "grupo", "grupos")}
            </span>
          </NeonDonut>

          <div className="min-w-0">
            <ul className="space-y-1">
              {visible.map((g, i) => {
                const isActive = activeKey === g.group;
                return (
                  <li key={g.group}>
                    <button
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveKey(isActive ? null : g.group)}
                      className={cn(
                        "block min-h-11 w-full rounded-2xl px-2.5 py-2 text-left transition-colors",
                        isActive ? "bg-[var(--sc-neon-soft)]" : "hover:bg-[var(--sc-track)]",
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <span className="sc-num w-4 shrink-0 text-right text-[11px] text-muted-foreground">{i + 1}</span>
                        <span aria-hidden="true" className="shrink-0 text-base leading-none">
                          {g.emoji}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">{g.label}</span>
                        <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(g.total)}</span>
                        <span className="sc-num w-9 shrink-0 text-right text-[11px] text-muted-foreground">
                          {pctText(g.share)}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className="mt-1.5 block h-1 overflow-hidden rounded-full"
                        style={{ background: "var(--sc-track)" }}
                      >
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${maxTotal > 0 ? Math.max((g.total / maxTotal) * 100, 2) : 0}%`,
                            background: hueColor(g.hue),
                            boxShadow: `0 0 10px ${hueColor(g.hue)}`,
                          }}
                        />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {groups.length > RANK_COLLAPSED && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="mt-1 inline-flex min-h-10 items-center px-2.5 text-xs font-semibold text-[var(--sc-neon-ink)]"
              >
                {expanded ? "Mostrar menos" : `Ver os ${groups.length} grupos`}
              </button>
            )}
            {active && active.merchants.length > 0 && (
              <p className="mt-2 px-2.5 text-xs text-muted-foreground">
                Mais pesados em {active.label.toLowerCase()}:{" "}
                {active.merchants
                  .slice(0, 3)
                  .map((m) => `${m.name} (${formatBRLCompact(m.total)})`)
                  .join(", ")}
                .
              </p>
            )}
          </div>
        </div>
      )}

      {hasRadar && (
        <>
          <hr className="sc-neon-line my-5" />
          <div className="grid gap-3 sm:grid-cols-3">
            {delivery && delivery.total > 0 && (
              <RadarTile
                emoji={delivery.emoji}
                label={delivery.label}
                total={delivery.total}
                hue={delivery.hue}
                detail={`${plural(delivery.count, "pedido", "pedidos")} · ${pctText(delivery.share)} do total`}
                onClick={() => onNavigate("radar")}
              />
            )}
            {ride && ride.total > 0 && (
              <RadarTile
                emoji={ride.emoji}
                label={ride.label}
                total={ride.total}
                hue={ride.hue}
                detail={`${plural(ride.count, "corrida", "corridas")} · ${pctText(ride.share)} do total`}
                onClick={() => onNavigate("radar")}
              />
            )}
            {silly.total > 0 && (
              <RadarTile
                emoji="🍬"
                label="Gastos bobos"
                total={silly.total}
                hue={340}
                detail={`${plural(silly.count, "besteira", "besteiras")}${
                  summary.expense > 0 ? ` · ${pctText(silly.total / summary.expense)} do total` : ""
                }`}
                onClick={() => onNavigate("radar")}
              />
            )}
          </div>
        </>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Banco — conectar / sincronizar
// ---------------------------------------------------------------------------
function BankCard({
  connected,
  syncing,
  datesCost,
  onSync,
  onConnect,
}: {
  connected: boolean;
  syncing: boolean;
  datesCost: number;
  onSync: () => void;
  onConnect: () => void;
}) {
  return (
    <GlassCard tone="tint" glow="accent" className="p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <span
          aria-hidden="true"
          className="sc-neon-ring flex size-14 shrink-0 items-center justify-center rounded-full bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]"
        >
          <Landmark className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-balance font-serif text-xl italic leading-tight sm:text-2xl">
            {connected ? "Banco conectado, falta puxar os lançamentos" : "Conecta o banco e isso aqui se preenche sozinho"}
          </p>
          <p className="mt-1.5 text-pretty text-sm text-muted-foreground">
            {connected
              ? "Ainda não chegou nenhum lançamento. Sincroniza agora pra trazer extrato, faturas e categorias."
              : "Em Contas e faturas você liga a conta e o cartão. Extrato, faturas, delivery, corridas e o limite diário passam a ser calculados automaticamente."}{" "}
            {datesCost > 0
              ? `Enquanto isso, os dates já contam: ${formatBRL(datesCost)} nesse mês.`
              : "Enquanto isso, os dates com valor já aparecem nos dias deles."}
          </p>
        </div>
        {connected ? (
          <button type="button" onClick={onSync} disabled={syncing} className={cn(btnPrimary, "min-h-11 shrink-0")}>
            {syncing ? (
              <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <RefreshCw aria-hidden="true" className="size-4" />
            )}
            {syncing ? "Sincronizando…" : "Sincronizar agora"}
          </button>
        ) : (
          <button type="button" onClick={onConnect} className={cn(btnPrimary, "min-h-11 shrink-0")}>
            Conectar banco
            <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        )}
      </div>
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------
function OverviewSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Carregando o painel">
      <GlassSkeleton className="h-56" />
      <GlassSkeleton className="h-20" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GlassSkeleton className="h-28" />
        <GlassSkeleton className="h-28" />
        <GlassSkeleton className="h-28" />
        <GlassSkeleton className="h-28" />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <GlassSkeleton className="h-40" />
        <GlassSkeleton className="h-40" />
      </div>
      <GlassSkeleton className="h-72" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function OverviewSection({ summary, api, onOpenDay, onNavigate }: SectionProps) {
  const [syncBusy, setSyncBusy] = useState(false);

  if (api.loading) return <OverviewSkeleton />;

  const noTransactions = api.input.transactions.length === 0;
  const showBankCard = noTransactions;
  const syncing = syncBusy || api.syncing;

  async function handleSync() {
    if (syncing) return;
    setSyncBusy(true);
    try {
      await api.syncBank();
      toast.success("Busquei no banco. O que ele ainda não mandou chega nas próximas horas.");
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra sincronizar agora. Tenta de novo daqui a pouco."));
    } finally {
      setSyncBusy(false);
    }
  }

  const today = summary.today;

  return (
    <div className="space-y-4 sm:space-y-5">
      {showBankCard && (
        <Reveal index={0}>
          <BankCard
            connected={api.hasBankConnection}
            syncing={syncing}
            datesCost={summary.relationship.datesCost}
            onSync={() => void handleSync()}
            onConnect={() => onNavigate("cards")}
          />
        </Reveal>
      )}

      <Reveal index={1}>
        {today ? (
          <TodayHero day={today} onOpen={() => onOpenDay(today.date)} />
        ) : (
          <MonthHero summary={summary} onOpen={() => onNavigate("daily")} />
        )}
      </Reveal>

      <Reveal index={2}>
        <AlertStrip summary={summary} onOpenDay={onOpenDay} onNavigate={onNavigate} />
      </Reveal>

      {summary.deliveryRule.active && (
        <Reveal index={2}>
          <DeliveryRuleCard summary={summary} onOpenDay={onOpenDay} />
        </Reveal>
      )}

      <Reveal index={3}>
        <KpiTiles summary={summary} onNavigate={onNavigate} />
      </Reveal>

      <Reveal index={4}>
        <BudgetsRow summary={summary} onNavigate={onNavigate} />
      </Reveal>

      <Reveal index={5} className="grid gap-4 sm:gap-5 xl:grid-cols-2">
        <CumulativeCard summary={summary} />
        <DailyBarsCard summary={summary} onOpenDay={onOpenDay} onNavigate={onNavigate} />
      </Reveal>

      <Reveal index={6}>
        <GroupsCard summary={summary} onNavigate={onNavigate} />
      </Reveal>
    </div>
  );
}
