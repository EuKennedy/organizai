/**
 * Controle de Gastos — seção "Faturas de cartão".
 * Tudo que aparece aqui vem de `summary.invoices` (engine) e de `api`.
 */
import { errorMessage } from "@/lib/spend-control/input";
import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import {
  ArrowRight,
  CalendarClock,
  ChevronRight,
  CreditCard,
  Layers,
  Nfc,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { btnSecondarySm } from "@/lib/ui";
import {
  SPEND_GROUPS,
  dayOfMonth,
  formatBRL,
  formatBRLCompact,
  monthLabel,
  weekdayShort,
} from "@/lib/spend-control/engine";
import type { CardBill, CardInvoice, SectionProps, SpendTx } from "@/lib/spend-control/types";
import {
  EmptyGlass,
  GlassBadge,
  GlassCard,
  GlassSkeleton,
  NeonNumber,
  ProgressBar,
  SectionTitle,
  StatusPill,
  type StatusTone,
} from "@/components/spend-control/glass";
import { NeonBarChart } from "@/components/spend-control/charts";

// ---------------------------------------------------------------------------
// Helpers de data (strings locais yyyy-mm-dd, sem `new Date("yyyy-mm-dd")`)
// ---------------------------------------------------------------------------
const MONTH_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;

function parts(date: string): [number, number, number] | null {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  if (y === undefined || m === undefined || d === undefined) return null;
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  return [y, m, d];
}

/** Dias entre duas datas locais (b − a). null se alguma for inválida. */
function daysBetween(a: string, b: string): number | null {
  const pa = parts(a);
  const pb = parts(b);
  if (!pa || !pb) return null;
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86_400_000);
}

/** "2026-11-07" → "07 nov" (com ano se `withYear`). */
function shortDate(date: string, withYear = false): string {
  const p = parts(date);
  if (!p) return date;
  const name = MONTH_SHORT[p[1] - 1] ?? "";
  const base = `${String(p[2]).padStart(2, "0")} ${name}`;
  return withYear ? `${base} ${p[0]}` : base;
}

/** "2026-11-12" → "qui, 12" */
function weekdayAndDay(date: string): string {
  const p = parts(date);
  if (!p) return date;
  const weekday = new Date(p[0], p[1] - 1, p[2]).getDay();
  return `${weekdayShort(weekday)}, ${dayOfMonth(date)}`;
}

/** "2026-11" → "nov" */
function shortMonth(month: string): string {
  const m = Number(month.slice(5, 7));
  return MONTH_SHORT[m - 1] ?? month;
}

interface DueInfo {
  text: string;
  tone: StatusTone;
}

function dueInfo(dueDate: string | null, today: string): DueInfo | null {
  if (!dueDate) return null;
  const diff = daysBetween(today, dueDate);
  if (diff === null) return null;
  if (diff === 0) return { text: "vence hoje", tone: "bad" };
  if (diff === 1) return { text: "vence amanhã", tone: "warn" };
  if (diff > 1) return { text: `vence em ${diff} dias`, tone: diff <= 5 ? "warn" : "accent" };
  if (diff === -1) return { text: "venceu ontem", tone: "neutral" };
  return { text: `venceu há ${-diff} dias`, tone: "neutral" };
}

function parseInstallment(raw: string | null | undefined): { current: number; total: number } | null {
  if (!raw) return null;
  const match = /(\d+)\s*\/\s*(\d+)/.exec(raw);
  if (!match) return null;
  const current = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return null;
  return { current, total };
}

