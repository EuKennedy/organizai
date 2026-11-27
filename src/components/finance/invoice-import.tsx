import { useMemo, useState, type ChangeEvent } from "react";
import { CreditCard, FileUp, Loader2, Lock, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useInvoiceImport, importExternalId } from "@/hooks/use-invoice-import";
import { categorizeDescription } from "@/lib/spend-control/import/categorize";
import { parseInvoice, summarizeParsed, type ParsedLine } from "@/lib/spend-control/import/parse";
import { extractPdfText, PdfPasswordError } from "@/lib/spend-control/import/pdf-text";
import { btnPrimarySm, btnSecondarySm, btnPrimary } from "@/lib/ui";
import { cn } from "@/lib/utils";
import type { BankAccount, Transaction } from "@/types";

function brl(n: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);
}

function shortDate(d: string): string {
  const [, m, day] = d.split("-");
  return `${day}/${m}`;
}

/** Próximo dia 10 (palpite pro vencimento). */
function defaultDue(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  if (!y || !m || !d) return today;
  const ny = d > 10 ? (m === 12 ? y + 1 : y) : y;
  const nm = d > 10 ? (m === 12 ? 1 : m + 1) : m;
  return `${ny}-${String(nm).padStart(2, "0")}-10`;
}

function todaySp(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

const KIND_LABEL: Record<ParsedLine["kind"], string> = {
  expense: "compra",
  credit: "estorno",
  payment: "pagamento",
};

// ---------------------------------------------------------------------------
// Painel de cartões importados (fica em "Contas e faturas")
// ---------------------------------------------------------------------------
export function ManualCardsPanel({
  accounts,
  transactions,
  onChanged,
}: {
  accounts: BankAccount[];
  transactions: Transaction[];
  onChanged: () => Promise<void>;
}) {
  const manual = accounts.filter((a) => a.manual);
  const [dialog, setDialog] = useState<{ accountId: string | null } | null>(null);
  const { deleteBatch, deleteManualCard } = useInvoiceImport();

  const batchesByAccount = useMemo(() => {
    const map = new Map<string, { batch: string; count: number; total: number; from: string; to: string }[]>();
    const acc = new Map<string, { batch: string; account: string; count: number; total: number; from: string; to: string }>();
    for (const t of transactions) {
      if (t.source !== "import" || !t.import_batch || !t.bank_account_id) continue;
      const cur = acc.get(t.import_batch) ?? { batch: t.import_batch, account: t.bank_account_id, count: 0, total: 0, from: t.date, to: t.date };
      cur.count += 1;
      if (!t.ignored) cur.total += t.type === "expense" ? Number(t.amount) : -Number(t.amount);
      if (t.date < cur.from) cur.from = t.date;
      if (t.date > cur.to) cur.to = t.date;
      acc.set(t.import_batch, cur);
    }
    for (const b of acc.values()) {
      const list = map.get(b.account) ?? [];
      list.push(b);
      map.set(b.account, list);
    }
    for (const list of map.values()) list.sort((a, b) => (a.to < b.to ? 1 : -1));
    return map;
  }, [transactions]);

  async function removeBatch(batch: string, count: number) {
    if (!window.confirm(`Apagar essa importação (${count} lançamentos)? Dá pra importar de novo depois.`)) return;
    try {
      await deleteBatch(batch);
      await onChanged();
      toast.success("Importação apagada");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao apagar");
    }
  }

  async function removeCard(card: BankAccount) {
    const purge = window.confirm(
      `Apagar o cartão "${card.name}"?\n\nOK = apaga também todos os lançamentos importados dele.\nCancelar = não apaga nada.`
    );
    if (!purge) return;
    try {
      await deleteManualCard(card.id, true);
      await onChanged();
      toast.success(`${card.name} apagado`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao apagar");
    }
  }

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Cartões sem Open Finance
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground/70">Brasilcard e outros: importe a fatura por arquivo.</p>
        </div>
        <button type="button" onClick={() => setDialog({ accountId: null })} className={cn(btnPrimarySm, "shrink-0")}>
          <FileUp className="h-3.5 w-3.5" />
          Importar fatura
        </button>
      </div>

      {manual.map((card) => {
        const batches = batchesByAccount.get(card.id) ?? [];
        return (
          <div key={card.id} className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <CreditCard className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold">
                  {card.name}
                  {card.number_last4 && <span className="font-normal text-muted-foreground"> ··{card.number_last4}</span>}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {card.bill_due_date
                    ? `Última fatura importada: ${brl(Number(card.balance ?? 0))} · vence ${shortDate(card.bill_due_date)}`
                    : "Nenhuma fatura importada ainda"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDialog({ accountId: card.id })}
                className={cn(btnSecondarySm, "shrink-0")}
                aria-label={`Importar fatura do ${card.name}`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Importar</span>
              </button>
              <button
                type="button"
                onClick={() => void removeCard(card)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
                aria-label={`Apagar cartão ${card.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {batches.length > 0 && (
              <ul className="mt-3 space-y-1">
                {batches.map((b) => (
                  <li key={b.batch} className="flex items-center gap-2 rounded-xl bg-muted/30 px-3 py-2 text-[12px]">
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {shortDate(b.from)} a {shortDate(b.to)} · {b.count} lançamentos
                    </span>
                    <span className="font-semibold tabular-nums">{brl(b.total)}</span>
                    <button
                      type="button"
                      onClick={() => void removeBatch(b.batch, b.count)}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-rose-500"
                      aria-label="Apagar essa importação"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}

      <InvoiceImportDialog
        open={dialog !== null}
        initialAccountId={dialog?.accountId ?? null}
        manualCards={manual}
        onOpenChange={(o) => !o && setDialog(null)}
        onDone={async () => {
          setDialog(null);
          await onChanged();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Diálogo de importação
// ---------------------------------------------------------------------------
function InvoiceImportDialog({
  open,
  initialAccountId,
  manualCards,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  initialAccountId: string | null;
  manualCards: BankAccount[];
  onOpenChange: (open: boolean) => void;
  onDone: () => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        {open && (
          <ImportFlow
            key={initialAccountId ?? "novo"}
            initialAccountId={initialAccountId ?? manualCards[0]?.id ?? null}
            manualCards={manualCards}
            onDone={onDone}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportFlow({
  initialAccountId,
  manualCards,
  onDone,
}: {
  initialAccountId: string | null;
  manualCards: BankAccount[];
  onDone: () => Promise<void>;
}) {
  const { createManualCard, existingIds, importLines } = useInvoiceImport();
  const [accountId, setAccountId] = useState<string | "new">(initialAccountId ?? "new");
  const [newName, setNewName] = useState("Brasilcard");
  const [newLast4, setNewLast4] = useState("");
  const [dueDate, setDueDate] = useState(() => defaultDue(todaySp()));
  const [mode, setMode] = useState<"file" | "paste">("file");
  const [pasted, setPasted] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pdfPassword, setPdfPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [lines, setLines] = useState<ParsedLine[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [duplicates, setDuplicates] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const chosen = selectedLines(lines, selected);
  const summary = summarizeParsed(chosen);

  async function read() {
    setBusy(true);
    try {
      let text = pasted;
      let hint: "ofx" | "csv" | "text" | undefined;
      if (mode === "file") {
        if (!file) throw new Error("Escolhe o arquivo da fatura.");
        const name = file.name.toLowerCase();
        if (name.endsWith(".pdf") || file.type === "application/pdf") {
          try {
            text = await extractPdfText(file, pdfPassword || undefined);
            setNeedsPassword(false);
          } catch (err) {
            if (err instanceof PdfPasswordError) {
              setNeedsPassword(true);
              throw new Error(err.wrong ? "Senha do PDF incorreta." : "Esse PDF tem senha. Digite a senha e leia de novo.");
            }
            throw err;
          }
          hint = "text";
        } else {
          text = await file.text();
          hint = name.endsWith(".ofx") ? "ofx" : name.endsWith(".csv") ? "csv" : undefined;
        }
      }
      if (!text.trim()) throw new Error("Nada pra ler.");
      const parsed = parseInvoice(text, { dueDate }, hint);
      if (parsed.length === 0) {
        throw new Error("Não achei lançamentos. Tente colar o texto da fatura (linhas com data, descrição e valor).");
      }
      let dup = new Set<string>();
      if (accountId !== "new") {
        const ids = await existingIds(accountId);
        dup = new Set(parsed.filter((l) => ids.has(importExternalId(accountId, l.fingerprint))).map((l) => l.fingerprint));
      }
      setDuplicates(dup);
      setLines(parsed);
      setSelected(new Set(parsed.filter((l) => !dup.has(l.fingerprint)).map((l) => l.fingerprint)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não deu pra ler a fatura");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (chosen.length === 0) return toast.error("Nenhum lançamento selecionado.");
    setBusy(true);
    try {
      const account =
        accountId === "new"
          ? await createManualCard({ name: newName, last4: newLast4 })
          : manualCards.find((c) => c.id === accountId);
      if (!account) throw new Error("Cartão não encontrado.");
      const { inserted } = await importLines(account, chosen, dueDate);
      toast.success(
        inserted > 0
          ? `${inserted} lançamento${inserted === 1 ? "" : "s"} importado${inserted === 1 ? "" : "s"} no ${account.name}.`
          : "Tudo já estava importado."
      );
      await onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao importar");
    } finally {
      setBusy(false);
    }
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    setFile(e.target.files?.[0] ?? null);
    setLines(null);
    setNeedsPassword(false);
    setPdfPassword("");
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Importar fatura</DialogTitle>
        <DialogDescription>
          PDF, CSV, OFX ou o texto copiado do app do cartão. Você confere tudo antes de gravar.
        </DialogDescription>
      </DialogHeader>

      {!lines ? (
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Cartão</p>
            <div className="flex flex-wrap gap-2">
              {manualCards.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setAccountId(c.id)}
                  className={cn(
                    "min-h-10 rounded-full border px-3.5 text-sm",
                    accountId === c.id ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground"
                  )}
                >
                  {c.name}
                  {c.number_last4 ? ` ··${c.number_last4}` : ""}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setAccountId("new")}
                className={cn(
                  "inline-flex min-h-10 items-center gap-1 rounded-full border px-3.5 text-sm",
                  accountId === "new" ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground"
                )}
              >
                <Plus className="h-3.5 w-3.5" /> Novo cartão
              </button>
            </div>
            {accountId === "new" && (
              <div className="mt-2 grid grid-cols-[1fr_7rem] gap-2">
                <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nome (ex.: Brasilcard)" aria-label="Nome do cartão" />
                <Input
                  value={newLast4}
                  onChange={(e) => setNewLast4(e.target.value)}
                  placeholder="Final"
                  inputMode="numeric"
                  maxLength={4}
                  aria-label="4 últimos dígitos (opcional)"
                />
              </div>
            )}
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-muted-foreground">Vencimento dessa fatura</span>
            <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <span className="mt-1 block text-[11px] text-muted-foreground">Usado pra saber o ano das compras "dd/mm".</span>
          </label>

          <div className="grid grid-cols-2 gap-2 rounded-2xl bg-muted/40 p-1">
            {(["file", "paste"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={cn(
                  "min-h-10 rounded-xl text-sm font-medium",
                  mode === m ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                {m === "file" ? "Arquivo" : "Colar texto"}
              </button>
            ))}
          </div>

          {mode === "file" ? (
            <div className="space-y-2">
              <label className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border p-4 text-center hover:bg-muted/30">
                <FileUp className="h-5 w-5 text-primary" />
                <span className="text-sm font-medium">{file ? file.name : "Escolher PDF, CSV ou OFX"}</span>
                <span className="text-[11px] text-muted-foreground">O arquivo é lido aqui no aparelho.</span>
                <input type="file" accept=".pdf,.csv,.ofx,.txt,application/pdf,text/csv" onChange={onFile} className="sr-only" />
              </label>
              {needsPassword && (
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <Input
                    type="password"
                    value={pdfPassword}
                    onChange={(e) => setPdfPassword(e.target.value)}
                    placeholder="Senha do PDF (muitas vezes, os primeiros dígitos do CPF)"
                    aria-label="Senha do PDF"
                    autoFocus
                  />
                </div>
              )}
            </div>
          ) : (
            <>
            <p className="text-[11px] text-muted-foreground">
              Sem arquivo? Tire print da fatura no app do cartão, abra o print, segure o dedo no texto, toque em
              "Selecionar tudo" e "Copiar", e cole aqui. Dá pra colar vários prints, um embaixo do outro.
            </p>
            <Textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              rows={8}
              placeholder={"Cole o texto da fatura. Funciona com:\n12/11 UBER *TRIP 23,90\nou do app do cartão:\nIFD*IFOOD\n23 NOV 2026 - 07:58:00\nR$ 5,95"}
              className="font-mono text-[13px]"
            />
            </>
          )}

          <button type="button" onClick={() => void read()} disabled={busy} className={cn(btnPrimary, "w-full")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {busy ? "Lendo…" : "Ler fatura"}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Compras" value={brl(summary.expenses)} />
            <Stat label="Estornos" value={brl(summary.credits)} />
            <Stat label="Fatura" value={brl(summary.total)} strong />
          </div>
          <div className="flex items-center justify-between text-[12px] text-muted-foreground">
            <span>
              {chosen.length} de {lines.length} selecionados
              {duplicates.size > 0 && ` · ${duplicates.size} já importados`}
            </span>
            <button
              type="button"
              className="font-medium text-primary"
              onClick={() =>
                setSelected(
                  selected.size === lines.length - duplicates.size
                    ? new Set()
                    : new Set(lines.filter((l) => !duplicates.has(l.fingerprint)).map((l) => l.fingerprint))
                )
              }
            >
              {selected.size === lines.length - duplicates.size ? "Desmarcar todos" : "Marcar todos"}
            </button>
          </div>
          <ul className="max-h-[45dvh] space-y-1 overflow-y-auto pr-1">
            {lines.map((l) => {
              const dup = duplicates.has(l.fingerprint);
              const on = selected.has(l.fingerprint);
              return (
                <li key={l.fingerprint}>
                  <label
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5",
                      on ? "bg-primary/8" : "hover:bg-muted/40",
                      dup && "opacity-50"
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={dup}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (next.has(l.fingerprint)) next.delete(l.fingerprint);
                          else next.add(l.fingerprint);
                          return next;
                        })
                      }
                      className="h-4 w-4 shrink-0 accent-[var(--primary)]"
                    />
                    <span className="w-11 shrink-0 text-[11px] tabular-nums text-muted-foreground">{shortDate(l.date)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{l.description}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {dup
                          ? "já importado"
                          : l.kind === "expense"
                            ? categorizeDescription(l.description)
                            : KIND_LABEL[l.kind]}
                        {l.installment ? ` · parcela ${l.installment}` : ""}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "shrink-0 text-[13px] font-semibold tabular-nums",
                        l.kind === "expense" ? "" : "text-emerald-500"
                      )}
                    >
                      {l.kind === "expense" ? "" : "−"}
                      {brl(l.amount)}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] text-muted-foreground">
            Pagamento da fatura entra fora dos totais (ele já sai da sua conta corrente). Estorno entra como crédito.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setLines(null)} className={cn(btnSecondarySm, "min-h-11 flex-1")}>
              Voltar
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy || chosen.length === 0}
              className={cn(btnPrimary, "min-h-11 flex-[2]")}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Importar {chosen.length}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function selectedLines(lines: ParsedLine[] | null, selected: Set<string>): ParsedLine[] {
  return (lines ?? []).filter((l) => selected.has(l.fingerprint));
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-xl bg-muted/40 px-2 py-2">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn("mt-0.5 truncate text-[13px] tabular-nums", strong ? "font-bold text-primary" : "font-semibold")}>{value}</p>
    </div>
  );
}
