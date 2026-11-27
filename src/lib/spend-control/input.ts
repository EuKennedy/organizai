/**
 * Controle de Gastos — helpers de formulário compartilhados pela UI.
 * Puro (sem React), pra poder ser testado junto do engine.
 */

/**
 * Lê um valor em reais digitado à moda brasileira.
 *   "1500" → 1500 · "1.500" → 1500 · "1.500,50" → 1500.5 · "89,90" → 89.9
 *   "12.5" → 12.5 · "R$ 50" → 50
 * Devolve null se vazio/inválido. Nunca devolve negativo; arredonda em centavos.
 */
export function parseMoney(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (cleaned === "") return null;
  let normalized: string;
  if (cleaned.includes(",")) normalized = cleaned.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) normalized = cleaned.replace(/\./g, "");
  else normalized = cleaned;
  if (!/^\d*(\.\d*)?$/.test(normalized) || normalized === ".") return null;
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

/** Igual a parseMoney, mas devolve NaN quando inválido. */
export function parseMoneyOrNaN(raw: string): number {
  return parseMoney(raw) ?? Number.NaN;
}

/** Mensagem de um erro lançado pelas mutations do hook, com fallback amigável. */
export function errorMessage(err: unknown, fallback = "Não deu certo. Tenta de novo?"): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
