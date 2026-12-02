/**
 * Controle de Gastos — detalhe do dia (bottom sheet no celular, painel lateral
 * no desktop). A página é dona do estado aberto/fechado e passa o DaySummary.
 *
 * Estado de formulário vive em <DayBody key={day.date}>: trocar de dia zera
 * tudo sem setState em efeito. Rascunhos são `null` enquanto o usuário não
 * mexe, então o valor mostrado segue o que veio do servidor.
 */
import { errorMessage, parseMoneyOrNaN as parseMoney } from "@/lib/spend-control/input";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  CalendarHeart,
  Check,
  Cookie,
  EyeOff,
  Heart,
  Loader2,
  MessageSquareText,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { GlassBadge, IconToggle, NeonNumber, ProgressBar, StatusPill, type StatusTone } from "@/components/spend-control/glass";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { SPEND_GROUPS, dayOfMonth, formatBRL } from "@/lib/spend-control/engine";
import type { DayStatus, DaySummary, SpendControlApi, SpendTx } from "@/lib/spend-control/types";
import { btnPrimarySm, btnSecondarySm, chip, chipIdle } from "@/lib/ui";
import { cn } from "@/lib/utils";
import { EXPENSE_CATEGORIES, type BankAccount, type DateIdea } from "@/types";

// ---------------------------------------------------------------------------
// Constantes / helpers
// ---------------------------------------------------------------------------
const WEEKDAY_LONG = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;
const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

const STATUS_META: Record<DayStatus, { tone: StatusTone; label: string }> = {
  future: { tone: "neutral", label: "Ainda não chegou" },
  empty: { tone: "neutral", label: "Sem gasto" },
  free: { tone: "accent", label: "Dia livre" },
  ok: { tone: "ok", label: "Dentro do limite" },
  over: { tone: "bad", label: "Estourou" },
  justified: { tone: "warn", label: "Justificado" },
};

const CATEGORY_LABEL: Record<string, string> = {
  Alimentacao: "Alimentação",
  Saude: "Saúde",
  Educacao: "Educação",
  Servicos: "Serviços",
  Transferencias: "Transferências",
  Salario: "Salário",
};

const QUICK_REASONS = ["Almoço fora", "Transporte", "Emergência", "Vi a Ju", "Mercado", "Compra planejada"] as const;

const DESKTOP_QUERY = "(min-width: 768px)";

function categoryLabel(category: string): string {
  return CATEGORY_LABEL[category] ?? category;
}

function monthName(date: string): string {
  const m = Number(date.slice(5, 7));
  return MONTH_NAMES[m - 1] ?? "";
}

function moneyInputValue(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "";
  return n.toFixed(2).replace(".", ",");
}

function accountHint(tx: SpendTx, accounts: ReadonlyArray<BankAccount>): string {
  if (tx.bank_account_id) {
    const acc = accounts.find((a) => a.id === tx.bank_account_id);
    if (acc) return acc.number_last4 ? `${acc.name} ••${acc.number_last4}` : acc.name;
    return "Banco";
  }
  return tx.source === "open_finance" ? "Banco" : "Manual";
}

