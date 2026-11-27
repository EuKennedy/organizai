import { errorMessage, parseMoneyOrNaN as parseAmount } from "@/lib/spend-control/input";
import { useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Heart,
  Landmark,
  Loader2,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  SearchX,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { EmptyGlass, GlassCard, GlassSkeleton, IconToggle, SectionTitle, StatusPill } from "@/components/spend-control/glass";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SPEND_GROUPS, dayOfMonth, formatBRL, weekdayShort } from "@/lib/spend-control/engine";
import type {
  DayStatus,
  DaySummary,
  NewManualTx,
  SectionProps,
  SpendControlApi,
  SpendGroup,
  SpendTx,
  TxPatch,
} from "@/lib/spend-control/types";
import { btnPrimary, btnPrimarySm, btnSecondary, btnSecondarySm } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORIES } from "@/types";
import type { BankAccount } from "@/types";

// ---------------------------------------------------------------------------
// Constantes e helpers (não exportados)
// ---------------------------------------------------------------------------
const PAGE_SIZE = 60;
const MANUAL_ACCOUNT = "__manual__";

type TypeFilter = "all" | "expense" | "income";
type FlagFilter = "relationship" | "silly" | "ignored" | "pending";

const TYPE_OPTIONS: ReadonlyArray<{ value: TypeFilter; label: string }> = [
  { value: "all", label: "Tudo" },
  { value: "expense", label: "Despesas" },
  { value: "income", label: "Receitas" },
];

const FLAG_OPTIONS: ReadonlyArray<{ value: FlagFilter; label: string; emoji: string }> = [
  { value: "relationship", label: "Relacionamento", emoji: "💜" },
  { value: "silly", label: "Besteiras", emoji: "🍬" },
  { value: "ignored", label: "Fora dos totais", emoji: "🚫" },
  { value: "pending", label: "Pendentes", emoji: "⏳" },
];

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  Alimentacao: "Alimentação",
  Saude: "Saúde",
  Educacao: "Educação",
  Servicos: "Serviços",
  Transferencias: "Transferências",
  Salario: "Salário",
};

const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"] as const;

const STATUS_COLOR: Readonly<Record<DayStatus, string>> = {
  future: "var(--sc-track)",
  empty: "var(--sc-track)",
  free: "var(--muted-foreground)",
  ok: "var(--sc-ok)",
  over: "var(--sc-bad)",
  justified: "var(--sc-warn)",
};

const STATUS_LABEL: Readonly<Record<DayStatus, string>> = {
  future: "dia futuro",
  empty: "sem gastos",
  free: "dia livre",
  ok: "dentro do limite",
  over: "estourou o limite, falta justificar",
  justified: "estourou, justificado",
};

function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function amountToInput(amount: number): string {
  return amount.toFixed(2).replace(".", ",");
}

function isValidDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function splitYmd(date: string): [number, number, number] {
  const [y, m, d] = date.split("-");
  return [Number(y ?? 0), Number(m ?? 0), Number(d ?? 0)];
}

function weekdayOf(date: string): number {
  const [y, m, d] = splitYmd(date);
  return new Date(y, m - 1, d).getDay();
}

function previousDay(date: string): string {
  const [y, m, d] = splitYmd(date);
  const prev = new Date(y, m - 1, d - 1);
  const mm = String(prev.getMonth() + 1).padStart(2, "0");
  const dd = String(prev.getDate()).padStart(2, "0");
  return `${prev.getFullYear()}-${mm}-${dd}`;
}

function dayTitle(date: string, today: string): string {
  if (date === today) return "Hoje";
  if (isValidDate(today) && date === previousDay(today)) return "Ontem";
  const [, m] = splitYmd(date);
  return `${dayOfMonth(date)} de ${MONTHS_SHORT[m - 1] ?? ""}`;
}

function accountLabel(account: BankAccount): string {
  return account.number_last4 ? `${account.name} ••${account.number_last4}` : account.name;
}

function isImported(tx: SpendTx): boolean {
  return tx.source === "open_finance";
}

interface Overrides {
  relationship?: boolean;
  silly?: boolean;
}

