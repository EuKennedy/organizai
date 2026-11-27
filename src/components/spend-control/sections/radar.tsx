import { errorMessage } from "@/lib/spend-control/input";
import { useMemo, useState, type ReactNode } from "react";
import { Bike, CarFront, Check, ChevronDown, ChevronRight, Cookie, Loader2, Plus, Radar, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { NeonBarChart } from "@/components/spend-control/charts";
import {
  EmptyGlass,
  GlassBadge,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  ProgressBar,
  SectionTitle,
} from "@/components/spend-control/glass";
import { SPEND_GROUPS, dayOfMonth, formatBRL, formatBRLCompact, weekdayShort } from "@/lib/spend-control/engine";
import type { DaySummary, GroupSlice, SectionProps, SpendGroup, SpendTx } from "@/lib/spend-control/types";
import { btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Helpers (não exportados)
// ---------------------------------------------------------------------------
const SUGGESTION_MAX_AMOUNT = 30;
const LIST_PREVIEW = 5;
/** grupos que nunca fazem sentido como "besteira" */
const NEVER_SILLY: ReadonlySet<SpendGroup> = new Set<SpendGroup>([
  "home",
  "fees",
  "transfers",
  "subscriptions",
  "education",
  "health",
]);
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_LONG = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

function hueColor(hue: number): string {
  return `oklch(var(--sc-hue-l) var(--sc-hue-c) ${hue})`;
}

function hueSoft(hue: number): string {
  return `color-mix(in oklab, ${hueColor(hue)} 16%, transparent)`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function percentLabel(fraction: number): string {
  const pct = fraction * 100;
  if (pct > 0 && pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

type WeekdayLookup = ReadonlyMap<string, number>;

function dayLabel(date: string, weekdays: WeekdayLookup): string {
  const wd = weekdays.get(date);
  const day = String(dayOfMonth(date)).padStart(2, "0");
  return wd === undefined ? `dia ${day}` : `${weekdayShort(wd)} ${day}`;
}

function isCountedExpense(tx: SpendTx): boolean {
  return tx.counts && tx.type === "expense";
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------
function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="@container min-w-0">
      <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground uppercase">{label}</p>
      <p className="sc-num truncate text-[clamp(0.75rem,13cqi,0.875rem)] font-semibold text-foreground">{value}</p>
    </div>
  );
}

function HueBar({ value, max, hue, label }: { value: number; max: number; hue: number; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="h-1.5 w-full overflow-hidden rounded-full"
      style={{ background: "var(--sc-track)" }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none"
        style={{
          width: `${pct}%`,
          background: `linear-gradient(90deg, ${hueSoft(hue)}, ${hueColor(hue)})`,
          boxShadow: `0 0 10px ${hueSoft(hue)}`,
        }}
      />
    </div>
  );
}

function MerchantBars({ merchants, hue }: { merchants: GroupSlice["merchants"]; hue: number }) {
  const max = merchants.reduce((m, x) => Math.max(m, x.total), 0);
  return (
    <ul className="space-y-2.5">
      {merchants.map((m, i) => (
        <li key={m.name}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="sc-num w-4 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
              <span className="truncate font-medium text-foreground">{m.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{m.count}x</span>
            </span>
            <span className="sc-num shrink-0 font-semibold text-foreground">{formatBRL(m.total)}</span>
          </div>
          <HueBar value={m.total} max={max} hue={hue} label={`${m.name}: ${formatBRL(m.total)}`} />
        </li>
      ))}
    </ul>
  );
}

function TxRow({
  tx,
  weekdays,
  onOpen,
  trailing,
}: {
  tx: SpendTx;
  weekdays: WeekdayLookup;
  onOpen: (date: string) => void;
  trailing?: ReactNode;
}) {
  return (
    <li className="sc-glass-lite flex items-stretch gap-1 rounded-2xl">
      <button
        type="button"
        onClick={() => onOpen(tx.date)}
        aria-label={`${tx.label}, ${formatBRL(tx.amount)}, ${dayLabel(tx.date, weekdays)}. Abrir o dia`}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span className="sc-num w-12 shrink-0 text-xs text-muted-foreground">{dayLabel(tx.date, weekdays)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{tx.label}</span>
          {tx.relationship ? <span className="block text-[11px] text-muted-foreground">relacionamento</span> : null}
        </span>
        <span className="sc-num shrink-0 text-sm font-semibold text-foreground">{formatBRL(tx.amount)}</span>
        {trailing ? null : <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
      </button>
      {trailing}
    </li>
  );
}

function ShowMore({ expanded, hidden, onToggle }: { expanded: boolean; hidden: number; onToggle: () => void }) {
  if (hidden <= 0 && !expanded) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className={cn(btnSecondarySm, "mt-2 min-h-10 w-full")}
    >
      {expanded ? "Mostrar menos" : `Ver mais ${hidden}`}
      <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} aria-hidden />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Holofote: delivery / corridas
// ---------------------------------------------------------------------------
interface SpotlightProps {
  eyebrow: string;
  title: string;
  accent: string;
  icon: ReactNode;
  hue: number;
  slice: GroupSlice | null;
  transactions: SpendTx[];
  unitOne: string;
  unitMany: string;
  listTitle: string;
  emptyTitle: string;
  emptyDescription: string;
  weekdays: WeekdayLookup;
  onOpenDay: (date: string) => void;
}

function Spotlight({
  eyebrow,
  title,
  accent,
  icon,
  hue,
  slice,
  transactions,
  unitOne,
  unitMany,
  listTitle,
  emptyTitle,
  emptyDescription,
  weekdays,
  onOpenDay,
}: SpotlightProps) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? transactions : transactions.slice(0, LIST_PREVIEW);
  const hasData = slice !== null && slice.count > 0;

  return (
    <GlassCard className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <SectionTitle as="h3" eyebrow={eyebrow} title={title} accent={accent} />
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-2xl"
          style={{ background: hueSoft(hue), color: hueColor(hue), boxShadow: `0 0 22px ${hueSoft(hue)}` }}
        >
          {icon}
        </span>
      </div>

      {hasData ? (
        <>
          <div>
            <NeonNumber value={slice.total} className="font-serif text-4xl italic sm:text-5xl" />
            <div className="mt-3 grid grid-cols-3 gap-3">
              <MiniStat label="quantas" value={plural(slice.count, unitOne, unitMany)} />
              <MiniStat label="ticket médio" value={formatBRL(slice.total / slice.count)} />
              <MiniStat label="do mês" value={percentLabel(slice.share)} />
            </div>
          </div>

          {slice.merchants.length > 0 ? (
            <div>
              <p className="mb-2 text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                Onde mais foi
              </p>
              <MerchantBars merchants={slice.merchants} hue={hue} />
            </div>
          ) : null}

          {transactions.length > 0 ? (
            <div>
              <p className="mb-2 text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
                {listTitle}
              </p>
              <ul className="space-y-1.5">
                {visible.map((tx) => (
                  <TxRow key={tx.id} tx={tx} weekdays={weekdays} onOpen={onOpenDay} />
                ))}
              </ul>
              <ShowMore
                expanded={expanded}
                hidden={transactions.length - LIST_PREVIEW}
                onToggle={() => setExpanded((v) => !v)}
              />
            </div>
          ) : null}
        </>
      ) : (
        <EmptyGlass compact icon={icon} title={emptyTitle} description={emptyDescription} />
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Besteiras
// ---------------------------------------------------------------------------
function SillyAction({
  busy,
  disabled,
  label,
  ariaLabel,
  icon,
  onClick,
}: {
  busy: boolean;
  disabled: boolean;
  label: string;
  ariaLabel: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className="my-1 mr-1 inline-flex min-h-10 shrink-0 items-center gap-1 rounded-xl border border-border/60 px-2.5 text-[11px] font-medium text-foreground/80 transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : icon}
      <span>{label}</span>
    </button>
  );
}

function SillyPanel({
  summary,
  api,
  weekdays,
  onOpenDay,
}: Pick<SectionProps, "summary" | "api" | "onOpenDay"> & { weekdays: WeekdayLookup }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAllSilly, setShowAllSilly] = useState(false);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const hue = SPEND_GROUPS.silly.hue;
  const { total, count, transactions } = summary.silly;

  const suggestions = useMemo(
    () =>
      summary.transactions.filter(
        (tx) =>
          isCountedExpense(tx) &&
          !tx.isSilly &&
          tx.silly !== false &&
          tx.amount > 0 &&
          tx.amount <= SUGGESTION_MAX_AMOUNT &&
          !NEVER_SILLY.has(tx.group),
      ),
    [summary.transactions],
  );

  const setSilly = async (tx: SpendTx, silly: boolean) => {
    if (busyId !== null) return;
    setBusyId(tx.id);
    try {
      await api.updateTransaction(tx.id, { silly });
      toast.success(silly ? `${tx.label} virou besteira` : `${tx.label} não conta mais como besteira`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const visibleSilly = showAllSilly ? transactions : transactions.slice(0, LIST_PREVIEW);
  const visibleSuggestions = showAllSuggestions ? suggestions : suggestions.slice(0, LIST_PREVIEW);
  const share = summary.expense > 0 ? total / summary.expense : 0;

  return (
    <GlassCard className="flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <SectionTitle
          as="h3"
          eyebrow="Gastos bobos"
          title="As"
          accent="besteiras"
          description="Doce, conveniência, lanchinho: o que some sem você perceber."
        />
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-2xl"
          style={{ background: hueSoft(hue), color: hueColor(hue), boxShadow: `0 0 22px ${hueSoft(hue)}` }}
        >
          <Cookie className="size-5" />
        </span>
      </div>

      {count > 0 ? (
        <div>
          <NeonNumber value={total} className="font-serif text-4xl italic sm:text-5xl" />
          <div className="mt-3 grid grid-cols-3 gap-3">
            <MiniStat label="quantas" value={plural(count, "vez", "vezes")} />
            <MiniStat label="média" value={formatBRL(total / count)} />
            <MiniStat label="do mês" value={percentLabel(share)} />
          </div>
        </div>
      ) : (
        <EmptyGlass
          compact
          icon={<Cookie className="size-5" />}
          title="Nenhuma besteira neste mês"
          description={
            suggestions.length > 0
              ? "Nada foi detectado sozinho. Dá uma olhada nas sugestões aqui embaixo."
              : "Quando aparecer um gasto bobo, ele cai aqui."
          }
        />
      )}

      <p className="flex items-start gap-2 rounded-2xl px-3 py-2.5 text-xs leading-relaxed text-muted-foreground sc-glass-lite">
        <Sparkles className="mt-0.5 size-3.5 shrink-0" style={{ color: "var(--sc-neon-ink)" }} aria-hidden />
        <span>
          A detecção é automática e pode errar: ela olha o nome do lugar e o valor. Você manda: tira o que não é
          besteira e marca o que escapou.
        </span>
      </p>

      {transactions.length > 0 ? (
        <div>
          <p className="mb-2 text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
            Marcadas como besteira
          </p>
          <ul className="space-y-1.5">
            {visibleSilly.map((tx) => (
              <TxRow
                key={tx.id}
                tx={tx}
                weekdays={weekdays}
                onOpen={onOpenDay}
                trailing={
                  <SillyAction
                    busy={busyId === tx.id}
                    disabled={busyId !== null}
                    label="Não é"
                    ariaLabel={`${tx.label} não é besteira`}
                    icon={<X className="size-3.5" aria-hidden />}
                    onClick={() => void setSilly(tx, false)}
                  />
                }
              />
            ))}
          </ul>
          <ShowMore
            expanded={showAllSilly}
            hidden={transactions.length - LIST_PREVIEW}
            onToggle={() => setShowAllSilly((v) => !v)}
          />
        </div>
      ) : null}

      {suggestions.length > 0 ? (
        <div>
          <p className="mb-1 text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">
            Será que é besteira?
          </p>
          <p className="mb-2 text-xs text-muted-foreground">
            Gastos de até {formatBRL(SUGGESTION_MAX_AMOUNT)} que não foram marcados.
          </p>
          <ul className="space-y-1.5">
            {visibleSuggestions.map((tx) => (
              <TxRow
                key={tx.id}
                tx={tx}
                weekdays={weekdays}
                onOpen={onOpenDay}
                trailing={
                  <SillyAction
                    busy={busyId === tx.id}
                    disabled={busyId !== null}
                    label="É besteira"
                    ariaLabel={`Marcar ${tx.label} como besteira`}
                    icon={<Plus className="size-3.5" aria-hidden />}
                    onClick={() => void setSilly(tx, true)}
                  />
                }
              />
            ))}
          </ul>
          <ShowMore
            expanded={showAllSuggestions}
            hidden={suggestions.length - LIST_PREVIEW}
            onToggle={() => setShowAllSuggestions((v) => !v)}
          />
        </div>
      ) : null}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Todas as categorias inteligentes
// ---------------------------------------------------------------------------
function GroupRow({ slice, open, onToggle }: { slice: GroupSlice; open: boolean; onToggle: () => void }) {
  const panelId = `sc-radar-group-${slice.group}`;
  const canExpand = slice.merchants.length > 0;
  return (
    <li className="sc-glass-lite rounded-2xl">
      <button
        type="button"
        onClick={onToggle}
        disabled={!canExpand}
        aria-expanded={canExpand ? open : undefined}
        aria-controls={canExpand ? panelId : undefined}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-xl text-base"
          style={{ background: hueSoft(slice.hue) }}
        >
          {slice.emoji}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium text-foreground">{slice.label}</span>
            <span className="sc-num shrink-0 text-sm font-semibold text-foreground">{formatBRL(slice.total)}</span>
          </span>
          <span className="mt-1.5 block">
            <HueBar
              value={slice.share}
              max={1}
              hue={slice.hue}
              label={`${slice.label}: ${percentLabel(slice.share)} do mês`}
            />
          </span>
          <span className="mt-1 flex justify-between gap-2 text-[11px] text-muted-foreground">
            <span>{plural(slice.count, "lançamento", "lançamentos")}</span>
            <span className="sc-num">{percentLabel(slice.share)} do mês</span>
          </span>
        </span>
        {canExpand ? (
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
            aria-hidden
          />
        ) : null}
      </button>
      {canExpand && open ? (
        <div id={panelId} className="px-3 pt-1 pb-3">
          <MerchantBars merchants={slice.merchants} hue={slice.hue} />
        </div>
      ) : null}
    </li>
  );
}

function GroupsPanel({ groups }: { groups: GroupSlice[] }) {
  const [openGroup, setOpenGroup] = useState<SpendGroup | null>(null);
  return (
    <GlassCard className="flex flex-col gap-4 p-4 sm:p-5">
      <SectionTitle
        as="h3"
        eyebrow="Raio-x"
        title="Todas as categorias"
        accent="inteligentes"
        description="Toque numa categoria pra ver onde o dinheiro foi."
      />
      {groups.length > 0 ? (
        <ul className="grid gap-2 lg:grid-cols-2">
          {groups.map((slice) => (
            <GroupRow
              key={slice.group}
              slice={slice}
              open={openGroup === slice.group}
              onToggle={() => setOpenGroup((cur) => (cur === slice.group ? null : slice.group))}
            />
          ))}
        </ul>
      ) : (
        <EmptyGlass compact title="Sem categorias ainda" description="Assim que houver gastos no mês, eles aparecem aqui." />
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Padrão por dia da semana
// ---------------------------------------------------------------------------
interface WeekdayDatum {
  weekday: number;
  label: string;
  avg: number;
  days: number;
  isLimitDay: boolean;
}

function buildWeekdayPattern(days: DaySummary[]): WeekdayDatum[] {
  const acc = new Map<number, { total: number; days: number; limit: boolean }>();
  for (const d of days) {
    if (d.status === "future") continue;
    const cur = acc.get(d.weekday) ?? { total: 0, days: 0, limit: false };
    cur.total += d.total;
    cur.days += 1;
    cur.limit = cur.limit || d.isLimitDay;
    acc.set(d.weekday, cur);
  }
  return WEEKDAY_ORDER.map((weekday) => {
    const cur = acc.get(weekday);
    return {
      weekday,
      label: weekdayShort(weekday),
      avg: cur && cur.days > 0 ? cur.total / cur.days : 0,
      days: cur?.days ?? 0,
      isLimitDay: cur?.limit ?? false,
    };
  });
}

function WeekdayPanel({ days }: { days: DaySummary[] }) {
  const data = useMemo(() => buildWeekdayPattern(days), [days]);
  const top = data.reduce<WeekdayDatum | null>((best, d) => (d.avg > (best?.avg ?? 0) ? d : best), null);
  const hasData = top !== null;

  return (
    <GlassCard className="flex flex-col gap-4 p-4 sm:p-5">
      <SectionTitle
        as="h3"
        eyebrow="Padrão"
        title="Seu gasto por"
        accent="dia da semana"
        description="Média de tudo que saiu em cada dia da semana neste mês."
      />
      {hasData ? (
        <>
          <NeonBarChart
            data={data}
            xKey="label"
            yKey="avg"
            label="Média do dia"
            height={180}
            activeX={top.label}
            color={(d) => (d.isLimitDay ? "accent" : "accent2")}
            valueFormatter={formatBRLCompact}
            ariaLabel="Gasto médio por dia da semana"
          />
          <div className="flex flex-wrap items-center gap-2">
            <GlassBadge tone="accent">
              {WEEKDAY_LONG[top.weekday] ?? top.label} é o dia mais caro: {formatBRL(top.avg)} em média
            </GlassBadge>
          </div>
        </>
      ) : (
        <EmptyGlass
          compact
          title="Ainda sem padrão"
          description="Com alguns dias de gastos dá pra ver em que dia da semana você mais gasta."
        />
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function RadarSection({ summary, api, onOpenDay, onNavigate }: SectionProps) {
  const weekdays = useMemo<WeekdayLookup>(() => new Map(summary.days.map((d) => [d.date, d.weekday])), [summary.days]);
  const deliveryTx = useMemo(
    () => summary.transactions.filter((tx) => isCountedExpense(tx) && tx.group === "delivery"),
    [summary.transactions],
  );
  const rideTx = useMemo(
    () => summary.transactions.filter((tx) => isCountedExpense(tx) && tx.group === "ride"),
    [summary.transactions],
  );
  const hasExpenses = useMemo(() => summary.transactions.some(isCountedExpense), [summary.transactions]);

  if (api.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando o radar">
        <GlassSkeleton className="h-16" />
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassSkeleton className="h-72" />
          <GlassSkeleton className="h-72" />
        </div>
        <GlassSkeleton className="h-64" />
      </div>
    );
  }

  if (!hasExpenses) {
    return (
      <EmptyGlass
        icon={<Radar className="size-6" />}
        title="O radar ainda não tem o que mostrar"
        description={
          api.hasBankConnection
            ? "Não há gastos neste mês. Sincronize o banco ou lance um gasto pra ver delivery, corridas e besteiras separados aqui."
            : "Conecte seu banco ou lance seus gastos: o app separa sozinho iFood, 99Food, Uber, 99 e as besteiras."
        }
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <button type="button" className={cn(btnSecondarySm, "min-h-10")} onClick={() => onNavigate("cards")}>
              {api.hasBankConnection ? "Ver cartões e banco" : "Conectar banco"}
            </button>
            <button type="button" className={cn(btnSecondarySm, "min-h-10")} onClick={() => onNavigate("statement")}>
              <Plus className="size-3.5" aria-hidden />
              Lançar gasto
            </button>
          </div>
        }
      />
    );
  }

  const radarTotal = (summary.delivery?.total ?? 0) + (summary.ride?.total ?? 0) + summary.silly.total;

  return (
    <div className="space-y-4">
      <SectionTitle
        eyebrow="Radar"
        title="Pra onde vai o"
        accent="dinheiro pequeno"
        description="Delivery, corridas e besteiras: os gastos que parecem pouco e somam muito."
        action={
          radarTotal > 0 ? (
            <GlassBadge tone="accent" icon={<Check className="size-3.5" aria-hidden />}>
              {formatBRLCompact(radarTotal)} no radar
            </GlassBadge>
          ) : undefined
        }
      />

      {summary.expense > 0 && radarTotal > 0 ? (
        <GlassCard tone="tint" className="p-4">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Delivery + corridas + besteiras</span>
            <span className="sc-num font-semibold text-foreground">
              {percentLabel(Math.min(radarTotal / summary.expense, 1))} do mês
            </span>
          </div>
          <ProgressBar
            value={Math.min(radarTotal, summary.expense)}
            max={summary.expense}
            overTone={null}
            label="Parte dos gastos do mês que foi em delivery, corridas e besteiras"
            valueText={`${formatBRL(radarTotal)} de ${formatBRL(summary.expense)}`}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Um pedido marcado como besteira entra nas duas contas, então a soma pode repetir alguns gastos.
          </p>
        </GlassCard>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Spotlight
          eyebrow="Delivery"
          title="Pedidos de"
          accent="comida"
          icon={<Bike className="size-5" />}
          hue={SPEND_GROUPS.delivery.hue}
          slice={summary.delivery}
          transactions={deliveryTx}
          unitOne="pedido"
          unitMany="pedidos"
          listTitle="Os pedidos"
          emptyTitle="Nenhum delivery neste mês"
          emptyDescription="iFood, 99Food, Rappi e afins aparecem aqui sozinhos."
          weekdays={weekdays}
          onOpenDay={onOpenDay}
        />
        <Spotlight
          eyebrow="Corridas"
          title="Uber, 99 e"
          accent="afins"
          icon={<CarFront className="size-5" />}
          hue={SPEND_GROUPS.ride.hue}
          slice={summary.ride}
          transactions={rideTx}
          unitOne="corrida"
          unitMany="corridas"
          listTitle="As corridas"
          emptyTitle="Nenhuma corrida neste mês"
          emptyDescription="Uber, 99 e outros apps de corrida aparecem aqui sozinhos."
          weekdays={weekdays}
          onOpenDay={onOpenDay}
        />
      </div>

      <SillyPanel summary={summary} api={api} weekdays={weekdays} onOpenDay={onOpenDay} />
      <WeekdayPanel days={summary.days} />
      <GroupsPanel groups={summary.groups} />
    </div>
  );
}
