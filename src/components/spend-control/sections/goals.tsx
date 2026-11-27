/**
 * Controle de Gastos — seção "Metas": destinar o que foi guardado no mês.
 *
 * Todo número vem de `summary` / `api`. Toda mutation passa pelo `api`.
 */
import { errorMessage as errMsg, parseMoneyOrNaN as parseMoney } from "@/lib/spend-control/input";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import {
  ArrowUpRight,
  CalendarClock,
  Check,
  Loader2,
  PartyPopper,
  Pencil,
  PiggyBank,
  Plus,
  Sparkles,
  Target,
  TriangleAlert,
  Undo2,
  Wand2,
  X,
} from "lucide-react";

import { Input } from "@/components/ui/input";
import { RingGauge } from "@/components/spend-control/charts";
import {
  EmptyGlass,
  GlassBadge,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  ProgressBar,
  SectionTitle,
  StatusPill,
} from "@/components/spend-control/glass";
import { formatBRL, monthLabel } from "@/lib/spend-control/engine";
import type { SectionProps, SpendControlApi } from "@/lib/spend-control/types";
import { btnPrimary, btnSecondary } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { FinancialGoal, GoalDeposit } from "@/types";

// ---------------------------------------------------------------------------
// Helpers (não exportados)
// ---------------------------------------------------------------------------
const GOAL_EMOJIS = ["🎯", "🏠", "✈️", "💍", "🚗", "🏖️", "💻", "📱", "🎓", "🏥", "🐕", "🎮", "🎸", "🌴", "💰", "🍕"] as const;
const DEFAULT_EMOJI = "🎯";
const EPS = 0.005;

const SP_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const SP_WHEN = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const chipCls =
  "sc-glass-lite inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-full px-3.5 text-xs font-semibold text-foreground/85 transition-colors hover:text-[var(--sc-neon-ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sc-neon)] disabled:cursor-not-allowed disabled:opacity-45";
const ghostBtnCls =
  "inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sc-neon)] disabled:opacity-45";

function num(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) ? v : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toInput(n: number): string {
  return round2(Math.max(n, 0)).toFixed(2).replace(".", ",");
}

/** Dia (yyyy-mm-dd) em São Paulo de um timestamp ISO. */
function spDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : SP_DAY.format(d);
}

function spWhen(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : SP_WHEN.format(d).replace(".", "");
}

function dayNumber(date: string): number | null {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function daysUntil(today: string, target: string): number | null {
  const a = dayNumber(today);
  const b = dayNumber(target);
  return a == null || b == null ? null : b - a;
}

function remainingOf(goal: FinancialGoal): number {
  return Math.max(round2(num(goal.target_amount) - num(goal.current_amount)), 0);
}

function isComplete(goal: FinancialGoal): boolean {
  return num(goal.target_amount) > 0 && num(goal.current_amount) >= num(goal.target_amount) - EPS;
}

function priorityOf(goal: FinancialGoal): number {
  const p = Math.round(num(goal.priority));
  return p >= 1 && p <= 3 ? p : 2;
}

const PRIORITY_LABEL: Record<number, string> = { 1: "prioridade baixa", 2: "prioridade média", 3: "prioridade alta" };

interface SplitItem {
  goal: FinancialGoal;
  amount: number;
}

/**
 * Divide `available` entre as metas em aberto, proporcional a
 * prioridade × quanto falta, sem passar do que falta em cada uma.
 * Trabalha em centavos pra soma fechar exata.
 */
function buildSplit(goals: ReadonlyArray<FinancialGoal>, available: number): SplitItem[] {
  let pool = Math.round(Math.max(available, 0) * 100);
  const items = goals
    .map((goal) => ({ goal, need: Math.round(remainingOf(goal) * 100), prio: priorityOf(goal), give: 0 }))
    .filter((i) => i.need > 0);
  let active = items;
  while (pool > 0 && active.length > 0) {
    const totalWeight = active.reduce((s, i) => s + i.prio * (i.need - i.give), 0);
    if (totalWeight <= 0) break;
    const round = pool;
    let distributed = 0;
    for (const i of active) {
      const left = i.need - i.give;
      const give = Math.min(Math.floor((round * i.prio * left) / totalWeight), left);
      i.give += give;
      distributed += give;
    }
    pool -= distributed;
    active = active.filter((i) => i.give < i.need);
    if (distributed === 0) {
      // sobraram centavos do arredondamento: vão pra meta mais prioritária
      const ordered = [...active].sort((a, b) => b.prio - a.prio || b.need - a.need);
      for (const i of ordered) {
        if (pool <= 0) break;
        const give = Math.min(pool, i.need - i.give);
        i.give += give;
        pool -= give;
      }
      break;
    }
  }
  return items.filter((i) => i.give > 0).map((i) => ({ goal: i.goal, amount: i.give / 100 }));
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------
function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : 0.22, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}

interface MoneyFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  className?: string;
}