interface DayBlock {
  date: string;
  rows: SpendTx[];
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------
function FilterChip({
  active,
  onClick,
  children,
  count,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium transition-colors",
        active
          ? "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)] shadow-[inset_0_0_0_1px_var(--sc-neon-glow)]"
          : "bg-[var(--sc-track)] text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
      {count !== undefined && <span className="sc-num text-[10px] opacity-70">{count}</span>}
    </button>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex rounded-full bg-[var(--sc-track)] p-1", className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "min-h-9 flex-1 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors",
              active
                ? "bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)] shadow-[inset_0_0_0_1px_var(--sc-neon-glow)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function SwitchRow({
  checked,
  onChange,
  title,
  description,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-[var(--sc-track)] px-3.5 py-2.5 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        {description && <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>}
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full transition-colors motion-reduce:transition-none",
          checked ? "bg-[var(--sc-neon)] shadow-[0_0_12px_var(--sc-neon-glow)]" : "bg-muted-foreground/30",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
            checked && "translate-x-5",
          )}
        />
      </span>
    </button>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function CategorySelect({ id, value, onChange }: { id?: string; value: string; onChange: (value: string) => void }) {
  const known = (EXPENSE_CATEGORIES as readonly string[]).includes(value) || value === "";
  const options: readonly string[] = known ? EXPENSE_CATEGORIES : [value, ...EXPENSE_CATEGORIES];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="h-10 w-full">
        <SelectValue placeholder="Selecionar" />
      </SelectTrigger>
      <SelectContent>
        {options.map((c) => (
          <SelectItem key={c} value={c}>
            {categoryLabel(c)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TotalCell({ label, value, tone }: { label: string; value: string; tone?: "ok" | "bad" }) {
  return (
    <div className="@container min-w-0 px-1.5 py-3 text-center sm:px-4">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p
        className="sc-num mt-1 truncate text-[clamp(0.6875rem,12.5cqi,1.125rem)] font-semibold"
        style={tone ? { color: tone === "ok" ? "var(--sc-ok)" : "var(--sc-bad)" } : undefined}
      >
        {value}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Linha do extrato
// ---------------------------------------------------------------------------
function TxRow({
  tx,
  account,
  override,
  onOpen,
  onToggleRelationship,
  onToggleSilly,
}: {
  tx: SpendTx;
  account: BankAccount | undefined;
  override: Overrides | undefined;
  onOpen: (tx: SpendTx) => void;
  onToggleRelationship: (tx: SpendTx, next: boolean) => void;
  onToggleSilly: (tx: SpendTx, next: boolean) => void;
}) {
  const meta = SPEND_GROUPS[tx.group];
  const isIncome = tx.type === "income";
  const relationship = override?.relationship ?? tx.relationship === true;
  const silly = override?.silly ?? tx.isSilly;
  const pending = tx.status === "pending";

  const secondary: string[] = [categoryLabel(tx.category)];
  if (account) secondary.push(account.name);
  else if (!isImported(tx)) secondary.push("manual");
  if (tx.installment) secondary.push(`parcela ${tx.installment}`);

  const amountText = `${isIncome ? "+" : "−"}${formatBRL(tx.amount)}`;
  const amountClass = cn("sc-num whitespace-nowrap font-semibold", !tx.counts && "line-through opacity-60");
  const amountStyle = { color: isIncome ? "var(--sc-ok)" : "var(--sc-bad)" };

  return (
    <li className={cn("sc-glass-lite flex items-center gap-1 p-1.5", !tx.counts && "opacity-75")}>
      <button
        type="button"
        onClick={() => onOpen(tx)}
        aria-label={`${tx.label}, ${amountText}. Abrir pra editar`}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl px-1 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)]"
      >
        <span
          aria-hidden="true"
          title={meta.label}
          className="flex size-10 shrink-0 items-center justify-center rounded-xl text-lg"
          style={{
            background: `color-mix(in oklab, oklch(var(--sc-hue-l) var(--sc-hue-c) ${meta.hue}) 16%, transparent)`,
            boxShadow: `inset 0 0 0 1px color-mix(in oklab, oklch(var(--sc-hue-l) var(--sc-hue-c) ${meta.hue}) 30%, transparent)`,
          }}
        >
          {meta.emoji}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{tx.label}</span>
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn(amountClass, "text-[13px] sm:hidden")} style={amountStyle}>
              {amountText}
            </span>
            <span className="truncate">{secondary.join(" · ")}</span>
            {pending && (
              <span className="shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold" style={{ color: "var(--sc-warn)", background: "color-mix(in oklab, var(--sc-warn) 14%, transparent)" }}>
                pendente
              </span>
            )}
            {!tx.counts && <span className="hidden shrink-0 text-[10px] sm:inline">fora dos totais</span>}
          </span>
        </span>
        <span className={cn(amountClass, "hidden text-sm sm:block")} style={amountStyle}>
          {amountText}
        </span>
      </button>
      {!isIncome && (
        <>
          <IconToggle
            pressed={relationship}
            onPressedChange={(next) => onToggleRelationship(tx, next)}
            label={relationship ? "Tirar do relacionamento" : "Marcar como gasto do relacionamento"}
          >
            <Heart fill={relationship ? "currentColor" : "none"} />
          </IconToggle>
          <IconToggle
            pressed={silly}
            onPressedChange={(next) => onToggleSilly(tx, next)}
            label={silly ? "Não é besteira" : "Marcar como besteira"}
            tone="warn"
          >
            <span aria-hidden="true" className={cn("text-base leading-none", !silly && "opacity-50 grayscale")}>
              🍬
            </span>
          </IconToggle>
        </>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Cabeçalho do dia (sticky)
// ---------------------------------------------------------------------------
function DayHeader({
  date,
  day,
  today,
  shownCount,
  onOpenDay,
}: {
  date: string;
  day: DaySummary | undefined;
  today: string;
  shownCount: number;
  onOpenDay: (date: string) => void;
}) {
  const status: DayStatus = day?.status ?? "free";
  const weekday = day?.weekday ?? weekdayOf(date);
  return (
    <button
      type="button"
      onClick={() => onOpenDay(date)}
      aria-label={`${weekdayShort(weekday)}, ${dayTitle(date, today)}: ${formatBRL(day?.total ?? 0)} gastos, ${STATUS_LABEL[status]}. Abrir o dia`}
      className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-10 flex min-h-11 w-full items-center gap-2 rounded-xl bg-[color-mix(in_oklab,var(--background)_92%,transparent)] px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] lg:top-0"
    >
      <span
        aria-hidden="true"
        className="size-2.5 shrink-0 rounded-full"
        style={{
          background: STATUS_COLOR[status],
          boxShadow: status === "ok" || status === "over" || status === "justified" ? `0 0 8px ${STATUS_COLOR[status]}` : undefined,
        }}
      />
      <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[var(--sc-neon-ink)]">
        {weekdayShort(weekday)}
      </span>
      <span className="truncate text-sm font-semibold">{dayTitle(date, today)}</span>
      <span className="text-xs text-muted-foreground">
        {shownCount} {shownCount === 1 ? "item" : "itens"}
      </span>
      <span className="sc-num ml-auto whitespace-nowrap text-sm font-semibold">{formatBRL(day?.total ?? 0)}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Dialog: editar lançamento
// ---------------------------------------------------------------------------
type SillyChoice = "auto" | "yes" | "no";

const SILLY_OPTIONS: ReadonlyArray<{ value: SillyChoice; label: string }> = [
  { value: "auto", label: "Automático" },
  { value: "yes", label: "É besteira" },
  { value: "no", label: "Não é" },
];

function sillyToChoice(value: boolean | null | undefined): SillyChoice {
  if (value === true) return "yes";
  if (value === false) return "no";
  return "auto";
}

function choiceToSilly(choice: SillyChoice): boolean | null {
  if (choice === "yes") return true;
  if (choice === "no") return false;
  return null;
}

function EditTxForm({
  tx,
  account,
  api,
  onClose,
}: {
  tx: SpendTx;
  account: BankAccount | undefined;
  api: SpendControlApi;
  onClose: () => void;
}) {
  const imported = isImported(tx);
  const isExpense = tx.type === "expense";
  const [category, setCategory] = useState(tx.category);
  const [relationship, setRelationship] = useState(tx.relationship === true);
  const [silly, setSilly] = useState<SillyChoice>(sillyToChoice(tx.silly));
  const [ignored, setIgnored] = useState(tx.ignored === true);
  const [note, setNote] = useState(tx.note ?? "");
  const [amount, setAmount] = useState(amountToInput(tx.amount));
  const [date, setDate] = useState(tx.date);
  const [description, setDescription] = useState(tx.description);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const busy = saving || deleting;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const patch: TxPatch = {};
    if (category !== tx.category) patch.category = category;
    if (relationship !== (tx.relationship === true)) patch.relationship = relationship;
    const nextSilly = choiceToSilly(silly);
    if (nextSilly !== (tx.silly ?? null)) patch.silly = nextSilly;
    if (ignored !== (tx.ignored === true)) patch.ignored = ignored;
    const trimmedNote = note.trim();
    if (trimmedNote !== (tx.note ?? "").trim()) patch.note = trimmedNote === "" ? null : trimmedNote;

    if (!imported) {
      const parsed = parseAmount(amount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        toast.error("Coloca um valor maior que zero.");
        return;
      }
      if (!isValidDate(date)) {
        toast.error("Escolhe uma data válida.");
        return;
      }
      const trimmedDescription = description.trim();
      if (trimmedDescription === "") {
        toast.error("Dá um nome pra esse lançamento.");
        return;
      }
      if (parsed !== tx.amount) patch.amount = parsed;
      if (date !== tx.date) patch.date = date;
      if (trimmedDescription !== tx.description) patch.description = trimmedDescription;
    }

    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      await api.updateTransaction(tx.id, patch);
      toast.success("Lançamento atualizado.");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra salvar. Tenta de novo."));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (busy) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await api.deleteTransaction(tx.id);
      toast.success("Lançamento apagado.");
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra apagar. Tenta de novo."));
    } finally {
      setDeleting(false);
    }
  }

  const meta = SPEND_GROUPS[tx.group];

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <DialogHeader>
        <DialogTitle className="truncate pr-6 text-left">
          <span aria-hidden="true">{meta.emoji} </span>
          {tx.label}
        </DialogTitle>
        <DialogDescription className="text-left">
          <span className="sc-num font-semibold" style={{ color: isExpense ? "var(--sc-bad)" : "var(--sc-ok)" }}>
            {isExpense ? "−" : "+"}
            {formatBRL(tx.amount)}
          </span>
          {" · "}
          {weekdayShort(weekdayOf(tx.date))}, {dayOfMonth(tx.date)} de {MONTHS_SHORT[splitYmd(tx.date)[1] - 1] ?? ""}
          {" · "}
          {meta.label}
          {account ? ` · ${accountLabel(account)}` : ""}
          {tx.installment ? ` · parcela ${tx.installment}` : ""}
        </DialogDescription>
      </DialogHeader>

      {imported && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-[var(--sc-neon-soft)] px-3.5 py-2.5 text-xs text-[var(--sc-neon-ink)]">
          <Landmark aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p>
            <strong className="font-semibold">Importado do banco.</strong> Valor e data vêm do banco e não mudam por aqui. O que
            você editar (categoria, marcações, observação) continua valendo nas próximas sincronizações.
            {tx.status === "pending" ? " Ainda está pendente no banco." : ""}
          </p>
        </div>
      )}

      {!imported && (
        <>
          <Field label="Descrição" htmlFor="sc-edit-description">
            <Input id="sc-edit-description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Valor (R$)" htmlFor="sc-edit-amount">
              <Input
                id="sc-edit-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="sc-num"
              />
            </Field>
            <Field label="Data" htmlFor="sc-edit-date">
              <Input id="sc-edit-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
        </>
      )}

      <Field label="Categoria" htmlFor="sc-edit-category">
        <CategorySelect id="sc-edit-category" value={category} onChange={setCategory} />
      </Field>

      {isExpense && (
        <>
          <SwitchRow
            checked={relationship}
            onChange={setRelationship}
            title="💜 Gasto do relacionamento"
            description="Sai do seu limite diário e entra no orçamento do casal."
          />
          <Field label="🍬 Besteira?">
            <Segmented options={SILLY_OPTIONS} value={silly} onChange={setSilly} label="Besteira" />
            <p className="text-xs text-muted-foreground">
              {silly === "auto"
                ? `No automático, o app ${tx.isSilly && tx.silly == null ? "está contando" : "decide se conta"} como besteira pelo lugar e pelo valor.`
                : silly === "yes"
                  ? "Vai aparecer nos gastos bobos do mês."
                  : "Não entra nos gastos bobos, mesmo que pareça."}
            </p>
          </Field>
        </>
      )}

      <SwitchRow
        checked={ignored}
        onChange={setIgnored}
        title="🚫 Fora dos totais"
        description="Pagamento de fatura, transferência entre contas suas… não soma em nada."
      />

      <Field label="Observação" htmlFor="sc-edit-note">
        <Textarea
          id="sc-edit-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ex.: jantar com a Ju, presente, emergência…"
          rows={3}
          maxLength={500}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        {!imported && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={busy}
            className={cn(btnSecondary, "min-h-10", confirmDelete && "border-transparent")}
            style={confirmDelete ? { background: "color-mix(in oklab, var(--sc-bad) 16%, transparent)", color: "var(--sc-bad)" } : undefined}
          >
            {deleting ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Trash2 aria-hidden="true" className="size-4" />}
            {confirmDelete ? "Apagar mesmo?" : "Apagar"}
          </button>
        )}
        <button type="button" onClick={onClose} disabled={busy} className={cn(btnSecondary, "ml-auto min-h-10")}>
          Cancelar
        </button>
        <button type="submit" disabled={busy} className={cn(btnPrimary, "min-h-10")}>
          {saving && <Loader2 aria-hidden="true" className="size-4 animate-spin" />}
          Salvar
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Dialog: novo lançamento
// ---------------------------------------------------------------------------
const NEW_TYPE_OPTIONS: ReadonlyArray<{ value: "expense" | "income"; label: string }> = [
  { value: "expense", label: "Despesa" },
  { value: "income", label: "Receita" },
];

function NewTxForm({
  api,
  month,
  defaultDate,
  onClose,
}: {
  api: SpendControlApi;
  month: string;
  defaultDate: string;
  onClose: () => void;
}) {
  const [type, setType] = useState<"expense" | "income">("expense");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("Alimentacao");
  const [date, setDate] = useState(defaultDate);
  const [relationship, setRelationship] = useState(false);
  const [silly, setSilly] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  function changeType(next: "expense" | "income") {
    setType(next);
    if (next === "income" && category === "Alimentacao") setCategory("Salario");
    if (next === "expense" && category === "Salario") setCategory("Alimentacao");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    const parsed = parseAmount(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast.error("Coloca um valor maior que zero.");
      return;
    }
    const trimmedDescription = description.trim();
    if (trimmedDescription === "") {
      toast.error("Dá um nome pra esse lançamento.");
      return;
    }
    if (!isValidDate(date)) {
      toast.error("Escolhe uma data válida.");
      return;
    }
    const trimmedNote = note.trim();
    const payload: NewManualTx = {
      amount: parsed,
      category,
      description: trimmedDescription,
      date,
      type,
      note: trimmedNote === "" ? null : trimmedNote,
    };
    if (type === "expense") {
      payload.relationship = relationship;
      if (silly) payload.silly = true;
    }
    setSaving(true);
    try {
      await api.addTransaction(payload);
      toast.success(
        date.startsWith(month)
          ? `${type === "expense" ? "Despesa" : "Receita"} de ${formatBRL(parsed)} lançada.`
          : `Lançado em ${dayOfMonth(date)}/${String(splitYmd(date)[1]).padStart(2, "0")}. Troca o mês lá em cima pra ver.`,
      );
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra lançar. Tenta de novo."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DialogHeader>
        <DialogTitle className="text-left">Novo lançamento</DialogTitle>
        <DialogDescription className="text-left">Pra dinheiro vivo, Pix que o banco não trouxe ou qualquer coisa fora do cartão.</DialogDescription>
      </DialogHeader>

      <Segmented options={NEW_TYPE_OPTIONS} value={type} onChange={changeType} label="Tipo de lançamento" />

      <div className="grid grid-cols-2 gap-3">
        <Field label="Valor (R$)" htmlFor="sc-new-amount">
          <Input
            id="sc-new-amount"
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="sc-num"
            autoFocus
          />
        </Field>
        <Field label="Data" htmlFor="sc-new-date">
          <Input id="sc-new-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>

      <Field label="Descrição" htmlFor="sc-new-description">
        <Input
          id="sc-new-description"
          placeholder={type === "expense" ? "Ex.: açaí, estacionamento…" : "Ex.: freela, reembolso…"}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={120}
        />
      </Field>

      <Field label="Categoria" htmlFor="sc-new-category">
        <CategorySelect id="sc-new-category" value={category} onChange={setCategory} />
      </Field>

      {type === "expense" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <SwitchRow checked={relationship} onChange={setRelationship} title="💜 Relacionamento" />
          <SwitchRow checked={silly} onChange={setSilly} title="🍬 Besteira" />
        </div>
      )}

      <Field label="Observação (opcional)" htmlFor="sc-new-note">
        <Textarea id="sc-new-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
      </Field>

      <div className="flex items-center justify-end gap-2 pt-1">
        <button type="button" onClick={onClose} disabled={saving} className={cn(btnSecondary, "min-h-10")}>
          Cancelar
        </button>
        <button type="submit" disabled={saving} className={cn(btnPrimary, "min-h-10")}>
          {saving ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Plus aria-hidden="true" className="size-4" />}
          Lançar
        </button>
      </div>
    </form>
  );
}

const DIALOG_CLASS = "sc-root max-h-[90dvh] overflow-y-auto p-5 sm:max-w-md sm:p-6";

// ---------------------------------------------------------------------------
// Seção
// ---------------------------------------------------------------------------
export function StatementSection({ summary, api, month, onOpenDay, onNavigate }: SectionProps) {
  const today = api.input.today;
  const all = summary.transactions;

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [groupFilter, setGroupFilter] = useState<SpendGroup | null>(null);
  const [flags, setFlags] = useState<ReadonlyArray<FlagFilter>>([]);
  const [accountFilter, setAccountFilter] = useState<string | null>(null);
  const [windowState, setWindowState] = useState<{ sig: string; count: number }>({ sig: "", count: PAGE_SIZE });
  const [overrides, setOverrides] = useState<Readonly<Record<string, Overrides>>>({});
  const [editing, setEditing] = useState<SpendTx | null>(null);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const accountsById = useMemo(() => {
    const map = new Map<string, BankAccount>();
    for (const account of api.input.accounts) map.set(account.id, account);
    return map;
  }, [api.input.accounts]);

  const daysByDate = useMemo(() => {
    const map = new Map<string, DaySummary>();
    for (const day of summary.days) map.set(day.date, day);
    return map;
  }, [summary.days]);

  /** índice de busca + contagens dos chips, uma vez por mês carregado */
  const index = useMemo(() => {
    const haystack = new Map<string, string>();
    const groupCounts = new Map<SpendGroup, number>();
    const accountCounts = new Map<string, number>();
    const flagCounts: Record<FlagFilter, number> = { relationship: 0, silly: 0, ignored: 0, pending: 0 };
    let manualCount = 0;
    for (const tx of all) {
      const account = tx.bank_account_id ? accountsById.get(tx.bank_account_id) : undefined;
      haystack.set(
        tx.id,
        normalizeText(
          [
            tx.label,
            tx.description,
            tx.merchant ?? "",
            tx.category,
            categoryLabel(tx.category),
            SPEND_GROUPS[tx.group].label,
            account?.name ?? "",
            tx.note ?? "",
          ].join(" "),
        ),
      );
      groupCounts.set(tx.group, (groupCounts.get(tx.group) ?? 0) + 1);
      if (tx.bank_account_id) accountCounts.set(tx.bank_account_id, (accountCounts.get(tx.bank_account_id) ?? 0) + 1);
      else manualCount += 1;
      if (tx.relationship === true) flagCounts.relationship += 1;
      if (tx.isSilly) flagCounts.silly += 1;
      if (!tx.counts) flagCounts.ignored += 1;
      if (tx.status === "pending") flagCounts.pending += 1;
    }
    const groups = [...groupCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([group, count]) => ({ meta: SPEND_GROUPS[group], count }));
    const accounts = [...accountCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ id, count, account: accountsById.get(id) }));
    return { haystack, groups, accounts, flagCounts, manualCount };
  }, [all, accountsById]);

  const hasBankTx = index.accounts.length > 0;
  // filtros que apontam pra algo que não existe neste mês são ignorados (ex.: trocou de mês)
  const activeGroup = groupFilter !== null && index.groups.some((g) => g.meta.group === groupFilter) ? groupFilter : null;
  const activeAccount =
    accountFilter !== null &&
    hasBankTx &&
    (accountFilter === MANUAL_ACCOUNT ? index.manualCount > 0 : index.accounts.some((a) => a.id === accountFilter))
      ? accountFilter
      : null;

  const filtered = useMemo(() => {
    const terms = normalizeText(query).split(/\s+/).filter(Boolean);
    const rows = all.filter((tx) => {
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (activeGroup !== null && tx.group !== activeGroup) return false;
      if (activeAccount !== null) {
        if (activeAccount === MANUAL_ACCOUNT ? Boolean(tx.bank_account_id) : tx.bank_account_id !== activeAccount) return false;
      }
      for (const flag of flags) {
        if (flag === "relationship" && tx.relationship !== true) return false;
        if (flag === "silly" && !tx.isSilly) return false;
        if (flag === "ignored" && tx.counts) return false;
        if (flag === "pending" && tx.status !== "pending") return false;
      }
      if (terms.length > 0) {
        const hay = index.haystack.get(tx.id) ?? "";
        for (const term of terms) if (!hay.includes(term)) return false;
      }
      return true;
    });
    // mais recentes primeiro; sort estável preserva a ordem do engine dentro do dia
    return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [all, typeFilter, activeGroup, activeAccount, flags, query, index.haystack]);

  const totals = useMemo(() => {
    let expense = 0;
    let income = 0;
    let uncounted = 0;
    for (const tx of filtered) {
      if (!tx.counts) uncounted += 1;
      else if (tx.type === "income") income += tx.amount;
      else expense += tx.amount;
    }
    return { count: filtered.length, expense, income, uncounted };
  }, [filtered]);

  const filterSig = `${month}|${query}|${typeFilter}|${activeGroup ?? ""}|${activeAccount ?? ""}|${flags.join(",")}`;
  const visibleCount = windowState.sig === filterSig ? windowState.count : PAGE_SIZE;

  const blocks = useMemo(() => {
    const out: DayBlock[] = [];
    let current: DayBlock | undefined;
    for (const tx of filtered.slice(0, visibleCount)) {
      if (!current || current.date !== tx.date) {
        current = { date: tx.date, rows: [] };
        out.push(current);
      }
      current.rows.push(tx);
    }
    return out;
  }, [filtered, visibleCount]);

  const hasFilters = query.trim() !== "" || typeFilter !== "all" || activeGroup !== null || activeAccount !== null || flags.length > 0;
  const remaining = Math.max(filtered.length - visibleCount, 0);

  function clearFilters() {
    setQuery("");
    setTypeFilter("all");
    setGroupFilter(null);
    setAccountFilter(null);
    setFlags([]);
  }

  function toggleFlag(flag: FlagFilter) {
    setFlags((prev) => (prev.includes(flag) ? prev.filter((f) => f !== flag) : [...prev, flag]));
  }

  function setOverride(id: string, patch: Overrides | null) {
    setOverrides((prev) => {
      const next = { ...prev };
      if (patch === null) delete next[id];
      else next[id] = { ...prev[id], ...patch };
      return next;
    });
  }

  async function quickToggle(tx: SpendTx, patch: TxPatch, optimistic: Overrides, successMessage: string) {
    setOverride(tx.id, optimistic);
    try {
      await api.updateTransaction(tx.id, patch);
      toast.success(successMessage, { duration: 1800 });
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra salvar. Tenta de novo."));
    } finally {
      setOverride(tx.id, null);
    }
  }

  function handleToggleRelationship(tx: SpendTx, next: boolean) {
    void quickToggle(
      tx,
      { relationship: next },
      { relationship: next },
      next ? `${tx.label} entrou no relacionamento 💜` : `${tx.label} voltou pro seu gasto pessoal.`,
    );
  }

  function handleToggleSilly(tx: SpendTx, next: boolean) {
    void quickToggle(tx, { silly: next }, { silly: next }, next ? `${tx.label} marcado como besteira 🍬` : `${tx.label} não conta como besteira.`);
  }

  async function handleSync() {
    if (syncing || api.syncing) return;
    setSyncing(true);
    try {
      await api.syncBank();
      toast.success("Banco sincronizado.");
    } catch (err) {
      toast.error(errorMessage(err, "Não deu pra sincronizar agora."));
    } finally {
      setSyncing(false);
    }
  }

  const defaultNewDate = today.startsWith(month) ? today : `${month}-01`;
  const editingAccount = editing?.bank_account_id ? accountsById.get(editing.bank_account_id) : undefined;
  const isSyncing = syncing || api.syncing;

  const newButton = (
    <button type="button" onClick={() => setCreating(true)} className={cn(btnPrimarySm, "min-h-10")}>
      <Plus aria-hidden="true" className="size-4" />
      Novo lançamento
    </button>
  );

  const dialogs = (
    <>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className={DIALOG_CLASS}>
          {editing && <EditTxForm key={editing.id} tx={editing} account={editingAccount} api={api} onClose={() => setEditing(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className={DIALOG_CLASS}>
          {creating && <NewTxForm api={api} month={month} defaultDate={defaultNewDate} onClose={() => setCreating(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );

  const title = (
    <SectionTitle
      eyebrow="Extrato"
      title="Tudo que entrou e"
      accent="saiu"
      description="Toque num lançamento pra editar, no coração pra jogar no relacionamento e no doce pra marcar besteira."
      action={newButton}
    />
  );

  if (api.loading) {
    return (
      <section className="space-y-4" aria-busy="true" aria-label="Carregando extrato">
        {title}
        <GlassSkeleton className="h-16 w-full" />
        <GlassSkeleton className="h-12 w-full" />
        <div className="space-y-2">
          <GlassSkeleton className="h-14 w-full" />
          <GlassSkeleton className="h-14 w-full" />
          <GlassSkeleton className="h-14 w-full" />
          <GlassSkeleton className="h-14 w-full" />
        </div>
      </section>
    );
  }

  if (all.length === 0) {
    const hasDates = summary.relationship.datesCost > 0;
    return (
      <section className="space-y-4">
        {title}
        <EmptyGlass
          icon={<ReceiptText />}
          title="Nenhum lançamento neste mês ainda"
          description={
            api.hasBankConnection
              ? "Seu banco já está conectado. Sincroniza pra puxar as compras, ou lança na mão o que foi em dinheiro."
              : "Quando o banco for conectado, as compras do cartão e da conta caem aqui sozinhas, já separadas por tipo. Enquanto isso, dá pra lançar na mão."
          }
          action={
            <>
              <button type="button" onClick={() => setCreating(true)} className={cn(btnPrimary, "min-h-10")}>
                <Plus aria-hidden="true" className="size-4" />
                Lançar na mão
              </button>
              {api.hasBankConnection && (
                <button type="button" onClick={handleSync} disabled={isSyncing} className={cn(btnSecondary, "min-h-10")}>
                  <RefreshCw aria-hidden="true" className={cn("size-4", isSyncing && "animate-spin motion-reduce:animate-none")} />
                  {isSyncing ? "Sincronizando…" : "Sincronizar banco"}
                </button>
              )}
            </>
          }
        />
        {hasDates && (
          <GlassCard as="button" onClick={() => onNavigate("relationship")} className="flex w-full items-center gap-3 p-4">
            <span aria-hidden="true" className="text-2xl">
              💜
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">
                Seus dates somam <span className="sc-num sc-neon-text">{formatBRL(summary.relationship.datesCost)}</span> neste mês
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Eles não são lançamentos do banco, então ficam na aba Relacionamento.
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </GlassCard>
        )}
        {dialogs}
      </section>
    );
  }

  return (
    <section className="space-y-4">
      {title}

      {/* totais do filtro atual */}
      <GlassCard tone="tint" className="grid grid-cols-3 divide-x divide-[var(--sc-glass-border)]" aria-live="polite">
        <TotalCell label={hasFilters ? "No filtro" : "Lançamentos"} value={String(totals.count)} />
        <TotalCell label="Despesas" value={formatBRL(totals.expense)} tone="bad" />
        <TotalCell label="Receitas" value={formatBRL(totals.income)} tone="ok" />
      </GlassCard>

      {/* busca + filtros */}
      <GlassCard className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar: ifood, uber, mercado…"
              aria-label="Buscar no extrato"
              className="h-11 rounded-full pr-11 pl-10 [&::-webkit-search-cancel-button]:hidden"
            />
            {query !== "" && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Limpar busca"
                className="absolute top-1/2 right-0.5 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
          <Segmented options={TYPE_OPTIONS} value={typeFilter} onChange={setTypeFilter} label="Tipo" className="sm:w-72" />
        </div>

        <div className="sc-scroll-x -mx-3 flex gap-2 overflow-x-auto px-3 sm:-mx-4 sm:px-4" role="group" aria-label="Filtrar por tipo de gasto">
          {index.groups.map(({ meta, count }) => (
            <FilterChip
              key={meta.group}
              active={activeGroup === meta.group}
              onClick={() => setGroupFilter(activeGroup === meta.group ? null : meta.group)}
              count={count}
            >
              <span aria-hidden="true">{meta.emoji}</span>
              {meta.label}
            </FilterChip>
          ))}
        </div>

        <div className="sc-scroll-x -mx-3 flex gap-2 overflow-x-auto px-3 sm:-mx-4 sm:px-4" role="group" aria-label="Filtrar por marcação">
          {FLAG_OPTIONS.map((flag) => (
            <FilterChip
              key={flag.value}
              active={flags.includes(flag.value)}
              onClick={() => toggleFlag(flag.value)}
              count={index.flagCounts[flag.value]}
            >
              <span aria-hidden="true">{flag.emoji}</span>
              {flag.label}
            </FilterChip>
          ))}
        </div>

        {hasBankTx && (
          <div className="sc-scroll-x -mx-3 flex gap-2 overflow-x-auto px-3 sm:-mx-4 sm:px-4" role="group" aria-label="Filtrar por conta ou cartão">
            {index.accounts.map(({ id, count, account }) => (
              <FilterChip key={id} active={activeAccount === id} onClick={() => setAccountFilter(activeAccount === id ? null : id)} count={count}>
                <span aria-hidden="true">{account?.type === "CREDIT" ? "💳" : "🏦"}</span>
                {account ? accountLabel(account) : "Conta removida"}
              </FilterChip>
            ))}
            {index.manualCount > 0 && (
              <FilterChip
                active={activeAccount === MANUAL_ACCOUNT}
                onClick={() => setAccountFilter(activeAccount === MANUAL_ACCOUNT ? null : MANUAL_ACCOUNT)}
                count={index.manualCount}
              >
                <span aria-hidden="true">✍️</span>
                Manual
              </FilterChip>
            )}
          </div>
        )}

        {(hasFilters || totals.uncounted > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {totals.uncounted > 0 && (
              <StatusPill tone="neutral" dot={false}>
                {totals.uncounted} fora dos totais (riscado)
              </StatusPill>
            )}
            {hasFilters && (
              <button type="button" onClick={clearFilters} className={cn(btnSecondarySm, "ml-auto min-h-10")}>
                <X aria-hidden="true" className="size-3.5" />
                Limpar filtros
              </button>
            )}
          </div>
        )}
      </GlassCard>

      {/* lista */}
      {filtered.length === 0 ? (
        <EmptyGlass
          icon={<SearchX />}
          title="Nada bate com esse filtro"
          description="Tenta outra palavra ou tira algum filtro."
          action={
            <button type="button" onClick={clearFilters} className={cn(btnSecondary, "min-h-10")}>
              Limpar filtros
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {blocks.map((block) => (
            <div key={block.date} className="space-y-1.5">
              <DayHeader date={block.date} day={daysByDate.get(block.date)} today={today} shownCount={block.rows.length} onOpenDay={onOpenDay} />
              <ul className="space-y-1.5">
                {block.rows.map((tx) => (
                  <TxRow
                    key={tx.id}
                    tx={tx}
                    account={tx.bank_account_id ? accountsById.get(tx.bank_account_id) : undefined}
                    override={overrides[tx.id]}
                    onOpen={setEditing}
                    onToggleRelationship={handleToggleRelationship}
                    onToggleSilly={handleToggleSilly}
                  />
                ))}
              </ul>
            </div>
          ))}

          {remaining > 0 ? (
            <div className="flex flex-col items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setWindowState({ sig: filterSig, count: visibleCount + PAGE_SIZE })}
                className={cn(btnSecondary, "min-h-11")}
              >
                <ChevronDown aria-hidden="true" className="size-4" />
                Ver mais {Math.min(remaining, PAGE_SIZE)}
              </button>
              <p className="sc-num text-xs text-muted-foreground">
                mostrando {Math.min(visibleCount, filtered.length)} de {filtered.length}
              </p>
            </div>
          ) : (
            <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-muted-foreground">
              <ArrowDownLeft aria-hidden="true" className="size-3.5" style={{ color: "var(--sc-ok)" }} />
              <span className="sc-num">{formatBRL(totals.income)}</span>
              <span aria-hidden="true">·</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5" style={{ color: "var(--sc-bad)" }} />
              <span className="sc-num">{formatBRL(totals.expense)}</span>
              <span aria-hidden="true">·</span>
              fim do extrato
            </p>
          )}
        </div>
      )}

      {dialogs}
    </section>
  );
}
