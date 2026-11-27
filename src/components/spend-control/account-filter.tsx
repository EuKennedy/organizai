import { CreditCard, Landmark, PenLine, Layers } from "lucide-react";
import type { AccountFilter } from "@/lib/spend-control/types";
import type { BankAccount } from "@/types";
import { cn } from "@/lib/utils";

function shortName(account: BankAccount): string {
  const name = account.name
    .replace(/INSTITUI[ÇC][ÃA]O DE PAGAMENTO S\.?A\.?/i, "")
    .replace(/\(.*?\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const nice = name.length > 0 ? name : account.name;
  const titled = nice === nice.toUpperCase() ? nice.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : nice;
  return titled.length > 20 ? `${titled.slice(0, 18)}…` : titled;
}

/**
 * Chips de contas: Todas · cada conta/cartão · Manuais. Seleção múltipla.
 * `null` = todas.
 */
export function AccountFilterBar({
  accounts,
  hasManual,
  value,
  onChange,
}: {
  accounts: BankAccount[];
  hasManual: boolean;
  value: AccountFilter | null;
  onChange: (next: AccountFilter | null) => void;
}) {
  if (accounts.length === 0) return null;

  const allIds = accounts.map((a) => a.id);
  const isSelected = (id: string) => value === null || value.accountIds.includes(id);
  const manualSelected = value === null || value.includeManual;

  const normalize = (ids: string[], manual: boolean): AccountFilter | null => {
    const everything = ids.length === allIds.length && (manual || !hasManual);
    if (everything) return null;
    return { accountIds: ids, includeManual: manual };
  };

  const toggleAccount = (id: string) => {
    // Vindo de "todas": clicar numa conta = ver só ela.
    if (value === null) return onChange({ accountIds: [id], includeManual: false });
    const ids = value.accountIds.includes(id) ? value.accountIds.filter((x) => x !== id) : [...value.accountIds, id];
    if (ids.length === 0 && !value.includeManual) return onChange(null);
    onChange(normalize(ids, value.includeManual));
  };

  const toggleManual = () => {
    if (value === null) return onChange({ accountIds: [], includeManual: true });
    const next = !value.includeManual;
    if (value.accountIds.length === 0 && !next) return onChange(null);
    onChange(normalize(value.accountIds, next));
  };

  const chip = (active: boolean) =>
    cn(
      "inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-xs font-medium transition-colors",
      active
        ? "border-[var(--sc-neon-glow)] bg-[var(--sc-neon-soft)] text-[var(--sc-neon-ink)]"
        : "border-[var(--sc-glass-border)] bg-transparent text-muted-foreground hover:text-foreground",
    );

  return (
    <div className="sc-scroll-x -mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filtrar por conta">
      <button type="button" className={chip(value === null)} aria-pressed={value === null} onClick={() => onChange(null)}>
        <Layers className="size-3.5" aria-hidden />
        Todas as contas
      </button>
      {accounts.map((a) => {
        const active = value !== null && isSelected(a.id);
        const Icon = a.type === "CREDIT" ? CreditCard : Landmark;
        return (
          <button key={a.id} type="button" className={chip(active)} aria-pressed={active} onClick={() => toggleAccount(a.id)}>
            <Icon className="size-3.5" aria-hidden />
            {shortName(a)}
            {a.number_last4 && <span className="opacity-60">··{a.number_last4}</span>}
          </button>
        );
      })}
      {hasManual && (
        <button
          type="button"
          className={chip(value !== null && manualSelected)}
          aria-pressed={value !== null && manualSelected}
          onClick={toggleManual}
        >
          <PenLine className="size-3.5" aria-hidden />
          Manuais
        </button>
      )}
    </div>
  );
}
