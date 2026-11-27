/**
 * Controle de Gastos — seção "Lazer do mês".
 * Teto de lazer, planos do mês (planejado × teto) e o lazer que já rolou
 * de verdade (transações do grupo "leisure" + "eating_out").
 */
import { errorMessage, parseMoney } from "@/lib/spend-control/input";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  ChevronDown,
  Loader2,
  PartyPopper,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { RingGauge } from "@/components/spend-control/charts";
import {
  EmptyGlass,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  ProgressBar,
  SectionTitle,
  StatusPill,
} from "@/components/spend-control/glass";
import { Input } from "@/components/ui/input";
import { SPEND_GROUPS, formatBRL, monthLabel, weekdayShort } from "@/lib/spend-control/engine";
import type { LeisurePlan, SectionProps, SpendControlApi, SpendTx } from "@/lib/spend-control/types";
import { btnPrimarySm, btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";

const EMOJIS = ["🎬", "🍻", "🎮", "🎟️", "🏖️", "🍕", "⚽", "🎤"] as const;
const DEFAULT_EMOJI = "🎬";
const TX_PREVIEW = 6;

function moneyToInput(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
}

/** "2026-11-14" → "sáb, 14" (sem `new Date(string)`, que cai em UTC). */
function shortDay(date: string): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return date;
  return `${weekdayShort(new Date(y, m - 1, d).getDay())}, ${d}`;
}