function MoneyField({ id, label, value, onChange, placeholder = "0,00", disabled, invalid, autoFocus, className }: MoneyFieldProps) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground">
        R$
      </span>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        className="sc-num h-11 pl-10 text-base"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho: guardado / destinado / disponível
// ---------------------------------------------------------------------------
function SavedHeader({ summary, api, month }: Pick<SectionProps, "summary" | "api" | "month">) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const label = monthLabel(month);
  const parsed = parseMoney(draft);
  const valid = Number.isFinite(parsed) && parsed >= 0;

  function openEditor() {
    setDraft(summary.savedIsManual ? toInput(summary.saved) : "");
    setEditing(true);
  }

  async function save(value: number | null) {
    setBusy(true);
    try {
      await api.upsertMonth(month, { saved_override: value });
      toast.success(value == null ? "Voltou pro cálculo automático." : `Guardado de ${label} ajustado pra ${formatBRL(value)}.`);
      setEditing(false);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (valid && !busy) void save(parsed);
  }

  return (
    <GlassCard tone="tint" glow={summary.availableToAllocate > EPS ? "accent" : undefined} className="p-5 sm:p-6">
      <div className="grid gap-5 sm:grid-cols-[1.2fr_1fr] sm:items-end">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[var(--sc-neon-ink)] opacity-80">
            Livre pra destinar
          </p>
          <NeonNumber
            value={summary.availableToAllocate}
            className="mt-1 block text-[clamp(2.25rem,11vw,3.5rem)] font-semibold leading-none"
          />
          <p className="mt-2 text-sm text-muted-foreground text-pretty">
            {summary.availableToAllocate > EPS ? (
              <>
                do que sobrou em <em className="font-serif italic text-foreground">{label}</em>, esperando virar meta.
              </>
            ) : summary.saved > EPS ? (
              <>Tudo que você guardou em {label} já tem destino. Boa!</>
            ) : (
              <>Ainda não sobrou nada em {label}. Se você guardou por fora, informe o valor aqui embaixo.</>
            )}
          </p>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Guardado</p>
                {summary.savedIsManual && <GlassBadge tone="warn">manual</GlassBadge>}
              </div>
              <p className="sc-num mt-1 truncate text-lg font-semibold">{formatBRL(summary.saved)}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Já destinado</p>
              <p className="sc-num mt-1 truncate text-lg font-semibold">{formatBRL(summary.allocated)}</p>
            </div>
          </div>
          <ProgressBar
            value={summary.allocated}
            max={summary.saved}
            overTone="warn"
            size="sm"
            label={`Destinado às metas em ${label}`}
            valueText={`${formatBRL(summary.allocated)} de ${formatBRL(summary.saved)}`}
          />
          {!editing && (
            <button type="button" onClick={openEditor} className={cn(ghostBtnCls, "-ml-3")}>
              <Pencil aria-hidden="true" className="size-3.5" />
              {summary.savedIsManual ? "Editar valor guardado" : "Informar quanto guardei"}
            </button>
          )}
        </div>
      </div>

      {editing && (
        <Reveal className="mt-4 border-t border-[var(--sc-glass-border)] pt-4">
          <form onSubmit={onSubmit} className="space-y-3">
            <p className="text-xs text-muted-foreground text-pretty">
              {summary.savedIsManual
                ? "Você definiu esse valor na mão. Pode ajustar ou voltar pro cálculo automático (receitas − despesas)."
                : `Hoje o cálculo é automático: receitas − despesas de ${label}. Se guardou um valor diferente, coloca aqui.`}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <MoneyField
                id="sc-goals-saved"
                label={`Quanto você guardou em ${label}`}
                value={draft}
                onChange={setDraft}
                disabled={busy}
                invalid={draft !== "" && !valid}
                autoFocus
                className="sm:flex-1"
              />
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={!valid || busy} className={cn(btnPrimary, "min-h-11 flex-1 sm:flex-none")}>
                  {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Check aria-hidden="true" className="size-4" />}
                  Salvar
                </button>
                <button type="button" disabled={busy} onClick={() => setEditing(false)} className={cn(btnSecondary, "min-h-11")}>
                  Cancelar
                </button>
              </div>
            </div>
            {summary.savedIsManual && (
              <button type="button" disabled={busy} onClick={() => void save(null)} className={cn(ghostBtnCls, "-ml-3")}>
                <Undo2 aria-hidden="true" className="size-3.5" />
                Voltar pro automático
              </button>
            )}
          </form>
        </Reveal>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Meta: card + controle "Destinar"
// ---------------------------------------------------------------------------
interface GoalCardProps {
  goal: FinancialGoal;
  depositsThisMonth: number;
  available: number;
  today: string;
  depositNote: string;
  /** yyyy-mm do mês em que o valor foi guardado */
  depositMonth: string;
  open: boolean;
  onToggle: () => void;
  api: SpendControlApi;
}

function DeadlineHint({ goal, today }: { goal: FinancialGoal; today: string }) {
  if (!goal.deadline) return null;
  const days = daysUntil(today, goal.deadline);
  if (days == null) return null;
  const remaining = remainingOf(goal);
  const done = isComplete(goal);
  let text: string;
  let tone = "text-muted-foreground";
  if (done) {
    text = "batida antes do prazo";
  } else if (days < 0) {
    text = `prazo passou há ${-days} ${-days === 1 ? "dia" : "dias"}`;
    tone = "text-[var(--sc-bad)]";
  } else if (days === 0) {
    text = "prazo é hoje";
    tone = "text-[var(--sc-warn)]";
  } else {
    const months = Math.max(days / 30, 1);
    text = `faltam ${days} ${days === 1 ? "dia" : "dias"}`;
    if (remaining > EPS) text += ` · ${formatBRL(round2(remaining / months))}/mês pra chegar lá`;
    if (days <= 30) tone = "text-[var(--sc-warn)]";
  }
  return (
    <p className={cn("mt-1 flex items-center gap-1 text-xs", tone)}>
      <CalendarClock aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0">{text}</span>
    </p>
  );
}

function GoalCard({ goal, depositsThisMonth, available, today, depositNote, depositMonth, open, onToggle, api }: GoalCardProps) {
  const reduce = useReducedMotion();
  const [draft, setDraft] = useState("");
  const [confirmOver, setConfirmOver] = useState(false);
  const [busy, setBusy] = useState(false);

  const target = num(goal.target_amount);
  const current = num(goal.current_amount);
  const remaining = remainingOf(goal);
  const done = isComplete(goal);
  const pct = target > 0 ? Math.min(current / target, 1) : 0;
  const emoji = goal.emoji || DEFAULT_EMOJI;

  const amount = parseMoney(draft);
  const valid = Number.isFinite(amount) && amount > 0;
  const overAvailable = valid && amount > available + EPS;
  const overGoal = valid && remaining > 0 && amount > remaining + EPS;
  const canSubmit = valid && !busy && (!overAvailable || confirmOver);
  const fieldId = `sc-goal-amount-${goal.id}`;

  function setAmount(value: string) {
    setDraft(value);
    setConfirmOver(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      await api.addDeposit(goal.id, amount, depositNote, depositMonth);
      const reached = !done && amount >= remaining - EPS;
      toast.success(
        reached
          ? `Meta batida! ${emoji} ${goal.name} chegou em 100%.`
          : `${formatBRL(amount)} destinados pra ${goal.name}.`,
      );
      setDraft("");
      setConfirmOver(false);
      onToggle();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  const quick: { label: string; value: number }[] = [];
  if (available > EPS) {
    quick.push({ label: "25%", value: round2(available * 0.25) }, { label: "50%", value: round2(available * 0.5) }, { label: "Tudo", value: round2(available) });
  }

  return (
    <GlassCard glow={done ? "ok" : undefined} className="p-4 sm:p-5">
      <div className="flex items-start gap-3.5">
        <motion.div
          className="shrink-0"
          animate={done && !reduce ? { scale: [1, 1.05, 1] } : { scale: 1 }}
          transition={done && !reduce ? { duration: 2.6, repeat: Infinity, ease: "easeInOut" } : { duration: 0 }}
        >
          <RingGauge
            value={current}
            max={target}
            size={72}
            strokeWidth={7}
            color={done ? "ok" : undefined}
            overColor="ok"
            ariaLabel={`${goal.name}: ${Math.round(pct * 100)}% da meta`}
          >
            <span aria-hidden="true" className="text-2xl leading-none">
              {emoji}
            </span>
          </RingGauge>
        </motion.div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 truncate text-base font-semibold tracking-tight">{goal.name}</h3>
            {done ? (
              <StatusPill tone="ok">meta batida</StatusPill>
            ) : (
              <span className="text-[11px] text-muted-foreground">{PRIORITY_LABEL[priorityOf(goal)]}</span>
            )}
          </div>
          <p className="sc-num mt-1 text-sm">
            <span className={cn("font-semibold", done ? "text-[var(--sc-ok)]" : "sc-neon-text")}>{formatBRL(current)}</span>
            <span className="text-muted-foreground"> de {formatBRL(target)}</span>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <span className="sc-num font-semibold text-foreground/80">{Math.floor(pct * 100)}%</span>
            {done ? " · concluída" : ` · faltam ${formatBRL(remaining)}`}
            {depositsThisMonth > EPS && <> · +{formatBRL(depositsThisMonth)} neste mês</>}
          </p>
          <DeadlineHint goal={goal} today={today} />
        </div>
      </div>

      {done && !open && (
        <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-[var(--sc-ok)]">
          <PartyPopper aria-hidden="true" className="size-4 shrink-0" />
          Vocês chegaram lá. Orgulho define.
        </p>
      )}

      {!open ? (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={false}
            className={cn(done ? btnSecondary : btnPrimary, "min-h-10 w-full sm:w-auto")}
          >
            <PiggyBank aria-hidden="true" className="size-4" />
            {done ? "Guardar mais" : "Destinar"}
          </button>
        </div>
      ) : (
        <Reveal className="mt-4 border-t border-[var(--sc-glass-border)] pt-4">
          <form onSubmit={submit} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-foreground/85">Quanto vai pra {goal.name}?</p>
              <p className="text-[11px] text-muted-foreground">
                livre: <span className="sc-num font-semibold text-foreground/80">{formatBRL(available)}</span>
              </p>
            </div>
            <MoneyField
              id={fieldId}
              label={`Valor pra destinar à meta ${goal.name}`}
              value={draft}
              onChange={setAmount}
              disabled={busy}
              invalid={draft !== "" && !valid}
              autoFocus
            />
            <div className="sc-scroll-x -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              {quick.map((q) => (
                <button key={q.label} type="button" disabled={busy || q.value <= 0} onClick={() => setAmount(toInput(q.value))} className={chipCls}>
                  {q.label}
                  <span className="sc-num font-normal text-muted-foreground">{formatBRL(q.value)}</span>
                </button>
              ))}
              {remaining > EPS && (
                <button type="button" disabled={busy} onClick={() => setAmount(toInput(remaining))} className={chipCls}>
                  <Target aria-hidden="true" className="size-3.5" />
                  Completar meta
                </button>
              )}
            </div>

            {overAvailable && (
              <div role="alert" className="sc-glass-lite border-[color-mix(in_oklab,var(--sc-warn)_45%,transparent)] p-3">
                <p className="flex items-start gap-2 text-xs text-pretty">
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--sc-warn)]" />
                  <span>
                    Isso passa em <strong className="sc-num">{formatBRL(round2(amount - available))}</strong> do que está livre neste mês.
                  </span>
                </p>
                <label className="mt-1 flex min-h-10 cursor-pointer items-center gap-2.5 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={confirmOver}
                    onChange={(e) => setConfirmOver(e.target.checked)}
                    disabled={busy}
                    className="size-5 shrink-0 accent-[var(--sc-warn)]"
                  />
                  Tenho esse valor guardado de outro lugar, pode destinar.
                </label>
              </div>
            )}
            {overGoal && !overAvailable && (
              <p className="text-xs text-muted-foreground">
                Passa em {formatBRL(round2(amount - remaining))} do que falta pra meta. Tudo bem, fica de folga.
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={!canSubmit} className={cn(btnPrimary, "min-h-11 flex-1")}>
                {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Check aria-hidden="true" className="size-4" />}
                {valid ? `Destinar ${formatBRL(amount)}` : "Destinar"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAmount("");
                  onToggle();
                }}
                className={cn(btnSecondary, "min-h-11")}
              >
                Cancelar
              </button>
            </div>
          </form>
        </Reveal>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Distribuir automaticamente
// ---------------------------------------------------------------------------
interface AutoSplitProps {
  goals: ReadonlyArray<FinancialGoal>;
  available: number;
  depositNote: string;
  /** yyyy-mm do mês em que o valor foi guardado */
  depositMonth: string;
  api: SpendControlApi;
}

function AutoSplit({ goals, available, depositNote, depositMonth, api }: AutoSplitProps) {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState<{ plan: SplitItem[]; done: number } | null>(null);
  const livePlan = useMemo(() => buildSplit(goals, available), [goals, available]);
  const plan = run?.plan ?? livePlan;
  const total = round2(plan.reduce((s, i) => s + i.amount, 0));
  const leftover = round2(Math.max(available - total, 0));
  const hasOpenGoals = goals.some((g) => remainingOf(g) > EPS);

  if (!hasOpenGoals) return null;

  async function apply() {
    if (run || livePlan.length === 0) return;
    const snapshot = livePlan;
    setRun({ plan: snapshot, done: 0 });
    let done = 0;
    try {
      for (const item of snapshot) {
        await api.addDeposit(item.goal.id, item.amount, depositNote, depositMonth);
        done += 1;
        setRun({ plan: snapshot, done });
      }
      const sum = round2(snapshot.reduce((s, i) => s + i.amount, 0));
      toast.success(`${formatBRL(sum)} distribuídos em ${snapshot.length} ${snapshot.length === 1 ? "meta" : "metas"}.`);
      setOpen(false);
    } catch (e) {
      const failed = snapshot[done];
      toast.error(
        `Parei em ${failed ? failed.goal.name : "uma meta"}: ${done} de ${snapshot.length} ${done === 1 ? "foi destinada" : "foram destinadas"}. ${errMsg(e)}`,
      );
    } finally {
      setRun(null);
    }
  }

  return (
    <GlassCard className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold tracking-tight">
            <Wand2 aria-hidden="true" className="size-4 shrink-0 text-[var(--sc-neon-ink)]" />
            Distribuir automaticamente
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground text-pretty">
            Divide o que está livre pela prioridade de cada meta e pelo quanto falta pra ela.
          </p>
        </div>
        {!open && (
          <button
            type="button"
            disabled={available <= EPS}
            onClick={() => setOpen(true)}
            className={cn(btnSecondary, "min-h-10 w-full disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto")}
          >
            <Sparkles aria-hidden="true" className="size-4" />
            Ver sugestão
          </button>
        )}
      </div>

      {available <= EPS && !open && (
        <p className="mt-2 text-xs text-muted-foreground">Sem valor livre neste mês pra distribuir agora.</p>
      )}

      {open && (
        <Reveal className="mt-4 border-t border-[var(--sc-glass-border)] pt-4">
          {plan.length === 0 ? (
            <p className="text-sm text-muted-foreground">Não há valor livre pra distribuir agora.</p>
          ) : (
            <>
              <ul className="space-y-2">
                {plan.map((item, index) => {
                  const state = run ? (index < run.done ? "done" : index === run.done ? "running" : "waiting") : "idle";
                  const rem = remainingOf(item.goal);
                  const completes = item.amount >= rem - EPS;
                  return (
                    <li key={item.goal.id} className="sc-glass-lite flex items-center gap-3 px-3 py-2.5">
                      <span aria-hidden="true" className="text-xl leading-none">
                        {item.goal.emoji || DEFAULT_EMOJI}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{item.goal.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {PRIORITY_LABEL[priorityOf(item.goal)]}
                          {completes ? " · completa a meta" : ` · ficam faltando ${formatBRL(round2(rem - item.amount))}`}
                        </p>
                      </div>
                      <span className="sc-num sc-neon-text shrink-0 text-sm font-semibold">{formatBRL(item.amount)}</span>
                      {state === "done" && <Check aria-label="destinado" className="size-4 shrink-0 text-[var(--sc-ok)]" />}
                      {state === "running" && <Loader2 aria-label="destinando" className="size-4 shrink-0 animate-spin text-[var(--sc-neon-ink)]" />}
                    </li>
                  );
                })}
              </ul>
              {leftover > EPS && !run && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Sobram {formatBRL(leftover)} livres: todas as metas em aberto ficam completas.
                </p>
              )}
              {run && (
                <ProgressBar
                  className="mt-3"
                  value={run.done}
                  max={run.plan.length}
                  size="sm"
                  label="Progresso da distribuição"
                  valueText={`${run.done} de ${run.plan.length} metas`}
                />
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={run != null} onClick={() => void apply()} className={cn(btnPrimary, "min-h-11 flex-1")}>
                  {run ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Check aria-hidden="true" className="size-4" />}
                  {run ? `Destinando ${run.done}/${run.plan.length}` : `Aplicar ${formatBRL(total)}`}
                </button>
                <button type="button" disabled={run != null} onClick={() => setOpen(false)} className={cn(btnSecondary, "min-h-11")}>
                  Agora não
                </button>
              </div>
            </>
          )}
        </Reveal>
      )}
    </GlassCard>
  );
}

// ---------------------------------------------------------------------------
// Depósitos do mês (com desfazer)
// ---------------------------------------------------------------------------
interface MonthDeposit {
  deposit: GoalDeposit;
  goal: FinancialGoal | undefined;
}

function DepositsTimeline({ deposits, label, api }: { deposits: ReadonlyArray<MonthDeposit>; label: string; api: SpendControlApi }) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function undo(item: MonthDeposit) {
    setBusyId(item.deposit.id);
    try {
      await api.deleteDeposit(item.deposit.id);
      toast.success(`Depósito de ${formatBRL(num(item.deposit.amount))} desfeito.`);
      setConfirmId(null);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-3">
      <SectionTitle as="h3" title="Depósitos de" accent={label} description="O que já saiu do guardado e foi pras metas neste mês." />
      {deposits.length === 0 ? (
        <GlassCard className="p-0">
          <EmptyGlass compact icon={<PiggyBank />} title="Nenhum depósito neste mês ainda" description="Quando você destinar um valor, ele aparece aqui e dá pra desfazer." />
        </GlassCard>
      ) : (
        <ul className="space-y-2">
          {deposits.map((item) => {
            const { deposit, goal } = item;
            const confirming = confirmId === deposit.id;
            const busy = busyId === deposit.id;
            return (
              <li key={deposit.id} className="sc-glass-lite px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <span aria-hidden="true" className="text-xl leading-none">
                    {goal?.emoji || DEFAULT_EMOJI}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{goal?.name ?? "Meta removida"}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {spWhen(deposit.created_at)}
                      {deposit.note ? ` · ${deposit.note}` : ""}
                    </p>
                  </div>
                  <span className="sc-num shrink-0 text-sm font-semibold text-[var(--sc-ok)]">+{formatBRL(num(deposit.amount))}</span>
                  {!confirming && (
                    <button
                      type="button"
                      disabled={busyId != null}
                      onClick={() => setConfirmId(deposit.id)}
                      aria-label={`Desfazer depósito de ${formatBRL(num(deposit.amount))} em ${goal?.name ?? "meta removida"}`}
                      className="-mr-1.5 flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--sc-neon)] disabled:opacity-45"
                    >
                      <Undo2 aria-hidden="true" className="size-4" />
                    </button>
                  )}
                </div>
                {confirming && (
                  <Reveal className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sc-glass-border)] pt-2">
                    <p className="text-xs text-muted-foreground">Desfazer? O valor volta a ficar livre.</p>
                    <div className="flex gap-1.5">
                      <button type="button" disabled={busy} onClick={() => setConfirmId(null)} className={ghostBtnCls}>
                        <X aria-hidden="true" className="size-3.5" />
                        Manter
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void undo(item)}
                        className={cn(ghostBtnCls, "text-[var(--sc-bad)] hover:text-[var(--sc-bad)]")}
                      >
                        {busy ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : <Undo2 aria-hidden="true" className="size-3.5" />}
                        Desfazer
                      </button>
                    </div>
                  </Reveal>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Criar meta
// ---------------------------------------------------------------------------
function NewGoalForm({ api, today, onDone, onCancel }: { api: SpendControlApi; today: string; onDone: () => void; onCancel?: () => void }) {
  const [name, setName] = useState("");
  const [targetDraft, setTargetDraft] = useState("");
  const [emoji, setEmoji] = useState<string>(DEFAULT_EMOJI);
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);

  const target = parseMoney(targetDraft);
  const targetValid = Number.isFinite(target) && target > 0;
  const canSubmit = name.trim().length > 0 && targetValid && !busy;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    try {
      await api.addGoal({ name: name.trim(), target_amount: target, emoji, deadline: deadline || null });
      toast.success(`Meta ${emoji} ${name.trim()} criada. Bora encher!`);
      onDone();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 text-left">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <label htmlFor="sc-new-goal-name" className="mb-1.5 block text-xs font-semibold text-foreground/85">
            Nome da meta
          </label>
          <Input
            id="sc-new-goal-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: viagem de fim de ano"
            maxLength={60}
            disabled={busy}
            className="h-11 text-base"
          />
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-xs font-semibold text-foreground/85">Quanto vocês querem juntar</p>
          <MoneyField
            id="sc-new-goal-target"
            label="Valor alvo da meta"
            value={targetDraft}
            onChange={setTargetDraft}
            disabled={busy}
            invalid={targetDraft !== "" && !targetValid}
          />
        </div>
      </div>

      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-xs font-semibold text-foreground/85">Ícone</legend>
        <div className="sc-scroll-x -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {GOAL_EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={emoji === e}
              aria-label={`Ícone ${e}`}
              disabled={busy}
              onClick={() => setEmoji(e)}
              className={cn(
                "sc-glass-lite flex size-11 shrink-0 items-center justify-center rounded-full text-xl transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sc-neon)]",
                emoji === e && "sc-neon-ring scale-105 bg-[var(--sc-neon-soft)]",
              )}
            >
              <span aria-hidden="true">{e}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="min-w-0 sm:max-w-xs">
        <label htmlFor="sc-new-goal-deadline" className="mb-1.5 block text-xs font-semibold text-foreground/85">
          Prazo <span className="font-normal text-muted-foreground">(opcional)</span>
        </label>
        <Input
          id="sc-new-goal-deadline"
          type="date"
          min={today}
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          disabled={busy}
          className="h-11 text-base"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!canSubmit} className={cn(btnPrimary, "min-h-11 flex-1 sm:flex-none")}>
          {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Plus aria-hidden="true" className="size-4" />}
          Criar meta
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} className={cn(btnSecondary, "min-h-11")}>
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function GoalsSection({ summary, api, month }: SectionProps) {
  const [openGoalId, setOpenGoalId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const today = api.input.today;
  const label = monthLabel(month);
  const depositNote = `Guardado em ${label}`;
  const available = summary.availableToAllocate;
  const viewingOtherMonth = today.slice(0, 7) !== month.slice(0, 7);

  const goals = useMemo(
    () =>
      [...api.goals].sort(
        (a, b) =>
          Number(isComplete(a)) - Number(isComplete(b)) ||
          priorityOf(b) - priorityOf(a) ||
          a.created_at.localeCompare(b.created_at),
      ),
    [api.goals],
  );

  const { monthDeposits, monthByGoal } = useMemo(() => {
    const byId = new Map(api.goals.map((g) => [g.id, g]));
    const key = month.slice(0, 7);
    const list: MonthDeposit[] = [];
    const sums: Record<string, number> = {};
    for (const [goalId, deposits] of Object.entries(api.depositsByGoal)) {
      for (const deposit of deposits) {
        if (spDay(deposit.created_at).slice(0, 7) !== key) continue;
        list.push({ deposit, goal: byId.get(goalId) });
        sums[goalId] = round2((sums[goalId] ?? 0) + num(deposit.amount));
      }
    }
    list.sort((a, b) => b.deposit.created_at.localeCompare(a.deposit.created_at));
    return { monthDeposits: list, monthByGoal: sums };
  }, [api.goals, api.depositsByGoal, month]);

  const completed = goals.filter(isComplete).length;

  if (api.loading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando metas">
        <GlassSkeleton className="h-44" />
        <GlassSkeleton className="h-28" />
        <GlassSkeleton className="h-28" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionTitle
        eyebrow="Metas"
        title="Guardado em"
        accent={label}
        description="Dê um destino pro que sobrou e veja cada meta andar."
        action={
          <Link to="/goals" className={cn(ghostBtnCls, "-mr-3")}>
            Ver todas as metas
            <ArrowUpRight aria-hidden="true" className="size-3.5" />
          </Link>
        }
      />

      <SavedHeader summary={summary} api={api} month={month} />

      {viewingOtherMonth && (
        <p className="sc-glass-lite flex items-start gap-2 px-3.5 py-3 text-xs text-muted-foreground text-pretty">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[var(--sc-warn)]" />
          <span>
            {month.slice(0, 7) < today.slice(0, 7)
              ? `Você está vendo ${label}. O que destinar agora sai do guardado de ${label}.`
              : `Você está vendo ${label}, que ainda não chegou. O que destinar agora entra na conta de ${monthLabel(today.slice(0, 7))}.`}
          </span>
        </p>
      )}

      {goals.length === 0 ? (
        <GlassCard tone="tint" className="p-5 sm:p-6">
          <EmptyGlass
            compact
            icon={<Target />}
            title="Crie a primeira meta de vocês"
            description="Uma viagem, a reserva de emergência, o apê. Dê um nome e um valor, e todo mês você destina pra cá o que conseguiu guardar."
            className="px-0 pt-2"
          />
          <NewGoalForm api={api} today={today} onDone={() => setCreating(false)} />
        </GlassCard>
      ) : (
        <>
          <AutoSplit goals={goals} available={available} depositNote={depositNote} depositMonth={month} api={api} />

          <section className="space-y-3">
            <SectionTitle
              as="h3"
              title="Suas"
              accent="metas"
              description={
                completed > 0
                  ? `${completed} de ${goals.length} ${completed === 1 ? "batida" : "batidas"}.`
                  : `${goals.length} ${goals.length === 1 ? "meta em andamento" : "metas em andamento"}.`
              }
              action={
                !creating ? (
                  <button type="button" onClick={() => setCreating(true)} className={cn(btnSecondary, "min-h-10")}>
                    <Plus aria-hidden="true" className="size-4" />
                    Nova meta
                  </button>
                ) : undefined
              }
            />

            {creating && (
              <Reveal>
                <GlassCard tone="tint" className="p-4 sm:p-5">
                  <p className="mb-3 text-sm font-semibold tracking-tight">Nova meta</p>
                  <NewGoalForm api={api} today={today} onDone={() => setCreating(false)} onCancel={() => setCreating(false)} />
                </GlassCard>
              </Reveal>
            )}

            <div className="grid gap-3 lg:grid-cols-2">
              {goals.map((goal) => (
                <GoalCard
                  key={goal.id}
                  goal={goal}
                  depositsThisMonth={monthByGoal[goal.id] ?? 0}
                  available={available}
                  today={today}
                  depositNote={depositNote}
                  depositMonth={month}
                  open={openGoalId === goal.id}
                  onToggle={() => setOpenGoalId((cur) => (cur === goal.id ? null : goal.id))}
                  api={api}
                />
              ))}
            </div>
          </section>
        </>
      )}

      <DepositsTimeline deposits={monthDeposits} label={label} api={api} />
    </div>
  );
}
