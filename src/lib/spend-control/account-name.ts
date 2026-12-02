import type { BankAccount } from "@/types";

/** Nome curto da conta pra chips e avisos ("PICPAY INSTITUIÇÃO… (Conta)" → "Picpay"). */
export function shortName(account: Pick<BankAccount, "name">): string {
  const name = account.name
    .replace(/INSTITUI[ÇC][ÃA]O DE PAGAMENTO S\.?A\.?/i, "")
    .replace(/\(.*?\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const nice = name.length > 0 ? name : account.name;
  const titled = nice === nice.toUpperCase() ? nice.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : nice;
  const cap = titled.charAt(0).toUpperCase() + titled.slice(1);
  return cap.length > 20 ? `${cap.slice(0, 18)}…` : cap;
}