function monthBounds(month: string): { min: string; max: string } {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return { min: "", max: "" };
  const last = new Date(y, m, 0).getDate();
  return { min: `${month}-01`, max: `${month}-${String(last).padStart(2, "0")}` };
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function LeisureSection({ summary, api, month, onOpenDay, onNavigate }: SectionProps) {
  const { leisure } = summary;
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const plans = useMemo(
    () => [...leisure.plans.filter((p) => !p.done), ...leisure.plans.filter((p) => p.done)],
    [leisure.plans],
  );

  const leisureTx = useMemo(
    () => summary.transactions.filter((t) => t.counts && t.type === "expense" && t.group === "leisure"),
    [summary.transactions],
  );
  const eatingTx = useMemo(
    () => summary.transactions.filter((t) => t.counts && t.type === "expense" && t.group === "eating_out"),
    [summary.transactions],
  );
  const eatingTotal = useMemo(() => eatingTx.reduce((sum, t) => sum + t.amount, 0), [eatingTx]);

  if (api.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando lazer do mês">
        <GlassSkeleton className="h-64" />
        <GlassSkeleton className="h-40" />
        <GlassSkeleton className="h-56" />
      </div>
    );
  }

  const label = monthLabel(month);
  const monthName = label.split(" ")[0] ?? label;

  return (
    <div className="space-y-4 lg:grid lg:grid-cols-5 lg:items-start lg:gap-5 lg:space-y-0">
      <div className="min-w-0 space-y-4 lg:col-span-2 lg:space-y-5">
        <BudgetCard summary={summary} api={api} month={month} monthName={monthName} />
        <PlannedBar
          budget={leisure.budget}
          planned={leisure.planned}
          done={leisure.plannedDone}
          spent={leisure.spent}
        />
      </div>

      <div className="min-w-0 space-y-4 lg:col-span-3 lg:space-y-5">
        <GlassCard className="p-4 sm:p-5">
          <SectionTitle
            as="h3"
            eyebrow={label}
            title="Planos de"
            accent="lazer"
            description="Escolhe o que você quer curtir no mês e vai marcando o que já rolou."
            action={
              !adding && plans.length > 0 ? (
                <button type="button" className={cn(btnPrimarySm, "min-h-10")} onClick={() => setAdding(true)}>
                  <Plus className="size-4" aria-hidden="true" /> Novo
                </button>
              ) : undefined
            }
          />

          {adding && (
            <div className="mt-4">
              <PlanForm
                key="new"
                api={api}
                month={month}
                onClose={() => setAdding(false)}
              />
            </div>
          )}

          {plans.length === 0 && !adding ? (
            <EmptyGlass
              compact
              icon={<PartyPopper />}
              title={`Bora planejar o lazer de ${monthName}?`}
              description="Cinema, barzinho, jogo, praia… Coloca aqui o que você quer fazer e quanto pretende gastar. Assim o lazer cabe no bolso sem culpa."
              action={
                <button type="button" className={cn(btnPrimarySm, "min-h-10")} onClick={() => setAdding(true)}>
                  <Plus className="size-4" aria-hidden="true" /> Planejar meu lazer
                </button>
              }
            />
          ) : (
            <ul className="mt-4 space-y-2">
              {plans.map((plan) =>
                editingId === plan.id ? (
                  <li key={plan.id}>
                    <PlanForm api={api} month={month} plan={plan} onClose={() => setEditingId(null)} />
                  </li>
                ) : (
                  <PlanRow
                    key={plan.id}
                    plan={plan}
                    api={api}
                    onEdit={() => {
                      setAdding(false);
                      setEditingId(plan.id);
                    }}
                    onOpenDay={onOpenDay}
                  />
                ),
              )}
            </ul>
          )}
        </GlassCard>

        <GlassCard className="p-4 sm:p-5">
          <SectionTitle
            as="h3"
            eyebrow="Planejado × real"
            title="Lazer que já"
            accent="rolou"
            description="O que saiu de verdade da conta em lazer neste mês."
            action={
              <button
                type="button"
                className={cn(btnSecondarySm, "min-h-10")}
                onClick={() => onNavigate("statement")}
              >
                <Receipt className="size-3.5" aria-hidden="true" /> Extrato
              </button>
            }
          />

          <div className="mt-4 space-y-3">
            <CompareRow
              label="Planejado"
              value={leisure.planned}
              max={Math.max(leisure.planned, leisure.spent, leisure.budget)}
              tone="accent"
            />
            <CompareRow
              label="Real"
              value={leisure.spent}
              max={Math.max(leisure.planned, leisure.spent, leisure.budget)}
              tone={leisure.budget > 0 && leisure.spent > leisure.budget ? "bad" : "ok"}
            />
          </div>

          <div className="mt-5">
            <TxGroup
              title={`${SPEND_GROUPS.leisure.emoji} ${SPEND_GROUPS.leisure.label}`}
              total={leisure.spent}
              transactions={leisureTx}
              onOpenDay={onOpenDay}
              emptyText={
                api.hasBankConnection
                  ? "Nenhum gasto de lazer apareceu neste mês ainda."
                  : "Ainda não tem lançamento de lazer neste mês. Quando o banco estiver conectado (ou você lançar na mão), eles aparecem aqui."
              }
            />
          </div>

          <div className="mt-4 border-t border-[var(--sc-grid)] pt-4">
            <TxGroup
              title={`${SPEND_GROUPS.eating_out.emoji} ${SPEND_GROUPS.eating_out.label}`}
              hint="não entra no teto de lazer"
              total={eatingTotal}
              transactions={eatingTx}
              onOpenDay={onOpenDay}
              collapsible
              emptyText="Nada de restaurante ou bar neste mês."
            />
          </div>
        </GlassCard>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Teto do mês (gauge + edição)
// ---------------------------------------------------------------------------
function BudgetCard({
  summary,
  api,
  month,
  monthName,
}: Pick<SectionProps, "summary" | "api" | "month"> & { monthName: string }) {
  const { budget, spent, remaining, planned, pct } = summary.leisure;
  const [editing, setEditing] = useState(false);
  const hasBudget = budget > 0;
  const over = hasBudget && spent > budget;
  const hasOverride = api.input.months.some((m) => m.month.slice(0, 7) === month && m.leisure_budget != null);

  return (
    <GlassCard tone="tint" glow={over ? "bad" : undefined} className="p-4 sm:p-5">
      <SectionTitle
        eyebrow={monthLabel(month)}
        title="Lazer do"
        accent="mês"
        action={
          !editing ? (
            <button type="button" className={cn(btnSecondarySm, "min-h-10")} onClick={() => setEditing(true)}>
              <Pencil className="size-3.5" aria-hidden="true" /> {hasBudget ? "Teto" : "Definir teto"}
            </button>
          ) : undefined
        }
      />

      {editing && (
        <BudgetEditor
          api={api}
          month={month}
          monthName={monthName}
          budget={budget}
          hasOverride={hasOverride}
          onClose={() => setEditing(false)}
        />
      )}

      <div className="mt-5 flex flex-col items-center gap-5 min-[420px]:flex-row lg:flex-col xl:flex-row">
        <RingGauge
          value={hasBudget ? spent : 0}
          max={hasBudget ? budget : 1}
          size={168}
          ariaLabel={
            hasBudget
              ? `Lazer: ${formatBRL(spent)} gastos de ${formatBRL(budget)}`
              : `Lazer: ${formatBRL(spent)} gastos, sem teto definido`
          }
          className="shrink-0"
        >
          <div className="px-3 text-center">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              {!hasBudget ? "gasto" : over ? "passou" : "sobra"}
            </p>
            <NeonNumber
              value={hasBudget ? Math.abs(remaining) : spent}
              decimals={0}
              className={cn("sc-num text-2xl font-semibold", over && "text-[var(--sc-bad)]")}
              glow={!over}
            />
            {hasBudget && (
              <p className="sc-num text-[11px] text-muted-foreground">{Math.round(pct * 100)}% usado</p>
            )}
          </div>
        </RingGauge>

        <dl className="grid w-full min-w-0 grid-cols-2 gap-2">
          <Figure label="Teto" value={hasBudget ? formatBRL(budget) : "sem teto"} sub={hasOverride ? `só ${monthName}` : hasBudget ? "padrão" : undefined} />
          <Figure
            label="Planejado"
            value={formatBRL(planned)}
            tone={hasBudget && planned > budget ? "warn" : undefined}
          />
          <Figure label="Já gasto" value={formatBRL(spent)} tone={over ? "bad" : undefined} />
          <Figure
            label={over ? "Estourou" : "Sobra"}
            value={hasBudget ? formatBRL(Math.abs(remaining)) : "—"}
            tone={!hasBudget ? undefined : over ? "bad" : "ok"}
          />
        </dl>
      </div>

      {!hasBudget && !editing && (
        <p className="mt-4 text-xs text-muted-foreground text-pretty">
          Define quanto você quer gastar com lazer no mês pra ver quanto ainda sobra.
        </p>
      )}
    </GlassCard>
  );
}

function Figure({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "ok" | "warn" | "bad";
}) {
  return (
    <div className="sc-glass-lite min-w-0 rounded-2xl px-3 py-2.5">
      <dt className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "sc-num mt-0.5 truncate text-[15px] font-semibold",
          tone === "ok" && "text-[var(--sc-ok)]",
          tone === "warn" && "text-[var(--sc-warn)]",
          tone === "bad" && "text-[var(--sc-bad)]",
        )}
      >
        {value}
      </dd>
      {sub && <dd className="truncate text-[11px] text-muted-foreground">{sub}</dd>}
    </div>
  );
}

