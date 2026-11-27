/**
 * Períodos do Controle de Gastos: atalhos (este mês, últimos 30 dias, ciclo
 * da fatura…), navegação ‹ › e leitura/escrita na URL. Funções puras.
 */
import { monthRange } from "./engine";
import type { AccountFilter, SpendRange } from "./types";

const pad2 = (n: number) => String(n).padStart(2, "0");

function split(date: string): [number, number, number] {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return [y ?? 0, m ?? 1, d ?? 1];
}

export function addDays(date: string, delta: number): string {
  const [y, m, d] = split(date);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = split(`${month.slice(0, 7)}-01`);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${pad2((total % 12) + 1)}`;
}

export function rangeDays(range: SpendRange): number {
  const [y1, m1, d1] = split(range.from);
  const [y2, m2, d2] = split(range.to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

export function isDate(value: string | null | undefined): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function isFullMonthRange(range: SpendRange): boolean {
  const full = monthRange(range.from.slice(0, 7));
  return full.from === range.from && full.to === range.to;
}

/** ‹ › : mês cheio anda de mês em mês; outros períodos andam o próprio tamanho. */
export function shiftRange(range: SpendRange, direction: -1 | 1): SpendRange {
  if (isFullMonthRange(range)) return monthRange(addMonths(range.from, direction));
  const len = rangeDays(range);
  return { from: addDays(range.from, direction * len), to: addDays(range.to, direction * len) };
}

export interface PeriodPreset {
  key: string;
  label: string;
  range: SpendRange;
}

/**
 * Atalhos do seletor. `closingDate` (yyyy-mm-dd) = fechamento da fatura aberta
 * de algum cartão: vira o atalho "Ciclo da fatura" (dia seguinte ao fechamento
 * anterior até o fechamento).
 */
export function periodPresets(today: string, closingDate?: string | null): PeriodPreset[] {
  const month = today.slice(0, 7);
  const list: PeriodPreset[] = [
    { key: "this-month", label: "Este mês", range: monthRange(month) },
    { key: "last-month", label: "Mês passado", range: monthRange(addMonths(month, -1)) },
    { key: "last-7", label: "Últimos 7 dias", range: { from: addDays(today, -6), to: today } },
    { key: "last-30", label: "Últimos 30 dias", range: { from: addDays(today, -29), to: today } },
  ];
  if (isDate(closingDate)) {
    const prevClosing = `${addMonths(closingDate, -1)}-${closingDate.slice(8, 10)}`;
    list.push({ key: "card-cycle", label: "Ciclo da fatura", range: { from: addDays(prevClosing, 1), to: closingDate } });
  }
  list.push(
    { key: "next-month", label: "Mês que vem", range: monthRange(addMonths(month, 1)) },
    { key: "this-year", label: "Este ano", range: { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` } },
  );
  return list;
}

export function sameRange(a: SpendRange, b: SpendRange): boolean {
  return a.from === b.from && a.to === b.to;
}

// ---------------------------------------------------------------------------
// URL
// ---------------------------------------------------------------------------
export const FROM_PARAM = "de";
export const TO_PARAM = "ate";
export const LEGACY_MONTH_PARAM = "mes";
export const ACCOUNTS_PARAM = "contas";
const MANUAL_KEY = "manual";

/** Lê o período da URL (de/ate, ou o antigo ?mes=). Padrão: mês atual. */
export function readRange(params: URLSearchParams, today: string): SpendRange {
  const from = params.get(FROM_PARAM);
  const to = params.get(TO_PARAM);
  if (isDate(from) && isDate(to)) return from <= to ? { from, to } : { from: to, to: from };
  const month = params.get(LEGACY_MONTH_PARAM);
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return monthRange(month);
  return monthRange(today.slice(0, 7));
}

export function writeRange(params: URLSearchParams, range: SpendRange, today: string): URLSearchParams {
  const p = new URLSearchParams(params);
  p.delete(LEGACY_MONTH_PARAM);
  if (sameRange(range, monthRange(today.slice(0, 7)))) {
    p.delete(FROM_PARAM);
    p.delete(TO_PARAM);
  } else {
    p.set(FROM_PARAM, range.from);
    p.set(TO_PARAM, range.to);
  }
  return p;
}

/** null = todas as contas. */
export function readAccounts(params: URLSearchParams): AccountFilter | null {
  const raw = params.get(ACCOUNTS_PARAM);
  if (!raw) return null;
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return { accountIds: parts.filter((x) => x !== MANUAL_KEY), includeManual: parts.includes(MANUAL_KEY) };
}

export function writeAccounts(params: URLSearchParams, filter: AccountFilter | null): URLSearchParams {
  const p = new URLSearchParams(params);
  if (!filter) p.delete(ACCOUNTS_PARAM);
  else p.set(ACCOUNTS_PARAM, [...filter.accountIds, ...(filter.includeManual ? [MANUAL_KEY] : [])].join(","));
  return p;
}