function usageTone(pct: number): "accent" | "warn" | "bad" {
  if (pct >= 0.85) return "bad";
  if (pct >= 0.6) return "warn";
  return "accent";
}

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function CardsSection({
  summary,
  api,
  month,
  onOpenDay,
  onNavigate,
  bankSlot,
}: SectionProps & { bankSlot?: ReactNode }) {
  const today = api.input.today;
  const invoices = summary.invoices;

  async function handleSync() {
    try {
      await api.syncBank();
      toast.success("Faturas atualizadas com o banco");
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra sincronizar agora. Tenta de novo já já."));
    }
  }

  const syncButton = api.hasBankConnection ? (
    <button
      type="button"
      onClick={handleSync}
      disabled={api.syncing}
      className={cn(btnSecondarySm, "min-h-10 disabled:opacity-60")}
    >
      <RefreshCw className={cn("size-3.5", api.syncing && "motion-safe:animate-spin")} aria-hidden="true" />
      {api.syncing ? "Sincronizando…" : "Sincronizar"}
    </button>
  ) : null;

  if (api.loading && invoices.length === 0) {
    return (
      <section className="space-y-4" aria-busy="true" aria-label="Carregando faturas">
        <GlassSkeleton className="h-36" />
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassSkeleton className="h-52" />
          <GlassSkeleton className="h-52" />
        </div>
      </section>
    );
  }

  if (invoices.length === 0) {
    return (
      <section className="space-y-4">
        {bankSlot}
        <SectionTitle eyebrow="Cartões" title="Faturas de" accent="cartão" action={syncButton} />
        <NoCards hasBankConnection={api.hasBankConnection} />
      </section>
    );
  }

  return (
    <section className="space-y-5">
      {bankSlot}
      <SectionTitle
        eyebrow="Cartões"
        title="Faturas de"
        accent="cartão"
        description={`Fatura aberta, limite e o que você passou no cartão em ${summary.label}.`}
        action={syncButton}
      />

      <TotalsCard invoices={invoices} today={today} monthExpense={summary.expense} />

      <div className="space-y-6">
        {invoices.map((invoice, index) => (
          <InvoiceBlock
            key={invoice.account.id}
            invoice={invoice}
            index={index}
            today={today}
            month={month}
            periodLabel={summary.label}
            monthExpense={summary.expense}
            onOpenDay={onOpenDay}
            onSeeStatement={() => onNavigate("statement")}
          />
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Total entre cartões
// ---------------------------------------------------------------------------
function TotalsCard({
  invoices,
  today,
  monthExpense,
}: {
  invoices: CardInvoice[];
  today: string;
  monthExpense: number;
}) {
  const totalOpen = invoices.reduce((sum, inv) => sum + inv.currentBalance, 0);
  const monthSpend = invoices.reduce((sum, inv) => sum + inv.monthSpend, 0);
  const monthCount = invoices.reduce((sum, inv) => sum + inv.monthCount, 0);

  const dueDates = invoices
    .map((inv) => inv.dueDate?.slice(0, 10))
    .filter((d): d is string => Boolean(d))
    .sort();
  const upcoming = dueDates.find((d) => d >= today) ?? null;
  const nextDue = upcoming ?? dueDates[dueDates.length - 1] ?? null;
  const nextDueInfo = dueInfo(nextDue, today);
  const nextDueCard = nextDue ? invoices.find((inv) => inv.dueDate?.slice(0, 10) === nextDue) : undefined;

  let limitTotal = 0;
  let limitUsed = 0;
  for (const inv of invoices) {
    if (inv.creditLimit !== null && inv.creditLimit > 0 && inv.usedPct !== null) {
      limitTotal += inv.creditLimit;
      limitUsed += inv.creditLimit * inv.usedPct;
    }
  }
  const limitPct = limitTotal > 0 ? limitUsed / limitTotal : null;
  const share = monthExpense > 0 ? monthSpend / monthExpense : null;

  return (
    <GlassCard tone="tint" glow="accent" className="p-4 sm:p-6">
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] md:items-center">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            {invoices.length > 1 ? `Faturas abertas · ${invoices.length} cartões` : "Fatura aberta"}
          </p>
          <NeonNumber value={totalOpen} className="sc-num mt-1 block text-4xl font-semibold tracking-tight sm:text-5xl" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {nextDue && nextDueInfo ? (
              <StatusPill tone={nextDueInfo.tone}>
                {upcoming ? "Próxima" : "Última"} · {shortDate(nextDue)} · {nextDueInfo.text}
              </StatusPill>
            ) : (
              <StatusPill tone="neutral">Sem data de vencimento informada</StatusPill>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <MiniStat
            icon={<CalendarClock className="size-3.5" aria-hidden="true" />}
            label={upcoming ? "Próximo vencimento" : "Último vencimento"}
            value={nextDue ? shortDate(nextDue) : "—"}
            sub={nextDueCard && invoices.length > 1 ? nextDueCard.account.name : nextDueInfo?.text}
          />
          <MiniStat
            icon={<ShoppingBag className="size-3.5" aria-hidden="true" />}
            label="No cartão este mês"
            value={formatBRL(monthSpend)}
            sub={
              monthCount === 0
                ? "nenhuma compra"
                : `${monthCount} ${monthCount === 1 ? "compra" : "compras"}${
                    share !== null ? ` · ${Math.round(share * 100)}% dos gastos` : ""
                  }`
            }
          />
          <div className="col-span-2 min-w-0 sm:col-span-1">
            <MiniStat
              icon={<Wallet className="size-3.5" aria-hidden="true" />}
              label="Limite usado"
              value={limitPct !== null ? `${Math.round(limitPct * 100)}%` : "—"}
              sub={
                limitPct !== null
                  ? `${formatBRLCompact(limitUsed)} de ${formatBRLCompact(limitTotal)}`
                  : "o banco não informou o limite"
              }
            />
            {limitPct !== null && (
              <ProgressBar
                className="mt-2"
                size="sm"
                value={limitUsed}
                max={limitTotal}
                tone={usageTone(limitPct)}
                label="Limite total usado nos cartões"
                valueText={`${Math.round(limitPct * 100)}% do limite usado`}
              />
            )}
          </div>
        </dl>
      </div>
    </GlassCard>
  );
}

function MiniStat({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <span className="text-[var(--sc-neon-ink)]">{icon}</span>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="sc-num mt-0.5 truncate text-lg font-semibold tracking-tight">{value}</dd>
      {sub && <p className="truncate text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bloco de um cartão
// ---------------------------------------------------------------------------
interface InvoiceBlockProps {
  invoice: CardInvoice;
  index: number;
  today: string;
  month: string;
  periodLabel: string;
  monthExpense: number;
  onOpenDay: (date: string) => void;
  onSeeStatement: () => void;
}

function InvoiceBlock({ invoice, index, today, month, periodLabel, monthExpense, onOpenDay, onSeeStatement }: InvoiceBlockProps) {
  const reduced = useReducedMotion();
  const share = monthExpense > 0 ? invoice.monthSpend / monthExpense : null;

  return (
    <motion.article
      initial={reduced ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: reduced ? 0 : Math.min(index, 4) * 0.07, ease: [0.2, 0.8, 0.2, 1] }}
      className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start"
      aria-label={`Cartão ${invoice.account.name}`}
    >
      <div className="space-y-4">
        <CardTile invoice={invoice} today={today} />

        <GlassCard className="space-y-4 p-4">
          <LimitUsage invoice={invoice} />
          <div className="flex items-end justify-between gap-3 border-t border-[var(--sc-grid)] pt-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-muted-foreground">Passou no cartão em {periodLabel}</p>
              <p className="sc-num mt-0.5 text-xl font-semibold tracking-tight">{formatBRL(invoice.monthSpend)}</p>
              <p className="text-[11px] text-muted-foreground">
                {invoice.monthCount === 0
                  ? "nenhuma compra nesse mês"
                  : `${invoice.monthCount} ${invoice.monthCount === 1 ? "compra" : "compras"}${
                      share !== null ? ` · ${Math.round(share * 100)}% dos gastos do mês` : ""
                    }`}
              </p>
            </div>
            <button type="button" onClick={onSeeStatement} className={cn(btnSecondarySm, "min-h-10 shrink-0")}>
              Extrato
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </GlassCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="xl:col-span-2">
          <BillsPanel invoice={invoice} today={today} month={month} />
        </div>
        <PurchasesPanel purchases={invoice.topPurchases} onOpenDay={onOpenDay} />
        <InstallmentsPanel installments={invoice.installments} onOpenDay={onOpenDay} />
      </div>
    </motion.article>
  );
}

// ---------------------------------------------------------------------------
// Cartão físico em vidro
// ---------------------------------------------------------------------------
function CardTile({ invoice, today }: { invoice: CardInvoice; today: string }) {
  const { account } = invoice;
  const due = dueInfo(invoice.dueDate, today);
  const last4 = account.number_last4?.trim() || null;

  return (
    <GlassCard
      tone="tint"
      className="sc-neon-ring mx-auto flex aspect-[1.586/1] w-full max-w-[380px] flex-col justify-between overflow-hidden p-4 sm:p-5"
    >
      {/* brilhos decorativos */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-20 -z-10 size-56 rounded-full opacity-70 blur-2xl"
        style={{ background: "radial-gradient(closest-side, var(--sc-neon-glow), transparent)" }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-10 -z-10 size-56 rounded-full opacity-60 blur-2xl"
        style={{
          background: "radial-gradient(closest-side, color-mix(in oklab, var(--sc-neon-2) 45%, transparent), transparent)",
        }}
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-1/2"
        style={{ background: "linear-gradient(180deg, var(--sc-sheen), transparent)", opacity: 0.35 }}
      />

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold tracking-tight">{account.name}</p>
          <p className="truncate text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
            {account.subtype ? account.subtype.replace(/_/g, " ") : "Crédito"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[var(--sc-neon-ink)]">
          <Nfc className="size-5 opacity-80" aria-hidden="true" />
          <span
            aria-hidden="true"
            className="h-7 w-9 rounded-md border border-[var(--sc-glass-border)]"
            style={{
              background:
                "linear-gradient(135deg, color-mix(in oklab, var(--sc-neon-3) 55%, transparent), color-mix(in oklab, var(--sc-neon) 30%, transparent))",
              boxShadow: "inset 0 1px 0 var(--sc-sheen)",
            }}
          />
        </div>
      </div>

      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">Fatura aberta</p>
        <NeonNumber
          value={invoice.currentBalance}
          className="sc-num block truncate text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-3xl"
        />
      </div>

      <div className="flex items-end justify-between gap-3">
        <p className="sc-num text-sm tracking-[0.18em] text-foreground/80" aria-label={last4 ? `Final ${last4}` : "Final não informado"}>
          <span aria-hidden="true">•••• </span>
          {last4 ?? <span aria-hidden="true">••••</span>}
        </p>
        <div className="min-w-0 text-right">
          {invoice.dueDate && due ? (
            <>
              <p className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                {invoice.closingDate ? `Fecha ${shortDate(invoice.closingDate)} · ` : ""}Vence {shortDate(invoice.dueDate)}
              </p>
              <p
                className={cn(
                  "text-xs font-semibold",
                  due.tone === "bad" && "text-[var(--sc-bad)]",
                  due.tone === "warn" && "text-[var(--sc-warn)]",
                  due.tone === "accent" && "text-[var(--sc-neon-ink)]",
                  due.tone === "neutral" && "text-muted-foreground",
                )}
              >
                {due.text}
              </p>
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">vencimento não informado</p>
          )}
        </div>
      </div>
    </GlassCard>
  );
}

function LimitUsage({ invoice }: { invoice: CardInvoice }) {
  const { usedPct, creditLimit, availableLimit } = invoice;

  if (usedPct === null || creditLimit === null || creditLimit <= 0) {
    return (
      <div>
        <p className="text-[11px] font-medium text-muted-foreground">Limite</p>
        <p className="mt-0.5 text-sm text-muted-foreground">O banco não informou o limite desse cartão.</p>
      </div>
    );
  }

  const tone = usageTone(usedPct);
  const pctLabel = `${Math.round(usedPct * 100)}%`;
  const available = availableLimit ?? Math.max(creditLimit - creditLimit * usedPct, 0);

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[11px] font-medium text-muted-foreground">Limite usado</p>
        <p
          className={cn(
            "sc-num text-sm font-semibold",
            tone === "bad" && "text-[var(--sc-bad)]",
            tone === "warn" && "text-[var(--sc-warn)]",
            tone === "accent" && "text-[var(--sc-neon-ink)]",
          )}
        >
          {pctLabel}
        </p>
      </div>
      <ProgressBar
        className="mt-1.5"
        value={usedPct * 100}
        max={100}
        tone={tone}
        label={`Limite usado do cartão ${invoice.account.name}`}
        valueText={`${pctLabel} do limite usado`}
      />
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-[11px] text-muted-foreground">
        <span>
          <span className="sc-num font-semibold text-foreground">{formatBRL(available)}</span> livres
        </span>
        <span className="sc-num">de {formatBRL(creditLimit)}</span>
      </div>
      {invoice.committedBalance > invoice.currentBalance + 0.01 && (
        <p className="mt-1 text-[11px] text-muted-foreground">
          <span className="sc-num font-semibold text-foreground">{formatBRL(invoice.committedBalance)}</span> comprometidos
          no limite, contando as parcelas das próximas faturas.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Faturas fechadas / histórico
// ---------------------------------------------------------------------------
function BillsPanel({ invoice, today, month }: { invoice: CardInvoice; today: string; month: string }) {
  const bills = [...invoice.bills].sort((a, b) => b.due_date.localeCompare(a.due_date));

  if (bills.length > 0) {
    const max = bills.reduce((m, b) => Math.max(m, b.total_amount), 0);
    return (
      <GlassCard className="p-4">
        <PanelHeader
          icon={<Receipt className="size-4" aria-hidden="true" />}
          title="Faturas fechadas"
          hint={`${bills.length} ${bills.length === 1 ? "fatura" : "faturas"}`}
        />
        <ul className="mt-3 space-y-2">
          {bills.map((bill) => (
            <BillRow key={bill.id} bill={bill} today={today} max={max} />
          ))}
        </ul>
      </GlassCard>
    );
  }

  const history = [...invoice.history].sort((a, b) => a.month.localeCompare(b.month)).slice(-8);

  return (
    <GlassCard className="p-4">
      <PanelHeader
        icon={<Receipt className="size-4" aria-hidden="true" />}
        title="Gasto no cartão por mês"
        hint="o banco ainda não mandou as faturas fechadas"
      />
      {history.length === 0 ? (
        <EmptyGlass
          compact
          icon={<Receipt />}
          title="Nada no histórico ainda"
          description="Assim que as compras desse cartão forem importadas, o gasto de cada mês aparece aqui."
        />
      ) : (
        <NeonBarChart
          className="mt-2"
          data={history}
          xKey="month"
          yKey="total"
          label="Gasto no cartão"
          height={170}
          activeX={history.some((h) => h.month === month) ? month : null}
          xFormatter={shortMonth}
          tooltipLabelFormatter={monthLabel}
          ariaLabel={`Gasto no cartão ${invoice.account.name} por mês`}
        />
      )}
    </GlassCard>
  );
}

function BillRow({ bill, today, max }: { bill: CardBill; today: string; max: number }) {
  const diff = daysBetween(today, bill.due_date);
  const upcoming = diff !== null && diff >= 0;
  const info = upcoming ? dueInfo(bill.due_date, today) : null;
  const width = max > 0 ? Math.max((bill.total_amount / max) * 100, 4) : 0;

  return (
    <li className="sc-glass-lite relative overflow-hidden rounded-2xl px-3 py-2.5">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 -z-10 rounded-r-2xl bg-[var(--sc-neon-soft)]"
        style={{ width: `${width}%` }}
      />
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-tight">Venc. {shortDate(bill.due_date, true)}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {bill.minimum_payment !== null && bill.minimum_payment > 0
              ? `mínimo ${formatBRL(bill.minimum_payment)}`
              : "mínimo não informado"}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <p className="sc-num text-sm font-semibold">{formatBRL(bill.total_amount)}</p>
          {info ? (
            <StatusPill tone={info.tone}>{info.text}</StatusPill>
          ) : (
            <StatusPill tone="neutral" dot={false}>
              fechada
            </StatusPill>
          )}
        </div>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Maiores compras
// ---------------------------------------------------------------------------
function PurchasesPanel({ purchases, onOpenDay }: { purchases: SpendTx[]; onOpenDay: (date: string) => void }) {
  return (
    <GlassCard className="p-4">
      <PanelHeader
        icon={<ShoppingBag className="size-4" aria-hidden="true" />}
        title="Maiores compras do mês"
        hint={purchases.length > 0 ? "toque pra ver o dia" : undefined}
      />
      {purchases.length === 0 ? (
        <EmptyGlass
          compact
          icon={<ShoppingBag />}
          title="Nenhuma compra nesse mês"
          description="Quando passar algo nesse cartão, as maiores compras aparecem aqui."
        />
      ) : (
        <ul className="mt-3 space-y-2">
          {purchases.map((tx, i) => (
            <li key={tx.id}>
              <TxRow tx={tx} rank={i + 1} onOpenDay={onOpenDay} />
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
}

function TxRow({ tx, rank, onOpenDay }: { tx: SpendTx; rank?: number; onOpenDay: (date: string) => void }) {
  const meta = SPEND_GROUPS[tx.group];
  return (
    <button
      type="button"
      onClick={() => onOpenDay(tx.date)}
      aria-label={`${tx.label}, ${formatBRL(tx.amount)}, ${weekdayAndDay(tx.date)}. Abrir o dia`}
      className={cn(
        "sc-glass-lite flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors",
        "hover:bg-[var(--sc-neon-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon)]",
        !tx.counts && "opacity-60",
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-base"
        style={{ background: `color-mix(in oklab, oklch(var(--sc-hue-l) var(--sc-hue-c) ${meta.hue}) 18%, transparent)` }}
      >
        {meta.emoji}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {rank !== undefined && <span className="sc-num mr-1 text-muted-foreground">{rank}.</span>}
          {tx.label}
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {weekdayAndDay(tx.date)} · {meta.label}
          {tx.installment ? ` · ${tx.installment}` : ""}
        </span>
      </span>
      <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(tx.amount)}</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Parcelas em aberto
// ---------------------------------------------------------------------------
function InstallmentsPanel({ installments, onOpenDay }: { installments: SpendTx[]; onOpenDay: (date: string) => void }) {
  const monthly = installments.reduce((sum, tx) => sum + (tx.counts ? tx.amount : 0), 0);

  return (
    <GlassCard className="p-4">
      <PanelHeader
        icon={<Layers className="size-4" aria-hidden="true" />}
        title="Parcelas em aberto"
        hint={installments.length > 0 ? `${formatBRL(monthly)} nesse mês` : undefined}
      />
      {installments.length === 0 ? (
        <EmptyGlass
          compact
          icon={<Layers />}
          title="Sem parcelas nesse mês"
          description="Compras parceladas no cartão aparecem aqui com a parcela da vez."
        />
      ) : (
        <ul className="mt-3 space-y-2">
          {installments.map((tx) => (
            <li key={tx.id}>
              <InstallmentRow tx={tx} onOpenDay={onOpenDay} />
            </li>
          ))}
        </ul>
      )}
    </GlassCard>
  );
}

function InstallmentRow({ tx, onOpenDay }: { tx: SpendTx; onOpenDay: (date: string) => void }) {
  const parsed = parseInstallment(tx.installment);
  const remaining = parsed ? Math.max(parsed.total - parsed.current, 0) : null;

  return (
    <button
      type="button"
      onClick={() => onOpenDay(tx.date)}
      aria-label={`${tx.label}, parcela ${tx.installment ?? ""} de ${formatBRL(tx.amount)}. Abrir o dia`}
      className={cn(
        "sc-glass-lite block min-h-12 w-full rounded-2xl px-3 py-2.5 text-left transition-colors",
        "hover:bg-[var(--sc-neon-soft)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon)]",
        !tx.counts && "opacity-60",
      )}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{tx.label}</span>
        <span className="sc-num shrink-0 text-sm font-semibold">{formatBRL(tx.amount)}</span>
      </span>
      <span className="mt-1 flex items-center justify-between gap-3">
        <GlassBadge tone="accent">
          parcela {parsed ? `${parsed.current}/${parsed.total}` : (tx.installment ?? "—")}
        </GlassBadge>
        <span className="truncate text-[11px] text-muted-foreground">
          {remaining === null
            ? weekdayAndDay(tx.date)
            : remaining === 0
              ? "última parcela"
              : `faltam ${remaining} · aprox. ${formatBRLCompact(tx.amount * remaining)}`}
        </span>
      </span>
      {parsed && (
        <span
          aria-hidden="true"
          className="mt-2 block h-1 overflow-hidden rounded-full bg-[var(--sc-track)]"
        >
          <span
            className="block h-full rounded-full bg-[var(--sc-neon)]"
            style={{
              width: `${Math.min((parsed.current / parsed.total) * 100, 100)}%`,
              boxShadow: "0 0 10px var(--sc-neon-glow)",
            }}
          />
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho de painel
// ---------------------------------------------------------------------------
function PanelHeader({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]">
          {icon}
        </span>
        <span className="truncate">{title}</span>
      </h3>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Estado vazio (nenhum cartão conectado)
// ---------------------------------------------------------------------------
function NoCards({ hasBankConnection }: { hasBankConnection: boolean }) {
  return (
    <GlassCard tone="tint" className="overflow-hidden px-5 py-9 text-center sm:py-12">
      <div aria-hidden="true" className="relative mx-auto h-36 w-56 max-w-full">
        <GlassCard className="absolute left-2 top-5 h-24 w-40 -rotate-12 rounded-2xl opacity-70" />
        <GlassCard tone="strong" className="absolute right-2 top-2 h-24 w-40 rotate-6 rounded-2xl opacity-80" />
        <GlassCard
          tone="tint"
          className="sc-neon-ring absolute left-1/2 top-8 flex h-24 w-40 -translate-x-1/2 flex-col justify-between rounded-2xl p-3 text-left"
        >
          <span className="flex items-center justify-between text-[var(--sc-neon-ink)]">
            <CreditCard className="size-5" />
            <Nfc className="size-4 opacity-70" />
          </span>
          <span className="space-y-1.5">
            <span className="block h-1.5 w-20 rounded-full bg-[var(--sc-neon)] opacity-70" />
            <span className="block h-1.5 w-12 rounded-full bg-[var(--sc-track)]" />
          </span>
        </GlassCard>
      </div>

      <p className="mt-5 text-lg font-semibold tracking-tight text-balance">
        {hasBankConnection ? "Nenhum cartão de crédito por aqui ainda" : "Suas faturas vão morar"}{" "}
        {!hasBankConnection && <em className="sc-neon-text font-serif font-normal italic">aqui</em>}
      </p>
      <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted-foreground text-pretty">
        {hasBankConnection
          ? "O banco conectado não trouxe cartão de crédito. No meu.pluggy.ai, confira se o consentimento inclui o cartão, ou conecte o banco do cartão (ex.: PicPay) no botão Banco acima."
          : "Conecte o banco acima: fatura aberta, vencimento, limite e parcelas aparecem aqui sozinhos."}
      </p>
    </GlassCard>
  );
}
