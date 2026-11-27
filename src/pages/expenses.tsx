import { useMemo, useState } from "react";
import {
  Plus,
  TrendingUp,
  TrendingDown,
  Wallet,
  Trash2,
  ArrowUpRight,
  ArrowDownRight,
  Receipt,
  Search,
  Landmark,
  CreditCard,
  EyeOff,
  Clock,
  X,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { format, startOfMonth, endOfMonth, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { useTransactions } from "@/hooks/use-finance";
import { useOpenFinance } from "@/hooks/use-open-finance";
import { PageHero } from "@/components/page-hero";
import { EmptyState } from "@/components/empty-state";
import { BankConnections } from "@/components/finance/bank-connections";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { btnPrimary, btnPrimarySm, btnSecondary, chip, chipActive, chipIdle } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORIES, type BankAccount, type Transaction } from "@/types";

// Palette derivada do primary coral + complementares
const PIE_COLORS = [
  "oklch(0.78 0.155 22)",  // coral (primary)
  "oklch(0.68 0.22 340)",  // rosa
  "oklch(0.55 0.22 300)",  // ameixa
  "oklch(0.72 0.14 60)",   // amarelo quente
  "oklch(0.68 0.15 200)",  // azul suave
  "oklch(0.70 0.17 140)",  // verde
  "oklch(0.65 0.18 20)",   // vermelho-tijolo
  "oklch(0.60 0.16 280)",  // roxo
  "oklch(0.70 0.10 30)",   // areia
];

const PAGE_SIZE = 60;

type SourceFilter = "all" | "manual" | string; // string = bank_account_id

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value);
}