function subscribeDesktop(onChange: () => void): () => void {
  const mql = window.matchMedia(DESKTOP_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
function getDesktop(): boolean {
  return window.matchMedia(DESKTOP_QUERY).matches;
}
function getDesktopServer(): boolean {
  return false;
}

type Run = (key: string, fn: () => Promise<void>, success?: string) => Promise<boolean>;

/** Executa uma mutation com toast de erro/sucesso e chave de "ocupado". */
function useRunner(): { busy: string | null; run: Run } {
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback<Run>(async (key, fn, success) => {
    setBusy(key);
    try {
      await fn();
      if (success) toast.success(success);
      return true;
    } catch (e) {
      toast.error(errorMessage(e));
      return false;
    } finally {
      setBusy((current) => (current === key ? null : current));
    }
  }, []);
  return { busy, run };
}

// ---------------------------------------------------------------------------
// Peças pequenas
// ---------------------------------------------------------------------------
function Block({
  title,
  icon,
  aside,
  tone,
  children,
}: {
  title: string;
  icon?: ReactNode;
  aside?: ReactNode;
  tone?: "bad" | "warn" | "accent";
  children: ReactNode;
}) {
  return (
    <section
      className={cn(
        "sc-glass-lite space-y-3 p-3.5",
        tone === "bad" && "sc-glow-bad",
        tone === "warn" && "sc-glow-warn",
        tone === "accent" && "sc-glow-accent",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
          {icon}
          <span className="truncate">{title}</span>
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function CheckRow({
  checked,
  onChange,
  disabled,
  children,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "flex min-h-11 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-[var(--sc-track)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--sc-neon)] disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
          checked
            ? "border-transparent bg-primary text-primary-foreground shadow-[0_0_12px_-2px_var(--sc-neon-glow)]"
            : "border-muted-foreground/40 bg-transparent",
        )}
      >
        {checked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </button>
  );
}

function Spinner() {
  return <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />;
}

// ---------------------------------------------------------------------------
// Dates do dia
// ---------------------------------------------------------------------------
function DateCostRow({ date, api, run, busy }: { date: DateIdea; api: SpendControlApi; run: Run; busy: string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? moneyInputValue(date.actual_cost);
  const key = `date:${date.id}`;
  const dirty = draft !== null && draft !== moneyInputValue(date.actual_cost);
  const inputId = `sc-date-cost-${date.id}`;

  const save = async () => {
    const trimmed = value.trim();
    const parsed = trimmed === "" ? null : parseMoney(trimmed);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0)) {
      toast.error("Valor inválido. Usa algo tipo 120,00.");
      return;
    }
    const ok = await run(key, () => api.updateDateCost(date.id, parsed), parsed === null ? "Gasto do date removido" : "Gasto do date salvo");
    if (ok) setDraft(null);
  };

  return (
    <li className="space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{date.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {date.status === "done" ? "Date feito" : date.status === "scheduled" ? "Date marcado" : "Ideia"}
            {date.place_name ? ` · ${date.place_name}` : ""}
            {date.estimated_cost !== null ? ` · previsto ${formatBRL(date.estimated_cost)}` : ""}
          </p>
        </div>
        {date.actual_cost === null && <StatusPill tone="warn">sem valor</StatusPill>}
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={inputId} className="shrink-0 text-xs text-muted-foreground">
          Gasto real (R$)
        </label>
        <Input
          id={inputId}
          inputMode="decimal"
          placeholder="0,00"
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && dirty) void save();
          }}
          className="sc-num h-10 min-w-0 flex-1"
        />
        <button type="button" className={cn(btnPrimarySm, "min-h-10 shrink-0")} disabled={!dirty || busy === key} onClick={() => void save()}>
          {busy === key ? <Spinner /> : null}
          Salvar
        </button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Linha de lançamento
// ---------------------------------------------------------------------------
function TxRow({
  tx,
  api,
  run,
  busy,
}: {
  tx: SpendTx;
  api: SpendControlApi;
  run: Run;
  busy: string | null;
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const group = SPEND_GROUPS[tx.group];
  const isExpense = tx.type === "expense";
  const key = `tx:${tx.id}`;
  const rowBusy = busy === key;
  const note = noteDraft ?? tx.note ?? "";
  const noteDirty = noteDraft !== null && noteDraft.trim() !== (tx.note ?? "").trim();
  const sillyMode: "auto" | "yes" | "no" = tx.silly === true ? "yes" : tx.silly === false ? "no" : "auto";
  const categories: string[] = (EXPENSE_CATEGORIES as readonly string[]).includes(tx.category)
    ? [...EXPENSE_CATEGORIES]
    : [tx.category, ...EXPENSE_CATEGORIES];

  const cycleSilly = () => {
    const next = sillyMode === "auto" ? true : sillyMode === "yes" ? false : null;
    void run(
      key,
      () => api.updateTransaction(tx.id, { silly: next }),
      next === true ? "Marcado como besteira" : next === false ? "Não é besteira" : "Besteira no automático",
    );
  };

  const saveNote = async () => {
    const trimmed = note.trim();
    const ok = await run(key, () => api.updateTransaction(tx.id, { note: trimmed === "" ? null : trimmed }), "Observação salva");
    if (ok) setNoteDraft(null);
  };

  return (
    <li className={cn("sc-glass-lite space-y-2 p-3", !tx.counts && "opacity-60")}>
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-xl text-base"
          style={{ background: `color-mix(in oklab, oklch(var(--sc-hue-l) var(--sc-hue-c) ${group.hue}) 16%, transparent)` }}
        >
          {group.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn("truncate text-sm font-medium", tx.ignored && "line-through")}>{tx.label}</p>
          <p className="truncate text-xs text-muted-foreground">
            {group.label} · {accountHint(tx, api.input.accounts)}
            {tx.installment ? ` · ${tx.installment}` : ""}
            {tx.status === "pending" ? " · pendente" : ""}
          </p>
        </div>
        <span
          className={cn(
            "sc-num shrink-0 text-sm font-semibold",
            !isExpense && "text-[var(--sc-ok)]",
            tx.ignored && "line-through",
          )}
        >
          {isExpense ? "" : "+"}
          {formatBRL(tx.amount)}
        </span>
      </div>

      {(tx.relationship === true || tx.isSilly || !tx.counts || !tx.countsInDailyLimit) && (
        <div className="flex flex-wrap gap-1.5">
          {tx.relationship === true && <StatusPill tone="accent">relacionamento</StatusPill>}
          {tx.isSilly && <StatusPill tone="warn">besteira</StatusPill>}
          {!tx.counts && (
            <StatusPill tone="neutral" dot={false}>
              fora dos totais
            </StatusPill>
          )}
          {tx.counts && isExpense && !tx.countsInDailyLimit && tx.relationship !== true && (
            <StatusPill tone="neutral" dot={false}>
              não entra no limite
            </StatusPill>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {isExpense && (
          <>
            <IconToggle
              pressed={tx.relationship === true}
              onPressedChange={(next) =>
                void run(
                  key,
                  () => api.updateTransaction(tx.id, { relationship: next }),
                  next ? "Marcado como relacionamento" : "Tirado do relacionamento",
                )
              }
              label={tx.relationship === true ? "Tirar do relacionamento" : "Marcar como gasto do relacionamento"}
              disabled={rowBusy}
            >
              <Heart className="size-4" fill={tx.relationship === true ? "currentColor" : "none"} aria-hidden />
            </IconToggle>
            <button
              type="button"
              onClick={cycleSilly}
              disabled={rowBusy}
              aria-label={`Besteira: ${sillyMode === "auto" ? `automático (${tx.isSilly ? "sim" : "não"})` : sillyMode === "yes" ? "sim" : "não"}. Toque pra trocar.`}
              className={cn(
                "inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors disabled:opacity-50",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--sc-neon)]",
                sillyMode === "yes"
                  ? "bg-[color-mix(in_oklab,var(--sc-warn)_16%,transparent)] text-[var(--sc-warn)] shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--sc-warn)_50%,transparent)]"
                  : "bg-[var(--sc-track)] text-muted-foreground shadow-[inset_0_0_0_1px_var(--sc-glass-border)]",
              )}
            >
              <Cookie className="size-4" aria-hidden />
              {sillyMode === "auto" ? "auto" : sillyMode === "yes" ? "sim" : "não"}
            </button>
          </>
        )}
        <IconToggle
          pressed={tx.ignored === true}
          onPressedChange={(next) =>
            void run(key, () => api.updateTransaction(tx.id, { ignored: next }), next ? "Fora dos totais" : "Voltou pros totais")
          }
          label={tx.ignored === true ? "Voltar a contar nos totais" : "Tirar dos totais"}
          tone="warn"
          disabled={rowBusy}
        >
          <EyeOff className="size-4" aria-hidden />
        </IconToggle>
        <IconToggle
          pressed={noteOpen || Boolean(tx.note)}
          onPressedChange={() => setNoteOpen((v) => !v)}
          label={noteOpen ? "Fechar observação" : tx.note ? "Ver observação" : "Adicionar observação"}
        >
          <MessageSquareText className="size-4" aria-hidden />
        </IconToggle>
        <Select
          value={tx.category}
          onValueChange={(category) => {
            if (category !== tx.category) void run(key, () => api.updateTransaction(tx.id, { category }), "Categoria atualizada");
          }}
          disabled={rowBusy}
        >
          <SelectTrigger aria-label="Categoria" className="h-10 min-w-[7.5rem] flex-1 rounded-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((c) => (
              <SelectItem key={c} value={c}>
                {categoryLabel(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {rowBusy && <Spinner />}
      </div>

      {tx.note && !noteOpen && <p className="rounded-lg bg-[var(--sc-track)] px-2.5 py-1.5 text-xs text-muted-foreground">“{tx.note}”</p>}

      {noteOpen && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              aria-label="Observação do lançamento"
              placeholder="Observação (ex.: almoço com a equipe)"
              value={note}
              maxLength={240}
              onChange={(e) => setNoteDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && noteDirty) void saveNote();
              }}
              className="h-10 min-w-0 flex-1"
            />
            <button type="button" className={cn(btnPrimarySm, "min-h-10 shrink-0")} disabled={!noteDirty || rowBusy} onClick={() => void saveNote()}>
              Salvar
            </button>
          </div>
          {tx.source !== "open_finance" && (
            <button
              type="button"
              disabled={rowBusy}
              onClick={() => {
                if (window.confirm(`Apagar "${tx.label}" (${formatBRL(tx.amount)})? Não dá pra desfazer.`)) {
                  void run(key, () => api.deleteTransaction(tx.id), "Lançamento apagado");
                }
              }}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--sc-bad)] hover:bg-[color-mix(in_oklab,var(--sc-bad)_12%,transparent)] disabled:opacity-50"
            >
              <Trash2 className="size-3.5" aria-hidden />
              Apagar lançamento manual
            </button>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Bloco: gasto do relacionamento
// ---------------------------------------------------------------------------
function RelationshipBlock({ day, api, run, busy }: { day: DaySummary; api: SpendControlApi; run: Run; busy: string | null }) {
  const expenses = day.transactions.filter((t) => t.type === "expense" && t.counts);
  const serverIds = expenses.filter((t) => t.relationship === true).map((t) => t.id);
  const serverOn = serverIds.length > 0 || day.review?.relationship === true;
  const serverNote = day.review?.relationship_note ?? "";

  const [onDraft, setOnDraft] = useState<boolean | null>(null);
  const [idsDraft, setIdsDraft] = useState<string[] | null>(null);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);

  const on = onDraft ?? serverOn;
  const ids = idsDraft ?? serverIds;
  const note = noteDraft ?? serverNote;
  const selected = new Set(ids);
  const selectedTotal = expenses.reduce((sum, t) => (selected.has(t.id) ? sum + t.amount : sum), 0);
  const effective = Math.max(selectedTotal, day.datesCost);
  const budget = api.input.settings.relationship_monthly_budget;

  const sameIds = ids.length === serverIds.length && ids.every((id) => serverIds.includes(id));
  const dirty = on !== serverOn || !sameIds || note.trim() !== serverNote.trim();
  const key = "relationship";
  const saving = busy === key;
  const noteId = `sc-rel-note-${day.date}`;
  const hasDates = day.dates.length > 0;
  const nothingToMark = on && ids.length === 0 && !hasDates;
  const missingNote = on && note.trim() === "";
  const canSave = dirty && !saving && !missingNote && !nothingToMark;

  const toggleId = (id: string, next: boolean) => {
    setIdsDraft(next ? [...ids, id] : ids.filter((x) => x !== id));
  };

  const save = async () => {
    const trimmed = note.trim();
    let action: () => Promise<void>;
    let message: string;
    if (!on) {
      action = () => api.setRelationshipForDay(day.date, [], null);
      message = "Dia desmarcado do relacionamento";
    } else if (ids.length === 0) {
      // Só o date conta: nenhuma transação marcada, mas o dia fica registrado.
      action = async () => {
        await api.setRelationshipForDay(day.date, [], trimmed);
        await api.saveDayReview(day.date, { relationship: true, relationship_note: trimmed });
      };
      message = "Dia de relacionamento salvo";
    } else {
      action = () => api.setRelationshipForDay(day.date, ids, trimmed);
      message = "Gastos do relacionamento salvos";
    }
    const ok = await run(key, action, message);
    if (ok) {
      setOnDraft(null);
      setIdsDraft(null);
      setNoteDraft(null);
    }
  };

  return (
    <Block
      title="Gasto do relacionamento"
      icon={<Heart className="size-4 text-[var(--sc-neon-ink)]" fill={on ? "currentColor" : "none"} aria-hidden />}
      tone={on ? "accent" : undefined}
      aside={on ? <span className="sc-num sc-neon-text text-sm font-semibold">{formatBRL(effective)}</span> : undefined}
    >
      <CheckRow
        checked={on}
        onChange={(next) => {
          setOnDraft(next);
          if (!next) setIdsDraft([]);
        }}
        disabled={saving}
      >
        <span className="text-sm font-medium">Esse dia teve gasto com o relacionamento</span>
      </CheckRow>

      {on && (
        <div className="space-y-3">
          {expenses.length > 0 ? (
            <div>
              <p className="px-2 pb-1 text-xs text-muted-foreground">Quais gastos do dia foram do relacionamento?</p>
              <ul className="space-y-0.5">
                {expenses.map((t) => (
                  <li key={t.id}>
                    <CheckRow checked={selected.has(t.id)} onChange={(next) => toggleId(t.id, next)} disabled={saving}>
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm">
                          <span aria-hidden>{SPEND_GROUPS[t.group].emoji} </span>
                          {t.label}
                        </span>
                        <span className="sc-num shrink-0 text-sm font-medium">{formatBRL(t.amount)}</span>
                      </span>
                    </CheckRow>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="rounded-xl bg-[var(--sc-track)] px-3 py-2 text-xs text-muted-foreground">
              {hasDates
                ? "Nenhum lançamento nesse dia: o valor do date acima já conta no relacionamento."
                : "Esse dia ainda não tem lançamento. Adiciona o gasto ali embaixo marcando “relacionamento”."}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--sc-neon-soft)] px-3 py-2">
            <span className="text-xs text-muted-foreground">
              {ids.length === 0 ? "Nenhum marcado" : ids.length === 1 ? "1 marcado" : `${ids.length} marcados`}
            </span>
            <span className="sc-num text-sm font-semibold">{formatBRL(selectedTotal)}</span>
          </div>

          {day.datesCost > 0 && (
            <p className="text-xs text-muted-foreground">
              O dia tem date de {formatBRL(day.datesCost)}. Conta o maior entre o date e os marcados ({formatBRL(effective)}), pra
              não somar a mesma coisa duas vezes.
            </p>
          )}

          <div className="space-y-1.5">
            <label htmlFor={noteId} className="text-xs font-medium">
              Justificativa <span className="text-[var(--sc-bad)]">*</span>
            </label>
            <Textarea
              id={noteId}
              value={note}
              maxLength={400}
              placeholder="Ex.: vi a Ju na quarta, jantar + cinema"
              aria-invalid={dirty && missingNote ? true : undefined}
              onChange={(e) => setNoteDraft(e.target.value)}
            />
            {dirty && missingNote && <p className="text-xs text-[var(--sc-bad)]">Escreve uma justificativa curtinha pra salvar.</p>}
            {nothingToMark && expenses.length > 0 && (
              <p className="text-xs text-[var(--sc-bad)]">Marca pelo menos um gasto do dia.</p>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">Meta do casal: {formatBRL(budget)} por mês.</p>
        {(on || dirty) && (
          <button type="button" className={cn(btnPrimarySm, "min-h-10")} disabled={!canSave} onClick={() => void save()}>
            {saving ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
            Salvar
          </button>
        )}
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Bloco: justificativa do limite
// ---------------------------------------------------------------------------
function LimitBlock({ day, api, run, busy }: { day: DaySummary; api: SpendControlApi; run: Run; busy: string | null }) {
  const server = day.review?.justification ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? server;
  const dirty = draft !== null && draft.trim() !== server.trim();
  const key = "limit";
  const saving = busy === key;
  const inputId = `sc-limit-why-${day.date}`;
  const pending = day.status === "over";

  const save = async () => {
    const trimmed = text.trim();
    const ok = await run(
      key,
      () => api.saveDayReview(day.date, { justification: trimmed === "" ? null : trimmed }),
      trimmed === "" ? "Justificativa removida: o dia voltou pra pendente" : "Justificativa salva",
    );
    if (ok) setDraft(null);
  };

  const addReason = (reason: string) => {
    const current = text.trim();
    if (current.toLowerCase().includes(reason.toLowerCase())) return;
    setDraft(current === "" ? reason : `${current}, ${reason.toLowerCase()}`);
  };

  return (
    <Block
      title="Passou do limite"
      tone={pending ? "bad" : "warn"}
      aside={<StatusPill tone={pending ? "bad" : "warn"}>{pending ? "falta justificar" : "justificado"}</StatusPill>}
    >
      <p className="text-sm">
        Gasto pessoal de <strong className="sc-num font-semibold">{formatBRL(day.personal)}</strong> pra um teto de{" "}
        <span className="sc-num">{formatBRL(day.limit)}</span>:{" "}
        <strong className={cn("sc-num font-semibold", pending ? "text-[var(--sc-bad)]" : "text-[var(--sc-warn)]")}>
          {formatBRL(day.over)} a mais
        </strong>
        .
      </p>
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="text-xs font-medium">
          Por que passou do limite?
        </label>
        <Textarea
          id={inputId}
          value={text}
          maxLength={400}
          placeholder="Conta o que rolou nesse dia"
          onChange={(e) => setDraft(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Motivos rápidos">
        {QUICK_REASONS.map((reason) => (
          <button key={reason} type="button" className={cn(chip, chipIdle, "min-h-10")} onClick={() => addReason(reason)}>
            {reason}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">
          {server !== "" ? "Apagar o texto e salvar devolve o dia pra pendente." : "Se foi com o relacionamento, marca no bloco acima."}
        </p>
        <button type="button" className={cn(btnPrimarySm, "min-h-10")} disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? <Spinner /> : <Check className="size-3.5" aria-hidden />}
          Salvar
        </button>
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Bloco: lançar gasto manual
// ---------------------------------------------------------------------------
function QuickAdd({ day, api, run, busy }: { day: DaySummary; api: SpendControlApi; run: Run; busy: string | null }) {
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string>("Alimentacao");
  const [relationship, setRelationship] = useState(false);
  const key = "add";
  const saving = busy === key;
  const amountId = `sc-add-amount-${day.date}`;
  const descId = `sc-add-desc-${day.date}`;

  const submit = async () => {
    const value = parseMoney(amount);
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Coloca um valor maior que zero.");
      return;
    }
    const desc = description.trim();
    if (desc === "") {
      toast.error("Dá um nome pro gasto.");
      return;
    }
    const ok = await run(
      key,
      () => api.addTransaction({ amount: value, category, description: desc, date: day.date, type: "expense", relationship }),
      "Gasto lançado",
    );
    if (ok) {
      setAmount("");
      setDescription("");
      setRelationship(false);
    }
  };

  return (
    <Block title="Lançar gasto nesse dia" icon={<Plus className="size-4" aria-hidden />}>
      <form
        className="space-y-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-2">
          <div className="space-y-1">
            <label htmlFor={amountId} className="text-xs text-muted-foreground">
              Valor (R$)
            </label>
            <Input
              id={amountId}
              inputMode="decimal"
              placeholder="0,00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="sc-num h-10"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={descId} className="text-xs text-muted-foreground">
              Descrição
            </label>
            <Input
              id={descId}
              placeholder="Ex.: café, Uber, jantar"
              value={description}
              maxLength={120}
              onChange={(e) => setDescription(e.target.value)}
              className="h-10"
            />
          </div>
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger aria-label="Categoria" className="h-10 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPENSE_CATEGORIES.map((c) => (
              <SelectItem key={c} value={c}>
                {categoryLabel(c)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <CheckRow checked={relationship} onChange={setRelationship} disabled={saving}>
          <span className="text-sm">Foi gasto do relacionamento</span>
        </CheckRow>
        <button type="submit" className={cn(btnSecondarySm, "min-h-10 w-full")} disabled={saving}>
          {saving ? <Spinner /> : <Plus className="size-3.5" aria-hidden />}
          Adicionar gasto
        </button>
      </form>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Corpo do sheet (keyed por dia)
// ---------------------------------------------------------------------------
function DayBody({ day, api }: { day: DaySummary; api: SpendControlApi }) {
  const { busy, run } = useRunner();
  const status = STATUS_META[day.status];
  const isToday = day.date === api.input.today;
  const showLimit = day.status === "over" || day.status === "justified";
  const expenseCount = day.transactions.filter((t) => t.type === "expense").length;

  return (
    <>
      {/* 1. cabeçalho */}
      <header className="shrink-0 space-y-3 border-b border-[var(--sc-glass-border)] px-4 pb-4 pt-5 pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
          {isToday && <GlassBadge tone="accent">hoje</GlassBadge>}
        </div>
        <div>
          <SheetTitle className="text-lg font-semibold leading-tight">
            {WEEKDAY_LONG[day.weekday] ?? ""},{" "}
            <span className="sc-neon-text font-serif italic">
              {dayOfMonth(day.date)} de {monthName(day.date)}
            </span>
          </SheetTitle>
          <SheetDescription className="sr-only">Detalhe dos gastos do dia, relacionamento e justificativa do limite.</SheetDescription>
        </div>
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Total do dia</p>
            <NeonNumber value={day.total} className="sc-num text-3xl font-semibold leading-none" />
          </div>
          {day.income > 0 && (
            <p className="sc-num shrink-0 text-xs text-[var(--sc-ok)]">+{formatBRL(day.income)} recebido</p>
          )}
        </div>
        {day.isLimitDay ? (
          <div className="space-y-1.5">
            <ProgressBar
              value={day.personal}
              max={day.limit}
              tone="ok"
              overTone={day.status === "justified" ? "warn" : "bad"}
              label="Gasto pessoal contra o limite do dia"
              valueText={`${formatBRL(day.personal)} de ${formatBRL(day.limit)}`}
            />
            <p className="sc-num flex justify-between gap-2 text-xs text-muted-foreground">
              <span>
                Pessoal <strong className="font-semibold text-foreground">{formatBRL(day.personal)}</strong>
              </span>
              <span>limite {formatBRL(day.limit)}</span>
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Dia sem limite diário. Pessoal: <span className="sc-num font-medium text-foreground">{formatBRL(day.personal)}</span>
          </p>
        )}
        {(day.relationship > 0 || day.silly > 0 || day.delivery > 0 || day.ride > 0) && (
          <div className="flex flex-wrap gap-1.5">
            {day.relationship > 0 && <GlassBadge tone="accent">❤️ {formatBRL(day.relationship)}</GlassBadge>}
            {day.delivery > 0 && <GlassBadge>{SPEND_GROUPS.delivery.emoji} {formatBRL(day.delivery)}</GlassBadge>}
            {day.ride > 0 && <GlassBadge>{SPEND_GROUPS.ride.emoji} {formatBRL(day.ride)}</GlassBadge>}
            {day.silly > 0 && <GlassBadge tone="warn">{SPEND_GROUPS.silly.emoji} {formatBRL(day.silly)}</GlassBadge>}
          </div>
        )}
        {day.deliveryBreak > 0 && (
          <p className="rounded-xl bg-[color-mix(in_oklab,var(--sc-warn)_14%,transparent)] px-3 py-2 text-xs font-medium text-[var(--sc-warn)]">
            {SPEND_GROUPS.delivery.emoji} Delivery fora dos dias combinados: {formatBRL(day.deliveryBreak)}.
          </p>
        )}
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4">
        {/* 5. justificativa do limite (sobe pro topo quando pendente) */}
        {showLimit && day.status === "over" && <LimitBlock day={day} api={api} run={run} busy={busy} />}

        {/* 2. dates */}
        {day.dates.length > 0 && (
          <Block
            title={day.dates.length === 1 ? "Date do dia" : "Dates do dia"}
            icon={<CalendarHeart className="size-4 text-[var(--sc-neon-ink)]" aria-hidden />}
            aside={day.datesCost > 0 ? <span className="sc-num text-sm font-semibold">{formatBRL(day.datesCost)}</span> : undefined}
          >
            <ul className="space-y-3">
              {day.dates.map((d) => (
                <DateCostRow key={d.id} date={d} api={api} run={run} busy={busy} />
              ))}
            </ul>
          </Block>
        )}

        {/* 3. lançamentos */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2 px-1">
            <h3 className="text-sm font-semibold">Lançamentos</h3>
            <span className="text-xs text-muted-foreground">
              {day.transactions.length === 0 ? "nenhum" : day.transactions.length === 1 ? "1 item" : `${day.transactions.length} itens`}
            </span>
          </div>
          {day.transactions.length === 0 ? (
            <p className="sc-glass-lite px-3.5 py-4 text-center text-sm text-muted-foreground">
              {day.status === "future"
                ? "Esse dia ainda não chegou. Dá pra adiantar um gasto planejado ali embaixo."
                : api.hasBankConnection
                  ? "Nada caiu nesse dia. Se gastou em dinheiro, lança ali embaixo."
                  : "Nenhum gasto registrado. Lança ali embaixo ou conecta o banco pra importar sozinho."}
            </p>
          ) : (
            <ul className="space-y-2">
              {day.transactions.map((tx) => (
                <TxRow key={tx.id} tx={tx} api={api} run={run} busy={busy} />
              ))}
            </ul>
          )}
        </section>

        {/* 4. relacionamento */}
        {(expenseCount > 0 || day.dates.length > 0 || day.review?.relationship === true) && (
          <RelationshipBlock day={day} api={api} run={run} busy={busy} />
        )}

        {showLimit && day.status === "justified" && <LimitBlock day={day} api={api} run={run} busy={busy} />}

        {/* 6. lançar gasto */}
        <QuickAdd day={day} api={api} run={run} busy={busy} />
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// DaySheet
// ---------------------------------------------------------------------------
export interface DaySheetProps {
  day: DaySummary | null;
  api: SpendControlApi;
  open: boolean;
  onClose: () => void;
}

export function DaySheet({ day, api, open, onClose }: DaySheetProps) {
  const isDesktop = useSyncExternalStore(subscribeDesktop, getDesktop, getDesktopServer);

  return (
    <Sheet
      open={open && day !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent
        side={isDesktop ? "right" : "bottom"}
        className={cn(
          "sc-root gap-0 overflow-hidden border-[var(--sc-glass-border)] p-0",
          "bg-[image:radial-gradient(120%_60%_at_0%_0%,var(--sc-neon-soft),transparent_60%),radial-gradient(90%_50%_at_100%_0%,color-mix(in_oklab,var(--sc-neon-2)_10%,transparent),transparent_60%)] bg-background",
          isDesktop ? "w-full max-w-md sm:max-w-md" : "h-[92dvh] max-h-[92dvh] rounded-t-3xl",
        )}
      >
        {!isDesktop && <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/30" />}
        {day ? (
          <DayBody key={day.date} day={day} api={api} />
        ) : (
          <>
            <SheetTitle className="sr-only">Detalhe do dia</SheetTitle>
            <SheetDescription className="sr-only">Nenhum dia selecionado.</SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