function BudgetEditor({
  api,
  month,
  monthName,
  budget,
  hasOverride,
  onClose,
}: {
  api: SpendControlApi;
  month: string;
  monthName: string;
  budget: number;
  hasOverride: boolean;
  onClose: () => void;
}) {
  const inputId = useId();
  const [value, setValue] = useState(() => moneyToInput(budget));
  const [busy, setBusy] = useState<"month" | "default" | "reset" | null>(null);

  async function run(kind: "month" | "default" | "reset") {
    const amount = parseMoney(value);
    if (kind !== "reset" && (amount == null || amount < 0)) {
      toast.error("Coloca um valor válido pro teto, tipo 400.");
      return;
    }
    setBusy(kind);
    try {
      if (kind === "month") {
        await api.upsertMonth(month, { leisure_budget: amount });
        toast.success(`Teto de ${monthName}: ${formatBRL(amount ?? 0)}`);
      } else if (kind === "default") {
        await api.updateSettings({ leisure_monthly_budget: amount ?? 0 });
        // um teto próprio do mês esconderia o novo padrão
        if (hasOverride) await api.upsertMonth(month, { leisure_budget: null });
        toast.success(`Teto padrão de lazer: ${formatBRL(amount ?? 0)} por mês`);
      } else {
        await api.upsertMonth(month, { leisure_budget: null });
        toast.success(`${monthName} voltou pro teto padrão`);
      }
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      className="sc-glass-lite mt-4 rounded-2xl p-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void run("month");
      }}
    >
      <label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
        Quanto dá pra gastar com lazer?
      </label>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="text-sm text-muted-foreground" aria-hidden="true">
          R$
        </span>
        <Input
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="sc-num h-11 flex-1 text-base"
          autoFocus
        />
        <button
          type="button"
          onClick={onClose}
          aria-label="Cancelar"
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted/50 hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={busy !== null} className={cn(btnPrimarySm, "min-h-10")}>
          {busy === "month" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
          Só em {monthName}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          className={cn(btnSecondarySm, "min-h-10")}
          onClick={() => void run("default")}
        >
          {busy === "default" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
          Todo mês
        </button>
        {hasOverride && (
          <button
            type="button"
            disabled={busy !== null}
            className={cn(btnSecondarySm, "min-h-10")}
            onClick={() => void run("reset")}
          >
            {busy === "reset" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
            Voltar pro padrão
          </button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Barra empilhada: feito / a fazer / livre
// ---------------------------------------------------------------------------
function PlannedBar({
  budget,
  planned,
  done,
  spent,
}: {
  budget: number;
  planned: number;
  done: number;
  spent: number;
}) {
  const pending = Math.max(planned - done, 0);
  const free = Math.max(budget - planned, 0);
  const scale = Math.max(budget, planned);
  const overBy = budget > 0 ? Math.max(planned - budget, 0) : 0;
  const warn = overBy > 0;
  const w = (n: number) => `${scale > 0 ? (n / scale) * 100 : 0}%`;
  const budgetMark = warn ? (budget / scale) * 100 : null;
  const spentMark = scale > 0 && spent > 0 ? Math.min(spent / scale, 1) * 100 : null;

  return (
    <GlassCard glow={warn ? "warn" : undefined} className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Planejado × teto</p>
          <p className="sc-num mt-1 text-lg font-semibold">
            {formatBRL(planned)}
            {budget > 0 && <span className="text-sm font-normal text-muted-foreground"> de {formatBRL(budget)}</span>}
          </p>
        </div>
        {warn ? (
          <StatusPill tone="warn">passou do teto</StatusPill>
        ) : budget > 0 && planned > 0 ? (
          <StatusPill tone="ok">cabe no teto</StatusPill>
        ) : null}
      </div>

      <div
        role="img"
        aria-label={`Planos feitos ${formatBRL(done)}, a fazer ${formatBRL(pending)}, livre ${formatBRL(free)}`}
        className="relative mt-4"
      >
        <div className="flex h-4 w-full overflow-hidden rounded-full bg-[var(--sc-track)] shadow-[inset_0_1px_2px_oklch(0_0_0/0.14)]">
          <span
            className="h-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
            style={{
              width: w(done),
              background: "linear-gradient(to right, var(--sc-neon), var(--sc-neon-2))",
              boxShadow: "inset 0 1px 0 oklch(1 0 0 / 0.35), 0 0 14px var(--sc-neon-glow)",
            }}
          />
          <span
            className="h-full transition-[width] duration-700 ease-out motion-reduce:transition-none"
            style={{
              width: w(pending),
              background: warn
                ? "repeating-linear-gradient(135deg, color-mix(in oklab, var(--sc-warn) 55%, transparent) 0 6px, color-mix(in oklab, var(--sc-warn) 28%, transparent) 6px 12px)"
                : "repeating-linear-gradient(135deg, color-mix(in oklab, var(--sc-neon) 48%, transparent) 0 6px, color-mix(in oklab, var(--sc-neon) 22%, transparent) 6px 12px)",
            }}
          />
        </div>
        {budgetMark != null && (
          <span
            aria-hidden="true"
            className="absolute -top-1 -bottom-1 w-0.5 rounded bg-foreground/70"
            style={{ left: `${budgetMark}%` }}
          />
        )}
        {spentMark != null && (
          <span
            aria-hidden="true"
            className="absolute -bottom-2 size-0 -translate-x-1/2 border-x-4 border-b-[6px] border-x-transparent border-b-[var(--sc-ok)]"
            style={{ left: `${spentMark}%` }}
          />
        )}
      </div>

      <ul className="mt-4 grid grid-cols-3 gap-2 text-xs">
        <Legend
          swatch={<span className="size-2.5 rounded-full" style={{ background: "var(--sc-neon)" }} />}
          label="Feito"
          value={formatBRL(done)}
        />
        <Legend
          swatch={
            <span
              className="size-2.5 rounded-full"
              style={{ background: `color-mix(in oklab, var(${warn ? "--sc-warn" : "--sc-neon"}) 40%, transparent)` }}
            />
          }
          label="A fazer"
          value={formatBRL(pending)}
        />
        <Legend
          swatch={<span className="size-2.5 rounded-full bg-[var(--sc-track)] ring-1 ring-[var(--sc-grid)]" />}
          label="Livre"
          value={budget > 0 ? formatBRL(free) : "—"}
        />
      </ul>

      {spentMark != null && (
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span
            aria-hidden="true"
            className="size-0 border-x-4 border-b-[6px] border-x-transparent border-b-[var(--sc-ok)]"
          />
          gasto real até agora: <span className="sc-num font-medium text-foreground">{formatBRL(spent)}</span>
        </p>
      )}

      {warn && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-[color-mix(in_oklab,var(--sc-warn)_12%,transparent)] px-3 py-2 text-xs text-[var(--sc-warn)]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-pretty">
            Seus planos passam <strong className="sc-num">{formatBRL(overBy)}</strong> do teto. Corta algum rolê ou
            aumenta o teto do mês.
          </span>
        </p>
      )}
      {budget <= 0 && planned > 0 && (
        <p className="mt-3 text-xs text-muted-foreground text-pretty">
          Sem teto definido, não dá pra saber se os planos cabem. Define o teto ali em cima.
        </p>
      )}
    </GlassCard>
  );
}

function Legend({ swatch, label, value }: { swatch: ReactNode; label: string; value: string }) {
  return (
    <li className="min-w-0">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        <span aria-hidden="true" className="flex shrink-0">
          {swatch}
        </span>
        {label}
      </span>
      <span className="sc-num mt-0.5 block truncate font-semibold">{value}</span>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Plano: linha + formulário
// ---------------------------------------------------------------------------
function PlanRow({
  plan,
  api,
  onEdit,
  onOpenDay,
}: {
  plan: LeisurePlan;
  api: SpendControlApi;
  onEdit: () => void;
  onOpenDay: (date: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await api.updateLeisurePlan(plan.id, { done: !plan.done });
      toast.success(plan.done ? `"${plan.name}" voltou pra lista` : `"${plan.name}" feito! 🎉`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api.deleteLeisurePlan(plan.id);
      toast.success(`"${plan.name}" saiu dos planos`);
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
      setConfirming(false);
    }
  }

  const iconBtn =
    "flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground disabled:opacity-50";

  return (
    <li className={cn("sc-glass-lite flex items-center gap-1 rounded-2xl py-1.5 pr-1 pl-1.5", busy && "opacity-70")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={plan.done}
        aria-label={plan.done ? `Desmarcar ${plan.name}` : `Marcar ${plan.name} como feito`}
        disabled={busy}
        onClick={() => void toggle()}
        className="flex size-10 shrink-0 items-center justify-center rounded-full"
      >
        <span
          className={cn(
            "flex size-6 items-center justify-center rounded-full border-2 transition-colors motion-reduce:transition-none",
            plan.done
              ? "border-transparent bg-[var(--sc-neon)] text-primary-foreground shadow-[0_0_12px_var(--sc-neon-glow)]"
              : "border-muted-foreground/40",
          )}
        >
          {plan.done && <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />}
        </span>
      </button>

      <span aria-hidden="true" className={cn("shrink-0 text-xl", plan.done && "opacity-60")}>
        {plan.emoji || "🎉"}
      </span>

      <div className="min-w-0 flex-1 pl-1.5">
        <p className={cn("truncate text-sm font-medium", plan.done && "text-muted-foreground line-through")}>
          {plan.name}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className={cn("sc-num font-semibold", !plan.done && "text-[var(--sc-neon-ink)]")}>
            {formatBRL(plan.amount)}
          </span>
          {plan.planned_date && (
            <button
              type="button"
              onClick={() => plan.planned_date && onOpenDay(plan.planned_date)}
              className="inline-flex min-h-6 items-center gap-1 underline-offset-2 hover:text-foreground hover:underline"
              aria-label={`Abrir o dia ${shortDay(plan.planned_date)}`}
            >
              <CalendarDays className="size-3" aria-hidden="true" />
              {shortDay(plan.planned_date)}
            </button>
          )}
        </p>
      </div>

      {confirming ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void remove()}
            className="inline-flex min-h-10 shrink-0 items-center rounded-full bg-[color-mix(in_oklab,var(--sc-bad)_16%,transparent)] px-3 text-xs font-semibold text-[var(--sc-bad)]"
          >
            Apagar
          </button>
          <button type="button" className={iconBtn} aria-label="Cancelar" onClick={() => setConfirming(false)}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </>
      ) : (
        <>
          <button type="button" className={iconBtn} disabled={busy} aria-label={`Editar ${plan.name}`} onClick={onEdit}>
            <Pencil className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={iconBtn}
            disabled={busy}
            aria-label={`Apagar ${plan.name}`}
            onClick={() => setConfirming(true)}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </>
      )}
    </li>
  );
}

function PlanForm({
  api,
  month,
  plan,
  onClose,
}: {
  api: SpendControlApi;
  month: string;
  plan?: LeisurePlan;
  onClose: () => void;
}) {
  const uid = useId();
  const [name, setName] = useState(plan?.name ?? "");
  const [emoji, setEmoji] = useState<string>(plan?.emoji ?? DEFAULT_EMOJI);
  const [amount, setAmount] = useState(() => (plan ? moneyToInput(plan.amount) : ""));
  const [date, setDate] = useState(plan?.planned_date?.slice(0, 10) ?? "");
  const [saving, setSaving] = useState(false);
  const bounds = monthBounds(month);
  const emojiOptions = plan?.emoji && !EMOJIS.some((e) => e === plan.emoji) ? [plan.emoji, ...EMOJIS] : EMOJIS;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const cleanName = name.trim();
    const value = parseMoney(amount);
    if (!cleanName) {
      toast.error("Dá um nome pro rolê.");
      return;
    }
    if (value == null || value <= 0) {
      toast.error("Coloca quanto você pretende gastar.");
      return;
    }
    setSaving(true);
    try {
      if (plan) {
        await api.updateLeisurePlan(plan.id, {
          name: cleanName,
          emoji,
          amount: value,
          planned_date: date || null,
        });
        toast.success("Plano atualizado");
      } else {
        await api.addLeisurePlan({
          month: `${month}-01`,
          name: cleanName,
          emoji,
          amount: value,
          planned_date: date || null,
        });
        toast.success(`${emoji} ${cleanName} entrou nos planos`);
      }
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="sc-glass-lite space-y-3 rounded-2xl p-3">
      <div role="radiogroup" aria-label="Emoji do plano" className="flex flex-wrap gap-1">
        {emojiOptions.map((e) => (
          <button
            key={e}
            type="button"
            role="radio"
            aria-checked={emoji === e}
            aria-label={e}
            onClick={() => setEmoji(e)}
            className={cn(
              "flex size-10 items-center justify-center rounded-full text-xl transition-colors motion-reduce:transition-none",
              emoji === e
                ? "bg-[var(--sc-neon-soft)] ring-2 ring-[var(--sc-neon)] shadow-[0_0_12px_var(--sc-neon-glow)]"
                : "hover:bg-muted/50",
            )}
          >
            <span aria-hidden="true">{e}</span>
          </button>
        ))}
      </div>

      <div>
        <label htmlFor={`${uid}-name`} className="text-xs font-medium text-muted-foreground">
          O que vai rolar?
        </label>
        <Input
          id={`${uid}-name`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Cinema, barzinho, show…"
          maxLength={80}
          autoComplete="off"
          autoFocus
          className="mt-1 h-11"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0">
          <label htmlFor={`${uid}-amount`} className="text-xs font-medium text-muted-foreground">
            Quanto (R$)
          </label>
          <Input
            id={`${uid}-amount`}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0,00"
            autoComplete="off"
            className="sc-num mt-1 h-11"
          />
        </div>
        <div className="min-w-0">
          <label htmlFor={`${uid}-date`} className="text-xs font-medium text-muted-foreground">
            Dia (opcional)
          </label>
          <Input
            id={`${uid}-date`}
            type="date"
            value={date}
            min={bounds.min || undefined}
            max={bounds.max || undefined}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 h-11 px-2"
          />
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className={cn(btnSecondarySm, "min-h-10")} onClick={onClose} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className={cn(btnPrimarySm, "min-h-10")} disabled={saving}>
          {saving ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Check className="size-3.5" aria-hidden="true" />
          )}
          {plan ? "Salvar" : "Adicionar"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Real: comparação + lançamentos
// ---------------------------------------------------------------------------
function CompareRow({
  label,
  value,
  max,
  tone,
}: {
  label: string;
  value: number;
  max: number;
  tone: "accent" | "ok" | "bad";
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="sc-num font-semibold">{formatBRL(value)}</span>
      </div>
      <ProgressBar
        value={value}
        max={max > 0 ? max : 1}
        tone={tone}
        overTone={null}
        label={label}
        valueText={formatBRL(value)}
      />
    </div>
  );
}

function TxGroup({
  title,
  hint,
  total,
  transactions,
  onOpenDay,
  emptyText,
  collapsible = false,
}: {
  title: string;
  hint?: string;
  total: number;
  transactions: SpendTx[];
  onOpenDay: (date: string) => void;
  emptyText: string;
  collapsible?: boolean;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(!collapsible);
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? transactions : transactions.slice(0, TX_PREVIEW);
  const count = transactions.length;

  const heading = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-semibold">{title}</span>
        <span className="block text-[11px] text-muted-foreground">
          {count === 0 ? "nenhum lançamento" : count === 1 ? "1 lançamento" : `${count} lançamentos`}
          {hint ? ` · ${hint}` : ""}
        </span>
      </span>
      <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(total)}</span>
    </>
  );

  return (
    <div>
      {collapsible ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="flex min-h-11 w-full items-center gap-2 rounded-xl"
        >
          {heading}
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      ) : (
        <div className="flex items-center gap-2">{heading}</div>
      )}

      {open && (
        <div id={panelId} className="mt-2">
          {count === 0 ? (
            <p className="rounded-xl bg-[var(--sc-track)] px-3 py-3 text-xs text-muted-foreground text-pretty">
              {emptyText}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {visible.map((tx) => (
                <li key={tx.id}>
                  <button
                    type="button"
                    onClick={() => onOpenDay(tx.date)}
                    className="sc-glass-lite flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-muted/40"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{tx.label}</span>
                      <span className="block text-[11px] text-muted-foreground">
                        {shortDay(tx.date)}
                        {tx.relationship ? " · relacionamento" : ""}
                      </span>
                    </span>
                    <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(tx.amount)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {count > TX_PREVIEW && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className={cn(btnSecondarySm, "mt-2 min-h-10 w-full")}
            >
              {showAll ? "Mostrar menos" : `Ver todos (${count})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
