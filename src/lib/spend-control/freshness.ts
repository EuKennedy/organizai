/**
 * "Dados até": até quando cada conta tem lançamento no painel.
 *
 * Os bancos mandam os gastos pelo Open Finance com 1–2 dias de atraso, e o
 * cartão importado por arquivo só anda quando alguém importa a fatura nova.
 * Sem mostrar isso, o painel parece parado. Puro e testável.
 */
import type { BankAccount, Transaction } from "@/types";

/** dias sem lançamento novo pra avisar (conta do banco / cartão importado) */
export const STALE_BANK_DAYS = 3;
export const STALE_MANUAL_DAYS = 5;

export interface AccountFreshness {
  id: string;
  name: string;
  type: string;
  manual: boolean;
  /** yyyy-mm-dd (horário de Brasília) do lançamento mais recente */
  lastDate: string | null;
  /** HH:MM do lançamento mais recente, quando o banco manda o horário */
  lastTime: string | null;
  /** dias desde o último lançamento (hoje − lastDate) */
  daysSince: number | null;
  status: "ok" | "stale" | "empty";
}

const SP_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function spDateTime(iso: string): { date: string; time: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(SP_PARTS.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export function buildFreshness(input: {
  accounts: BankAccount[];
  transactions: Transaction[];
  today: string;
}): AccountFreshness[] {
  const latest = new Map<string, { date: string; time: string | null }>();
  for (const tx of input.transactions) {
    const id = tx.bank_account_id;
    if (!id) continue;
    const date = typeof tx.date === "string" ? tx.date.slice(0, 10) : "";
    if (!date) continue;
    const at = typeof tx.occurred_at === "string" ? spDateTime(tx.occurred_at) : null;
    const candidate = at && at.date === date ? { date, time: at.time } : { date, time: null };
    const cur = latest.get(id);
    if (
      !cur ||
      candidate.date > cur.date ||
      (candidate.date === cur.date && (candidate.time ?? "") > (cur.time ?? ""))
    ) {
      latest.set(id, candidate);
    }
  }

  return input.accounts
    .filter((a) => a.hidden !== true)
    .map((a) => {
      const manual = a.manual === true;
      const last = latest.get(a.id) ?? null;
      const daysSince = last ? Math.max(daysBetween(last.date, input.today), 0) : null;
      const limit = manual ? STALE_MANUAL_DAYS : STALE_BANK_DAYS;
      const status: AccountFreshness["status"] =
        daysSince === null ? "empty" : daysSince >= limit ? "stale" : "ok";
      return {
        id: a.id,
        name: a.name,
        type: a.type,
        manual,
        lastDate: last?.date ?? null,
        lastTime: last?.time ?? null,
        daysSince,
        status,
      };
    });
}
