/**
 * Leitura de fatura de cartão a partir de arquivo ou texto colado.
 * Funções puras (sem React/Supabase/DOM) — testadas com Deno.
 *
 * Formatos:
 *   - OFX  (<STMTTRN> … DTPOSTED / TRNAMT / NAME / MEMO / FITID)
 *   - CSV  (separador ; ou , ou tab; cabeçalho opcional)
 *   - texto (linhas "dd/mm  DESCRIÇÃO  123,45" — do PDF ou colado do app)
 *
 * Convenção de saída: `amount` sempre positivo; `kind` diz se é compra
 * (expense), estorno/crédito (credit) ou pagamento da fatura (payment).
 */

export type ParsedKind = "expense" | "credit" | "payment";

export interface ParsedLine {
  /** yyyy-mm-dd */
  date: string;
  description: string;
  amount: number;
  kind: ParsedKind;
  /** "2/10" quando a linha é parcela */
  installment: string | null;
  /** "HH:MM" quando a fatura mostra o horário */
  time?: string | null;
  /** id estável pra não importar duas vezes */
  fingerprint: string;
}

export interface ParseOptions {
  /**
   * Vencimento da fatura (yyyy-mm-dd). Usado pra descobrir o ano das linhas
   * "dd/mm": mês maior que o do vencimento = ano anterior.
   */
  dueDate: string;
}

const PAYMENT_RE = /pagamento|pgto|pag\.? fatura|pagto|debito automatico|deb\.? aut/i;
const CREDIT_RE = /estorno|credito|crédito|reembolso|cancelamento|devolu|cashback|ajuste a credito/i;
const SKIP_RE =
  /^(total|subtotal|saldo|limite|valor (total|minimo|mínimo)|pagamento minimo|pagamento mínimo|encargos|juros|iof total|vencimento|fatura|resumo|lancamentos|lançamentos|data|descri|cart[aã]o principal|cart[aã]o adicional|pagar fatura)/i;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** "1.234,56" | "1234,56" | "1,234.56" | "-12,90" | "12,90-" | "R$ 12,90" → número (com sinal). */