const normalize = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function ExpensesPage() {
  const {
    transactions,
    loading,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    refetch: refetchTransactions,
  } = useTransactions();
  const {
    connections,
    accounts,
    accountsById,
    syncing,
    syncAll,
    setAccountHidden,
    refetch: refetchBanks,
  } = useOpenFinance();

  const [txDialogOpen, setTxDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(() => format(new Date(), "yyyy-MM"));
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);

  const [txAmount, setTxAmount] = useState("");
  const [txCategory, setTxCategory] = useState("");
  const [txDescription, setTxDescription] = useState("");
  const [txDate, setTxDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [txType, setTxType] = useState<"income" | "expense">("expense");

  const hiddenAccounts = useMemo(
    () => new Set(accounts.filter((a) => a.hidden).map((a) => a.id)),
    [accounts]
  );

  /** Conta nos totais? (não ignorada e conta não escondida) */
  const counts = (t: Transaction) =>
    !t.ignored && !(t.bank_account_id && hiddenAccounts.has(t.bank_account_id));

  const monthTransactions = useMemo(() => {
    const [year, month] = selectedMonth.split("-").map(Number);
    if (!year || !month) return [];
    const start = startOfMonth(new Date(year, month - 1));
    const end = endOfMonth(start);
    return transactions.filter((t) => {
      const d = parseISO(t.date);
      if (d < start || d > end) return false;
      if (sourceFilter === "manual") return (t.source ?? "manual") === "manual";
      if (sourceFilter !== "all") return t.bank_account_id === sourceFilter;
      return true;
    });
  }, [transactions, selectedMonth, sourceFilter]);

  const summary = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const t of monthTransactions) {
      if (!counts(t)) continue;
      if (t.type === "income") income += Number(t.amount);
      else expense += Number(t.amount);
    }
    return { income, expense, balance: income - expense };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthTransactions, hiddenAccounts]);

  const pieData = useMemo(() => {
    const byCategory = new Map<string, number>();
    monthTransactions
      .filter((t) => t.type === "expense" && counts(t))
      .forEach((t) => {
        const current = byCategory.get(t.category) ?? 0;
        byCategory.set(t.category, current + Number(t.amount));
      });
    return Array.from(byCategory.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthTransactions, hiddenAccounts]);

  const listed = useMemo(() => {
    const q = normalize(query.trim());
    return monthTransactions.filter((t) => {
      if (categoryFilter && t.category !== categoryFilter) return false;
      if (!q) return true;
      return normalize(`${t.description} ${t.merchant ?? ""} ${t.category}`).includes(q);
    });
  }, [monthTransactions, categoryFilter, query]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    months.add(format(new Date(), "yyyy-MM"));
    transactions.forEach((t) => months.add(t.date.slice(0, 7)));
    return Array.from(months).sort().reverse();
  }, [transactions]);

  const visibleAccounts = useMemo(
    () =>
      accounts.filter((a) =>
        transactions.some((t) => t.bank_account_id === a.id)
      ),
    [accounts, transactions]
  );
  const hasManual = useMemo(
    () => transactions.some((t) => (t.source ?? "manual") === "manual"),
    [transactions]
  );

  const resetPaging = () => setVisible(PAGE_SIZE);

  const handleAdd = async () => {
    const amount = parseFloat(txAmount);
    if (!amount || !txCategory || !txDate) return;
    try {
      await addTransaction({
        amount,
        category: txCategory,
        description: txDescription,
        date: txDate,
        type: txType,
      });
      setTxDialogOpen(false);
      setTxAmount("");
      setTxCategory("");
      setTxDescription("");
      setTxType("expense");
      toast.success("Lançamento adicionado");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro");
    }
  };

  const refreshAll = async () => {
    await Promise.all([refetchTransactions(), refetchBanks()]);
  };

  return (
    <>
      <PageHero
        eyebrow="Fluxo financeiro"
        title={
          <>
            Despesas <span className="font-serif italic text-primary">a dois</span>
          </>
        }
        subtitle="Receitas, despesas e saldo do mês — com o banco e o cartão conectados."
        ambient="teal"
        secondaryAction={
          <Select
            value={selectedMonth}
            onValueChange={(v) => {
              setSelectedMonth(v);
              resetPaging();
            }}
          >
            <SelectTrigger className="h-9 w-[140px] rounded-full border-border bg-card/60 text-xs font-medium backdrop-blur-sm sm:w-[160px] sm:text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {availableMonths.map((m) => (
                <SelectItem key={m} value={m}>
                  {format(parseISO(`${m}-01`), "MMMM yyyy", { locale: ptBR })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
        action={
          <button onClick={() => setTxDialogOpen(true)} className={btnPrimarySm}>
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Lançamento</span>
          </button>
        }
      />

      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-3">
        <SummaryCard
          tone="emerald"
          icon={<ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.5} />}
          label="Receitas"
          value={summary.income}
          valueClassName="text-emerald-500"
        />
        <SummaryCard
          tone="rose"
          icon={<ArrowDownRight className="h-3.5 w-3.5" strokeWidth={2.5} />}
          label="Despesas"
          value={summary.expense}
          valueClassName="text-rose-500"
        />
        <SummaryCard
          tone="primary"
          icon={<Wallet className="h-3.5 w-3.5" strokeWidth={2.25} />}
          label="Saldo"
          value={summary.balance}
          valueClassName={summary.balance >= 0 ? "text-emerald-500" : "text-rose-500"}
        />
      </div>

      {/* Open Finance */}
      <BankConnections
        connections={connections}
        accounts={accounts}
        syncing={syncing}
        onSyncAll={syncAll}
        onChanged={refreshAll}
        onToggleHidden={setAccountHidden}
      />

      {/* Pie */}
      {pieData.length > 0 && (
        <div className="mt-6 rounded-2xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Gastos por categoria
            </p>
            {categoryFilter && (
              <button
                onClick={() => setCategoryFilter(null)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary"
              >
                <X className="h-3 w-3" /> limpar filtro
              </button>
            )}
          </div>
          <div className="mt-4 flex flex-col items-center gap-6 sm:flex-row">
            <div className="shrink-0">
              <ResponsiveContainer width={180} height={180}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2.5}
                    strokeWidth={0}
                    onClick={(d) => {
                      const name = (d as { name?: string }).name ?? null;
                      setCategoryFilter((cur) => (cur === name ? null : name));
                      resetPaging();
                    }}
                  >
                    {pieData.map((item, i) => (
                      <Cell
                        key={item.name}
                        fill={PIE_COLORS[i % PIE_COLORS.length]}
                        opacity={categoryFilter && categoryFilter !== item.name ? 0.3 : 1}
                        className="cursor-pointer"
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    cursor={false}
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                      fontSize: 12,
                      padding: "8px 12px",
                    }}
                    formatter={(v) => formatCurrency(Number(v))}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="w-full flex-1 space-y-1">
              {pieData.map((item, i) => {
                const pct = summary.expense > 0 ? (item.value / summary.expense) * 100 : 0;
                const active = categoryFilter === item.name;
                return (
                  <button
                    key={item.name}
                    onClick={() => {
                      setCategoryFilter(active ? null : item.name);
                      resetPaging();
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-muted/50",
                      active && "bg-muted/70",
                      categoryFilter && !active && "opacity-50"
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <div
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }}
                      />
                      <span className="truncate text-muted-foreground">{item.name}</span>
                      <span className="text-[10px] text-muted-foreground/60 tabular">
                        {pct.toFixed(0)}%
                      </span>
                    </div>
                    <span className="font-semibold tabular">
                      {formatCurrency(item.value)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      {transactions.length > 0 && (visibleAccounts.length > 0 || monthTransactions.length > 8) && (
        <div className="mt-6 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                resetPaging();
              }}
              placeholder="Buscar lançamento, loja, categoria…"
              className="rounded-full pl-9"
            />
          </div>
          {visibleAccounts.length > 0 && (
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
              <FilterChip active={sourceFilter === "all"} onClick={() => { setSourceFilter("all"); resetPaging(); }}>
                Todas
              </FilterChip>
              {hasManual && (
                <FilterChip active={sourceFilter === "manual"} onClick={() => { setSourceFilter("manual"); resetPaging(); }}>
                  Manuais
                </FilterChip>
              )}
              {visibleAccounts.map((a) => (
                <FilterChip
                  key={a.id}
                  active={sourceFilter === a.id}
                  onClick={() => { setSourceFilter(a.id); resetPaging(); }}
                >
                  {a.type === "CREDIT" ? <CreditCard className="h-3 w-3" /> : <Landmark className="h-3 w-3" />}
                  {shortAccountName(a)}
                </FilterChip>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Empty */}
      {!loading && monthTransactions.length === 0 && (
        <EmptyState
          icon={Receipt}
          title="Nenhum lançamento no mês"
          description={
            connections.length > 0
              ? "Nada importado nesse mês ainda. Sincronize ou adicione um lançamento manual."
              : "Conecte seu banco ou adicione receitas e despesas para ver o resumo e os gráficos."
          }
          tone="teal"
          action={
            <button onClick={() => setTxDialogOpen(true)} className={btnPrimary}>
              <Plus className="h-4 w-4" />
              Novo lançamento
            </button>
          }
        />
      )}

      {/* Transactions */}
      {monthTransactions.length > 0 && (
        <div className="mt-6 space-y-2">
          <div className="flex items-center justify-between px-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              Lançamentos
            </p>
            <span className="text-xs text-muted-foreground tabular">
              {listed.length}
            </span>
          </div>
          {listed.length === 0 && (
            <p className="px-1 py-6 text-center text-sm text-muted-foreground">
              Nada encontrado com esse filtro.
            </p>
          )}
          <AnimatePresence mode="popLayout" initial={false}>
            {listed.slice(0, visible).map((t) => (
              <TransactionRow
                key={t.id}
                t={t}
                account={t.bank_account_id ? accountsById.get(t.bank_account_id) : undefined}
                dimmed={!counts(t)}
                onEdit={() => setEditing(t)}
                onDelete={async () => {
                  await deleteTransaction(t.id);
                  toast.success("Removido");
                }}
              />
            ))}
          </AnimatePresence>
          {listed.length > visible && (
            <button
              onClick={() => setVisible((v) => v + PAGE_SIZE)}
              className={cn(btnSecondary, "w-full")}
            >
              Ver mais {Math.min(PAGE_SIZE, listed.length - visible)}
            </button>
          )}
        </div>
      )}

      {/* Add dialog */}
      <Dialog open={txDialogOpen} onOpenChange={setTxDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Novo lançamento</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <TypeToggle value={txType} onChange={setTxType} />
            <div className="space-y-1.5">
              <Label className="text-xs">Valor (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="0,00"
                value={txAmount}
                onChange={(e) => setTxAmount(e.target.value)}
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Categoria</Label>
              <CategorySelect value={txCategory} onChange={setTxCategory} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Descrição</Label>
              <Input
                placeholder="Ex: Supermercado"
                value={txDescription}
                onChange={(e) => setTxDescription(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Data</Label>
              <Input type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} />
            </div>
            <button
              onClick={handleAdd}
              disabled={!txAmount || !txCategory}
              className={cn(btnPrimary, "w-full")}
            >
              Adicionar
            </button>
          </div>
        </DialogContent>
      </Dialog>

      <EditTransactionDialog
        transaction={editing}
        account={editing?.bank_account_id ? accountsById.get(editing.bank_account_id) : undefined}
        onClose={() => setEditing(null)}
        onSave={async (updates) => {
          if (!editing) return;
          await updateTransaction(editing.id, updates);
          toast.success("Lançamento atualizado");
          setEditing(null);
        }}
      />
    </>
  );
}

function shortAccountName(a: BankAccount): string {
  const name = a.name.length > 22 ? `${a.name.slice(0, 20)}…` : a.name;
  return a.number_last4 ? `${name} ··${a.number_last4}` : name;
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button onClick={onClick} className={cn(chip, "shrink-0 whitespace-nowrap", active ? chipActive : chipIdle)}>
      {children}
    </button>
  );
}

function TransactionRow({
  t,
  account,
  dimmed,
  onEdit,
  onDelete,
}: {
  t: Transaction;
  account?: BankAccount;
  dimmed: boolean;
  onEdit: () => void;
  onDelete: () => Promise<void>;
}) {
  const imported = t.source === "open_finance";
  const meta = [
    t.category,
    format(parseISO(t.date), "dd MMM", { locale: ptBR }),
    t.installment && `parcela ${t.installment}`,
  ].filter(Boolean);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      className={cn(
        "flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5 transition-opacity",
        dimmed && "opacity-55"
      )}
    >
      <button
        onClick={onEdit}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
        aria-label="Editar lançamento"
      >
        <div
          className={cn(
            "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
            t.type === "income"
              ? "bg-emerald-500/10 text-emerald-500"
              : "bg-rose-500/10 text-rose-500"
          )}
        >
          {t.type === "income" ? (
            <TrendingUp className="h-4 w-4" strokeWidth={2.25} />
          ) : (
            <TrendingDown className="h-4 w-4" strokeWidth={2.25} />
          )}
          {imported && (
            <span className="absolute -bottom-1 -right-1 flex h-4.5 w-4.5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
              {account?.type === "CREDIT" ? (
                <CreditCard className="h-2.5 w-2.5" />
              ) : (
                <Landmark className="h-2.5 w-2.5" />
              )}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">
            {t.merchant || t.description || t.category}
          </p>
          <p className="truncate text-[11px] text-muted-foreground">
            {meta.join(" · ")}
            {account && <span className="text-muted-foreground/60"> · {account.name}</span>}
          </p>
          {(t.status === "pending" || t.ignored) && (
            <div className="mt-1 flex gap-1.5">
              {t.status === "pending" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  <Clock className="h-2.5 w-2.5" /> pendente
                </span>
              )}
              {t.ignored && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  <EyeOff className="h-2.5 w-2.5" /> fora dos totais
                </span>
              )}
            </div>
          )}
        </div>
        <span
          className={cn(
            "shrink-0 text-sm font-semibold tabular",
            t.type === "income" ? "text-emerald-500" : "text-rose-500",
            t.ignored && "line-through decoration-1"
          )}
        >
          {t.type === "income" ? "+" : "−"}
          {formatCurrency(Number(t.amount))}
        </span>
      </button>
      {!imported && (
        <button
          onClick={onDelete}
          aria-label="Remover"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground/50 transition-colors hover:bg-red-500/10 hover:text-red-500"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </motion.div>
  );
}

function TypeToggle({
  value,
  onChange,
}: {
  value: "income" | "expense";
  onChange: (v: "income" | "expense") => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <button
        onClick={() => onChange("expense")}
        className={cn(
          "rounded-2xl border px-3 py-3 text-sm font-semibold transition-all",
          value === "expense"
            ? "border-rose-500/40 bg-rose-500/10 text-rose-500"
            : "border-transparent bg-muted/50 text-muted-foreground hover:bg-muted"
        )}
      >
        Despesa
      </button>
      <button
        onClick={() => onChange("income")}
        className={cn(
          "rounded-2xl border px-3 py-3 text-sm font-semibold transition-all",
          value === "income"
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
            : "border-transparent bg-muted/50 text-muted-foreground hover:bg-muted"
        )}
      >
        Receita
      </button>
    </div>
  );
}

function CategorySelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const options = (EXPENSE_CATEGORIES as readonly string[]).includes(value) || !value
    ? EXPENSE_CATEGORIES
    : [value, ...EXPENSE_CATEGORIES];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger>
        <SelectValue placeholder="Selecionar" />
      </SelectTrigger>
      <SelectContent>
        {options.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EditTransactionDialog({
  transaction,
  account,
  onClose,
  onSave,
}: {
  transaction: Transaction | null;
  account?: BankAccount;
  onClose: () => void;
  onSave: (
    updates: Partial<Pick<Transaction, "category" | "description" | "ignored" | "amount" | "date" | "type">>
  ) => Promise<void>;
}) {
  return (
    <Dialog open={!!transaction} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {transaction && (
          <EditForm
            key={transaction.id}
            transaction={transaction}
            account={account}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({
  transaction: t,
  account,
  onSave,
}: {
  transaction: Transaction;
  account?: BankAccount;
  onSave: (
    updates: Partial<Pick<Transaction, "category" | "description" | "ignored" | "amount" | "date" | "type">>
  ) => Promise<void>;
}) {
  const imported = t.source === "open_finance";
  const [category, setCategory] = useState(t.category);
  const [description, setDescription] = useState(t.description);
  const [ignored, setIgnored] = useState(!!t.ignored);
  const [amount, setAmount] = useState(String(t.amount));
  const [date, setDate] = useState(t.date);
  const [type, setType] = useState<"income" | "expense">(t.type);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      if (imported) {
        await onSave({ category, ignored });
      } else {
        const value = parseFloat(amount);
        if (!value) throw new Error("Valor inválido");
        await onSave({ category, description, ignored, amount: value, date, type });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao salvar");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="truncate pr-6">{t.merchant || t.description || t.category}</DialogTitle>
        <DialogDescription>
          {imported
            ? `Importado de ${account?.name ?? "banco conectado"} · ${format(parseISO(t.date), "dd 'de' MMMM", { locale: ptBR })}`
            : "Lançamento manual"}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4 pt-1">
        {imported ? (
          <div className="rounded-xl bg-muted/40 p-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Valor</span>
              <span className={cn("font-semibold tabular", t.type === "income" ? "text-emerald-500" : "text-rose-500")}>
                {t.type === "income" ? "+" : "−"}
                {formatCurrency(Number(t.amount))}
              </span>
            </div>
            {t.installment && (
              <div className="mt-1 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Parcela</span>
                <span>{t.installment}</span>
              </div>
            )}
            {t.merchant && t.description !== t.merchant && (
              <p className="mt-2 break-words text-[11px] text-muted-foreground">{t.description}</p>
            )}
            {t.raw_category && (
              <p className="mt-1 text-[11px] text-muted-foreground/70">Banco: {t.raw_category}</p>
            )}
          </div>
        ) : (
          <>
            <TypeToggle value={type} onChange={setType} />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Valor (R$)</Label>
                <Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Data</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Descrição</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <Label className="text-xs">Categoria</Label>
          <CategorySelect value={category} onChange={setCategory} />
        </div>

        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm">
          <input
            type="checkbox"
            checked={ignored}
            onChange={(e) => setIgnored(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--primary)]"
          />
          <span>
            <span className="font-medium">Tirar dos totais</span>
            <span className="block text-xs text-muted-foreground">
              Para pagamento de fatura, transferência entre contas suas, aplicação…
            </span>
          </span>
        </label>

        {imported && (
          <p className="text-[11px] text-muted-foreground">
            Suas edições ficam salvas mesmo quando o banco sincronizar de novo.
          </p>
        )}

        <button onClick={save} disabled={busy} className={cn(btnPrimary, "w-full")}>
          {busy ? "Salvando…" : "Salvar"}
        </button>
      </div>
    </>
  );
}

function SummaryCard({
  tone,
  icon,
  label,
  value,
  valueClassName,
}: {
  tone: "emerald" | "rose" | "primary";
  icon: React.ReactNode;
  label: string;
  value: number;
  valueClassName?: string;
}) {
  const tones = {
    emerald: {
      line: "from-transparent via-emerald-500/50 to-transparent",
      iconBg: "bg-emerald-500/10 text-emerald-500",
    },
    rose: {
      line: "from-transparent via-rose-500/50 to-transparent",
      iconBg: "bg-rose-500/10 text-rose-500",
    },
    primary: {
      line: "from-transparent via-primary/60 to-transparent",
      iconBg: "bg-primary/10 text-primary",
    },
  } as const;
  const t = tones[tone];

  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div
        className={cn("pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r", t.line)}
      />
      <div className="flex items-center gap-2">
        <div className={cn("flex h-6 w-6 items-center justify-center rounded-md", t.iconBg)}>
          {icon}
        </div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </p>
      </div>
      <p
        className={cn(
          "mt-3 text-[22px] font-semibold tabular tracking-tight sm:text-[26px]",
          valueClassName
        )}
      >
        {formatCurrency(value)}
      </p>
    </div>
  );
}