export function parseBRLAmount(raw: string): number | null {
  let s = raw.trim().replace(/\s+/g, "").replace(/^R\$/i, "").replace(/R\$/i, "");
  let negative = false;
  if (/^-/.test(s) || /-$/.test(s) || /^\(.*\)$/.test(s)) negative = true;
  s = s.replace(/[()\-+]/g, "");
  if (!/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    // 1,234.56 (padrão americano) ou 1234.56
    s = s.replace(/,/g, "");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** dd/mm[/aa|aaaa] → yyyy-mm-dd, inferindo o ano pelo vencimento. */
export function resolveDate(day: number, month: number, year: number | null, dueDate: string): string | null {
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  let y = year;
  if (y !== null && y < 100) y += 2000;
  if (y === null) {
    const [dy, dm] = dueDate.split("-").map(Number);
    if (!dy || !dm) return null;
    y = month > dm ? dy - 1 : dy;
  }
  const last = new Date(Date.UTC(y, month, 0)).getUTCDate();
  if (day > last) return null;
  return `${y}-${pad2(month)}-${pad2(day)}`;
}

function cleanDescription(s: string): string {
  return s.replace(/\s+/g, " ").replace(/^[-–•*\s]+|[-–•*\s]+$/g, "").trim();
}

/** Tira "PARC 02/10", "02/10", "2 de 10" do fim da descrição e devolve como parcela. */
export function extractInstallment(description: string): { description: string; installment: string | null } {
  const patterns = [
    /\s*(?:parc(?:ela)?\.?\s*)(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\s*$/i,
    /\s+(\d{1,2})\/(\d{1,2})\s*$/,
    /\s*parc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/i,
  ];
  for (const re of patterns) {
    const m = description.match(re);
    if (m && m[1] && m[2]) {
      const n = Number(m[1]);
      const total = Number(m[2]);
      if (n >= 1 && total >= 2 && n <= total && total <= 48) {
        return { description: cleanDescription(description.replace(re, " ")), installment: `${n}/${total}` };
      }
    }
  }
  return { description, installment: null };
}

/** Hash curto e estável (FNV-1a 32 bits) pra servir de id de dedup. */
export function fingerprintOf(parts: Array<string | number | null>): string {
  let h = 0x811c9dc5;
  const s = parts.map((p) => String(p ?? "")).join("|").toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function classify(description: string, signedAmount: number): ParsedKind {
  if (PAYMENT_RE.test(description)) return "payment";
  if (signedAmount < 0 || CREDIT_RE.test(description)) return "credit";
  return "expense";
}

function finalize(lines: Array<Omit<ParsedLine, "fingerprint"> & { externalId?: string | null }>): ParsedLine[] {
  // Mesma compra repetida no mesmo dia (2 cafés de R$ 5): o índice entra no id.
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = [l.date, l.time ?? "", l.amount.toFixed(2), l.description, l.installment, l.kind].join("|");
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const fingerprint = l.externalId ? `ofx-${l.externalId}` : fingerprintOf([base, n]);
    return {
      date: l.date,
      description: l.description,
      amount: l.amount,
      kind: l.kind,
      installment: l.installment,
      time: l.time ?? null,
      fingerprint,
    };
  });
}

// ---------------------------------------------------------------------------
// Texto (PDF ou colado)
// ---------------------------------------------------------------------------
const DATE_START = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/;
// valor no fim: "123,45" "1.234,56" "-12,90" "12,90-" "R$ 12,90" "12,90 C"
const AMOUNT_END = /(-?\s*R?\$?\s*-?\d{1,3}(?:\.\d{3})*,\d{2}\s*-?|-?\s*R?\$?\s*\d+,\d{2}\s*-?)\s*([CD])?\s*$/i;

export function parseInvoiceText(text: string, options: ParseOptions): ParsedLine[] {
  const out: Array<Omit<ParsedLine, "fingerprint">> = [];
  const rawLines = text.split(/\r?\n/).map((l) => l.replace(/\u00a0/g, " ").trim()).filter(Boolean);

  for (const line of rawLines) {
    const d = line.match(DATE_START);
    if (!d) continue;
    const rest = line.slice(d[0].length).trim();
    const a = rest.match(AMOUNT_END);
    if (!a || a.index === undefined) continue;
    let signed = parseBRLAmount(a[1] ?? "");
    if (signed === null || signed === 0) continue;
    if ((a[2] ?? "").toUpperCase() === "C") signed = -Math.abs(signed);

    let description = cleanDescription(rest.slice(0, a.index));
    // datas extras no meio (ex.: "12/11 13/11 LOJA") somem da descrição
    description = cleanDescription(description.replace(/^(\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\s+)+/, ""));
    if (!description || SKIP_RE.test(description)) continue;

    const date = resolveDate(Number(d[1]), Number(d[2]), d[3] ? Number(d[3]) : null, options.dueDate);
    if (!date) continue;

    const inst = extractInstallment(description);
    out.push({
      date,
      description: inst.description,
      amount: Math.round(Math.abs(signed) * 100) / 100,
      kind: classify(inst.description, signed),
      installment: inst.installment,
    });
  }
  return finalize(out);
}

// ---------------------------------------------------------------------------
// Texto em blocos (app do cartão / "Texto ao Vivo" do iPhone num print):
//   IFD*IFOOD
//   23 NOV 2026 - 07:58:00
//   R$ 5,95
// ---------------------------------------------------------------------------
const MONTHS: Record<string, number> = {
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
  feb: 2, apr: 4, may: 5, aug: 8, sep: 9, oct: 10, dec: 12,
};
const NAMED_DATE = /\b(\d{1,2})\s*(?:de\s+)?(jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|out|oct|nov|dez|dec)[a-zç.]*\s*(?:de\s+)?(\d{4})?(?:\s*[-–,às]*\s*(\d{1,2}):(\d{2})(?::\d{2})?)?/i;
const AMOUNT_ANY = /(-?\s*R\$\s*-?\d{1,3}(?:\.\d{3})*,\d{2}|-?\d{1,3}(?:\.\d{3})*,\d{2})/;

export function parseInvoiceBlocks(text: string, options: ParseOptions): ParsedLine[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\u00a0/g, " ").trim()).filter(Boolean);
  type Draft = { date: string; time: string | null; description: string; signed: number | null };
  const drafts: Draft[] = [];
  let buffer: string[] = [];
  let pendingAmount: number | null = null;

  const takeAmount = (line: string): { rest: string; amount: number | null } => {
    const m = line.match(AMOUNT_ANY);
    if (!m || m.index === undefined) return { rest: line, amount: null };
    const amount = parseBRLAmount(m[1] ?? "");
    return { rest: cleanDescription(line.slice(0, m.index) + " " + line.slice(m.index + m[0].length)), amount };
  };

  for (const line of lines) {
    const named = line.match(NAMED_DATE);
    if (named && named.index !== undefined) {
      const month = MONTHS[(named[2] ?? "").toLowerCase().slice(0, 3)];
      const date = month ? resolveDate(Number(named[1]), month, named[3] ? Number(named[3]) : null, options.dueDate) : null;
      if (date) {
        // texto antes da data na mesma linha também é descrição
        const before = cleanDescription(line.slice(0, named.index));
        const after = line.slice(named.index + named[0].length);
        if (before) buffer.push(before);
        let amount = pendingAmount;
        const descParts: string[] = [];
        for (const part of buffer) {
          const t = takeAmount(part);
          if (t.amount !== null && amount === null) amount = t.amount;
          if (t.rest) descParts.push(t.rest);
        }
        const tail = takeAmount(after);
        if (tail.amount !== null && amount === null) amount = tail.amount;
        const time = named[4] && named[5] ? `${pad2(Number(named[4]))}:${named[5]}` : null;
        drafts.push({ date, time, description: cleanDescription(descParts.join(" ")), signed: amount });
        buffer = [];
        pendingAmount = null;
        continue;
      }
    }
    const t = takeAmount(line);
    const last = drafts[drafts.length - 1];
    if (t.amount !== null && !t.rest) {
      // linha só com valor: completa o último lançamento ou guarda pro próximo
      if (last && last.signed === null) last.signed = t.amount;
      else pendingAmount = t.amount;
      continue;
    }
    if (SKIP_RE.test(line)) continue;
    // lixo de print: hora da barra de status ("16:43"), bateria ("91"), "agora"
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(line) || /^\d{1,3}%?$/.test(line) || /^agora$/i.test(line)) continue;
    buffer.push(line);
  }

  const out: Array<Omit<ParsedLine, "fingerprint">> = [];
  for (const d of drafts) {
    if (d.signed === null || d.signed === 0 || !d.description || SKIP_RE.test(d.description)) continue;
    const inst = extractInstallment(d.description);
    out.push({
      date: d.date,
      time: d.time,
      description: inst.description,
      amount: Math.round(Math.abs(d.signed) * 100) / 100,
      kind: classify(inst.description, d.signed),
      installment: inst.installment,
    });
  }
  return finalize(out);
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
function splitCsvLine(line: string, sep: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === sep && !quoted) {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function normalizeHeader(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

export function parseInvoiceCsv(text: string, options: ParseOptions): ParsedLine[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const first = lines[0] ?? "";
  const sep = [";", "\t", ","].map((s) => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0]?.s ?? ";";

  const header = splitCsvLine(first, sep).map(normalizeHeader);
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  let iDate = find(/^data|date|dt/);
  let iDesc = find(/descri|estabelecimento|historico|lancamento|loja|title|name|memo/);
  let iAmount = find(/^valor|amount|value|preco|r\$/);
  const iInst = find(/parcela|installment/);
  const hasHeader = iDate >= 0 && iAmount >= 0;
  const body = hasHeader ? lines.slice(1) : lines;

  const out: Array<Omit<ParsedLine, "fingerprint">> = [];
  for (const raw of body) {
    const cells = splitCsvLine(raw, sep);
    if (!hasHeader) {
      // sem cabeçalho: 1ª célula com data, última com valor, maior texto = descrição
      iDate = cells.findIndex((c) => DATE_START.test(c) || /^\d{4}-\d{2}-\d{2}/.test(c));
      iAmount = cells.length - 1 - [...cells].reverse().findIndex((c) => parseBRLAmount(c) !== null);
      iDesc = cells.reduce((best, c, i) => (i !== iDate && i !== iAmount && c.length > (cells[best]?.length ?? 0) ? i : best), 0);
    }
    const dateCell = cells[iDate] ?? "";
    let date: string | null = null;
    const iso = dateCell.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) date = resolveDate(Number(iso[3]), Number(iso[2]), Number(iso[1]), options.dueDate);
    else {
      const d = dateCell.match(DATE_START);
      if (d) date = resolveDate(Number(d[1]), Number(d[2]), d[3] ? Number(d[3]) : null, options.dueDate);
    }
    const signed = parseBRLAmount(cells[iAmount] ?? "");
    let description = cleanDescription(cells[iDesc] ?? "");
    if (!date || signed === null || signed === 0 || !description || SKIP_RE.test(description)) continue;

    let installment: string | null = null;
    const instCell = iInst >= 0 ? (cells[iInst] ?? "") : "";
    const im = instCell.match(/(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/);
    if (im) installment = `${Number(im[1])}/${Number(im[2])}`;
    else {
      const inst = extractInstallment(description);
      description = inst.description;
      installment = inst.installment;
    }
    out.push({
      date,
      description,
      amount: Math.round(Math.abs(signed) * 100) / 100,
      kind: classify(description, signed),
      installment,
    });
  }
  return finalize(out);
}

// ---------------------------------------------------------------------------
// OFX
// ---------------------------------------------------------------------------
function ofxTag(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
  return m && m[1] !== undefined ? m[1].trim() : null;
}

export function parseInvoiceOfx(text: string, options: ParseOptions): ParsedLine[] {
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  const out: Array<Omit<ParsedLine, "fingerprint"> & { externalId?: string | null }> = [];
  for (const block of blocks) {
    const dt = ofxTag(block, "DTPOSTED") ?? ofxTag(block, "DTUSER");
    const amt = ofxTag(block, "TRNAMT");
    if (!dt || !amt) continue;
    const m = dt.match(/^(\d{4})(\d{2})(\d{2})/);
    if (!m) continue;
    const date = resolveDate(Number(m[3]), Number(m[2]), Number(m[1]), options.dueDate);
    const raw = Number(amt.replace(",", "."));
    if (!date || !Number.isFinite(raw) || raw === 0) continue;
    const name = ofxTag(block, "NAME") ?? "";
    const memo = ofxTag(block, "MEMO") ?? "";
    let description = cleanDescription(name && memo && !memo.includes(name) ? `${name} ${memo}` : name || memo);
    if (!description) continue;
    const inst = extractInstallment(description);
    description = inst.description;
    // OFX de cartão: compra vem negativa (saída), pagamento/estorno positivo
    const signedAsInvoice = -raw;
    out.push({
      date,
      description,
      amount: Math.round(Math.abs(raw) * 100) / 100,
      kind: classify(description, signedAsInvoice),
      installment: inst.installment,
      externalId: ofxTag(block, "FITID"),
    });
  }
  return finalize(out);
}

/** Decide o leitor pelo conteúdo. */
export function parseInvoice(text: string, options: ParseOptions, hint?: "ofx" | "csv" | "text"): ParsedLine[] {
  const kind = hint ?? (/<OFX>|<STMTTRN>/i.test(text) ? "ofx" : /[;\t]/.test(text.split(/\r?\n/)[0] ?? "") ? "csv" : "text");
  if (kind === "ofx") return parseInvoiceOfx(text, options);
  if (kind === "csv") {
    const rows = parseInvoiceCsv(text, options);
    if (rows.length > 0) return rows;
  }
  // Texto: tenta "dd/mm DESCRIÇÃO VALOR" e o formato em blocos do app; fica com o que achou mais.
  const byLine = parseInvoiceText(text, options);
  const byBlock = parseInvoiceBlocks(text, options);
  return byBlock.length > byLine.length ? byBlock : byLine;
}

export function summarizeParsed(lines: ParsedLine[]): { expenses: number; credits: number; payments: number; total: number } {
  let expenses = 0;
  let credits = 0;
  let payments = 0;
  for (const l of lines) {
    if (l.kind === "expense") expenses += l.amount;
    else if (l.kind === "credit") credits += l.amount;
    else payments += l.amount;
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return { expenses: r(expenses), credits: r(credits), payments: r(payments), total: r(expenses - credits) };
}
