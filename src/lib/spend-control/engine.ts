/**
 * Controle de Gastos — engine de cálculo.
 *
 * TypeScript PURO: sem React, sem Supabase, sem date-fns, sem alias "@/".
 * Roda igual no browser e no Deno (tests/spend-control/engine_test.ts).
 *
 * Datas: tudo é string local "yyyy-mm-dd" (ou "yyyy-mm" pra mês). A única
 * matemática de data usa Date.UTC — nunca `new Date("yyyy-mm-dd")` em fuso
 * local. Timestamps (date_ideas.date_time, goal_deposits.created_at) são
 * convertidos pro dia de America/Sao_Paulo via Intl.DateTimeFormat.
 *
 * As regras de negócio estão no cabeçalho de ./types.ts.
 */
import type { BankAccount, DateIdea, Transaction } from "../../types";
import type {
  BudgetGauge,
  CardBill,
  AccountFilter,
  CardInvoice,
  SpendRange,
  DayReview,
  DayStatus,
  DaySummary,
  GroupSlice,
  LeisurePlan,
  MonthSummary,
  SpendGroup,
  SpendGroupMeta,
  SpendInput,
  SpendMonth,
  SpendSettings,
  SpendTx,
} from "./types";

// ---------------------------------------------------------------------------
// Números
// ---------------------------------------------------------------------------

/** Converte qualquer coisa (number, string do PostgREST, null) em número finito. */
function num(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** Igual a `num`, mas preserva null/undefined/vazio como null. */
function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Arredonda pra centavos. */
function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round((n + Number.EPSILON) * 100) / 100;
  return r === 0 ? 0 : r; // evita -0
}

/** Arredonda razões (share/pct) em 4 casas. */
function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 10000) / 10000;
  return r === 0 ? 0 : r;
}

// ---------------------------------------------------------------------------
// Datas
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "2026-11-05..." → [2026, 11, 5] (0 quando inválido). */
function splitDate(date: string): [number, number, number] {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const d = Number(date.slice(8, 10));
  return [Number.isFinite(y) ? y : 0, Number.isFinite(m) ? m : 0, Number.isFinite(d) ? d : 0];
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
}

function isMonthString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value);
}

/** 0=domingo … 6=sábado. */
function weekdayOf(date: string): number {
  const [y, m, d] = splitDate(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function addDays(date: string, delta: number): string {
  const [y, m, d] = splitDate(date);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Soma `delta` meses mantendo o dia (limitado ao fim do mês). */
function addMonthsKeepDay(date: string, delta: number): string {
  const [y, m, d] = splitDate(date);
  const total = y * 12 + (m - 1) + delta;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${pad2(nm)}-${pad2(Math.min(d, last))}`;
}

/** Fechamento ≈ 7 dias antes do vencimento (padrão de quase todo cartão no Brasil). */
const CLOSING_DAYS_BEFORE_DUE = 7;

function daysInMonth(month: string): number {
  const [y, m] = splitDate(`${month}-01`);
  if (y === 0 || m === 0) return 0;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function previousMonth(month: string): string {
  const [y, m] = splitDate(`${month}-01`);
  return m <= 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
}

let saoPauloFormatter: Intl.DateTimeFormat | null = null;

/**
 * Dia local (America/Sao_Paulo) de um timestamp ISO.
 * "2026-11-08T02:00:00Z" → "2026-11-07" (23h de sábado em SP).
 * Strings só-data ("yyyy-mm-dd") passam direto. Inválido → null.
 */
function saoPauloDay(iso: string | null | undefined): string | null {
  if (typeof iso !== "string" || iso.length === 0) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  if (saoPauloFormatter === null) {
    saoPauloFormatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  let y = "";
  let m = "";
  let d = "";
  for (const part of saoPauloFormatter.formatToParts(new Date(ms))) {
    if (part.type === "year") y = part.value;
    else if (part.type === "month") m = part.value;
    else if (part.type === "day") d = part.value;
  }
  if (!y || !m || !d) return null;
  return `${y.padStart(4, "0")}-${m}-${d}`;
}

// ---------------------------------------------------------------------------
// Formatação
// ---------------------------------------------------------------------------

const BRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const BRL_INT = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const ONE_DECIMAL = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const NBSP = String.fromCharCode(160);

/** "R$ 1.234,56" (com o espaço não-quebrável padrão do Intl). */
export function formatBRL(n: number): string {
  return BRL.format(round2(num(n)));
}

/**
 * Versão curta pra eixos/cards: "R$ 850", "R$ 1,2 mil", "R$ 3,4 mi".
 * Abaixo de mil mostra o valor inteiro, sem centavos.
 */
export function formatBRLCompact(n: number): string {
  const value = num(n);
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 999_950) return `${sign}R$${NBSP}${ONE_DECIMAL.format(abs / 1_000_000)}${NBSP}mi`;
  if (abs >= 1000) return `${sign}R$${NBSP}${ONE_DECIMAL.format(abs / 1000)}${NBSP}mil`;
  return BRL_INT.format(Math.round(abs) === 0 ? 0 : Math.round(value));
}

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

/** "2026-11" → "novembro de 2026". */
export function monthLabel(month: string): string {
  const [y, m] = splitDate(`${month.slice(0, 7)}-01`);
  const name = MONTH_NAMES[m - 1];
  if (name === undefined || y === 0) return month;
  return `${name} de ${y}`;
}

const WEEKDAY_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"] as const;

/** 0=domingo → "dom" … 6 → "sáb". */
export function weekdayShort(weekday: number): string {
  const idx = ((Math.trunc(num(weekday)) % 7) + 7) % 7;
  return WEEKDAY_SHORT[idx] ?? "";
}

/** "2026-11-27" → 27. */
export function dayOfMonth(date: string): number {
  return splitDate(date)[2];
}

// ---------------------------------------------------------------------------
// Grupos
// ---------------------------------------------------------------------------

export const SPEND_GROUPS: Record<SpendGroup, SpendGroupMeta> = {
  delivery: { group: "delivery", label: "Delivery", emoji: "🛵", hue: 25 },
  ride: { group: "ride", label: "Uber e 99", emoji: "🚕", hue: 265 },
  silly: { group: "silly", label: "Lanchinhos e doces", emoji: "🍬", hue: 340 },
  eating_out: { group: "eating_out", label: "Comer fora", emoji: "🍽️", hue: 55 },
  market: { group: "market", label: "Mercado", emoji: "🛒", hue: 145 },
  subscriptions: { group: "subscriptions", label: "Assinaturas", emoji: "📺", hue: 295 },
  shopping: { group: "shopping", label: "Compras", emoji: "🛍️", hue: 320 },
  leisure: { group: "leisure", label: "Lazer", emoji: "🎉", hue: 195 },
  transport: { group: "transport", label: "Transporte", emoji: "⛽", hue: 230 },
  health: { group: "health", label: "Saúde", emoji: "💊", hue: 170 },
  home: { group: "home", label: "Casa", emoji: "🏠", hue: 90 },
  travel: { group: "travel", label: "Viagem", emoji: "✈️", hue: 210 },
  education: { group: "education", label: "Educação", emoji: "📚", hue: 245 },
  fees: { group: "fees", label: "Taxas e juros", emoji: "🧾", hue: 10 },
  transfers: { group: "transfers", label: "Transferências", emoji: "🔁", hue: 120 },
  other: { group: "other", label: "Outros", emoji: "📦", hue: 280 },
};

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------

/** minúsculas, sem acento, espaços colapsados (mantém `*`, usado em "UBER *TRIP"). */
function normalize(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Delivery vem ANTES de corrida: "Uber Eats" e "99Food" são delivery.
const RE_DELIVERY =
  /ifood|\bi food\b|(^|[^a-z])ifd([^a-z]|$)|99 ?\*? ?food|rappi|ze ?delivery|aiq ?fome|uber ?\*? ?eats|delivery|tele ?entrega|\bdaki\b|james ?delivery|pedidos ?ya/;

const RE_UBER_ONE = /uber ?\*? ?one\b/;

// "99" sozinho só vale quando é o nome todo, vem seguido de "*" ou de um
// produto de corrida — pra não confundir com "Loja 99" ou "R$ 99".
const RE_RIDE =
  /\buber(?!aba|landia)|(^|[^a-z0-9.,])99 ?(app|pop|taxi|moto|tecnologia|ride|corrida|\*)|^(pag\*|pg \*|mp \*)?99$|\bcabify\b|\bin ?drive(r)?\b|lady ?driver|\btaxi\b|blablacar|\bwaze carpool\b/;

// Besteiras "de carteirinha": conveniência, doce, sorvete, tabacaria, vending,
// lanchinho de quiosque, energético.
const RE_SILLY =
  /conveniencia|\bconv\b|\bam ?pm\b|br mania|select shell|shell select|\boxxo\b|bomboniere|\bdoceria\b|\bdoces?\b|chocolate|cacau show|kopenhagen|brigadeir|sorvete|gelat(o|eria)|\bacai\b|\bmilk ?shake\b|\bbacio\b|tabacaria|\btabaco\b|\bcharutaria\b|vending|\bmaquina de (snack|cafe)|\blanch(e|es|inho|inhos)\b|\bsnacks?\b|quiosque|pipoca|energetico|red ?bull|\bmonster energy\b|\bchurros\b|\bpastel(aria)?\b|\bsalgad(o|os|inho|inhos|eria)\b|\bguloseima|\bbalas?\b/;

const RE_SUBSCRIPTIONS =
  /netflix|spotify|disney ?(\+|plus)|\bhbo\b|\bmax\.com|prime ?video|amazon ?prime|amazonprime|globo ?play|paramount|apple\.com\/bill|apple ?(tv|music|one)|icloud|youtube ?(premium|music)|google ?(one|storage|play)|deezer|crunchyroll|\btwitch\b|chatgpt|openai|anthropic|claude\.ai|\bcursor\b|github|notion|canva|adobe|microsoft ?365|office ?365|dropbox|\bfigma\b|playstation ?(plus|network)|xbox ?game ?pass|game ?pass|nintendo ?online|\bkindle unlimited|audible|\bassinatura|mensalidade app|\bvivo\b|\bclaro\b|\btim\b|\boi fibra\b/;

const RE_MARKET =
  /super ?mercado|supermerc|\bmercado\b(?! ?(livre|pago))|\bmercad(inho|ao)\b|\bmerc\b|hiper ?mercado|atacad(ao|ista|o)|assai|carrefour|pao de acucar|\bextra\b|\bsams club|sam's club|\bbig\b|\bdia %|\bdia supermerc|zaffari|angeloni|condor|muffato|guanabara|mundial|prezunic|savegnago|\btenda\b|\bbh supermerc|supernosso|verdemar|hortifruti|horti ?fruti|sacolao|quitanda|acougue|\bpeixaria\b|\bemporio\b|\bfeira\b|st marche|oba hortifruti|natural da terra/;

const RE_EATING_OUT =
  /restaurante|\brest\b|\bbar\b|\bboteco\b|\bbotequim\b|\bpub\b|padaria|\bpanificadora\b|\bpadoca\b|cafeteria|\bcafe\b|\bcoffee\b|starbucks|pizzaria|\bpizza\b|hamburg|\bburger\b|burguer|mc ?donald|\bmcd\b|\bbk\b|burger king|\bbobs\b|\bbob's\b|subway|\bkfc\b|popeyes|\bhabib|giraffas|outback|madero|coco bambu|\bsushi\b|temaki|japones|churrascaria|\bgrill\b|lanchonete|\bcantina\b|\bbistro\b|\btrattoria\b|\bespetinho|\bchopp?\b|cervejaria|\badega\b|\bgastro|\balmoco\b|\bjantar\b|\bself ?service\b|marmit/;

const RE_TRANSPORT =
  /\bposto\b|combustivel|gasolina|\betanol\b|\bdiesel\b|ipiranga|\bshell\b|petrobras|\bbr distribuidora|\bale combust|estacionamento|\bestac\b|\bestapar\b|\bparking\b|zona azul|pedagio|sem ?parar|conectcar|\bveloe\b|move mais|\bmetro\b|\bcptm\b|\bsptrans\b|bilhete unico|\btop\b bilhete|\bonibus\b|\brodoviaria\b|\bbrt\b|\bvlt\b|\bbike (itau|sampa|rio)|\btembici\b|\bpatinete\b|\boficina\b|\bmecanic|auto ?pecas|\blava ?(jato|rapido|car)|\bipva\b|\bdetran\b|licenciamento/;

const RE_LEISURE =
  /cinema|cinemark|cinepolis|\bkinoplex\b|\buci\b|ingresso|sympla|eventim|ticketmaster|tickets for fun|\bshow\b|teatro|\bmuseu\b|\bparque\b|boliche|\bkaraoke\b|\bbalada\b|\bnight ?club|\bfesta\b|\bsteam\b|steamgames|playstation|\bpsn\b|\bxbox\b|nintendo|epic games|riot games|\bjogo(s)?\b|\bgames?\b|escape room|\bfliperama\b|\barcade\b|\bpaintball\b|\bkart\b/;

const RE_HEALTH =
  /farmacia|drogaria|\bdroga(sil| raia|ria)\b|\bdrogasil\b|\braia\b|pague menos|\bpacheco\b|panvel|\bnissei\b|ultrafarma|hospital|clinica|laborator|\bexame(s)?\b|consulta|dentista|odonto|psicolog|terapia|\bmedic|unimed|\bamil\b|sulamerica saude|hapvida|\bnotre ?dame\b|academia|smart ?fit|\bbio ?ritmo\b|bluefit|gympass|wellhub|total ?pass|\bpilates\b|\bcrossfit\b|\botica\b/;

const RE_HOME =
  /aluguel|condominio|\biptu\b|\benel\b|\bcpfl\b|\bcemig\b|\blight\b|\bcopel\b|\bcelesc\b|\bneoenergia\b|\benergisa\b|\bequatorial\b|energia eletrica|conta de luz|\bsabesp\b|\bcopasa\b|\bsanepar\b|\bcedae\b|conta de agua|\bcomgas\b|\bnaturgy\b|\bgas\b|ultragaz|liquigas|internet|banda larga|\bfibra\b|\bnet claro\b|leroy|telhanorte|\bc&c\b|tok ?&? ?stok|\bmobly\b|\betna\b|madeira ?madeira|\bdiarista\b|\bfaxina\b|quinto ?andar|imobiliaria/;

const RE_TRAVEL =
  /airbnb|booking|\bhotel\b|\bhostel\b|\bpousada\b|\bresort\b|decolar|\b123 ?milhas\b|maxmilhas|\blatam\b|\bgol linhas|\bgol\b aereas|\bazul linhas|\bazul\b aereas|passagem aerea|\bcia aerea|\baeroporto\b|\bcvc\b|hurb|\btrivago\b|expedia|localiza|\bmovida\b|\bunidas\b|rent a car|aluguel de carro|\bclickbus\b|buser/;

const RE_EDUCATION =
  /\bescola\b|colegio|faculdade|universidade|\bcurso(s)?\b|udemy|alura|coursera|\bhotmart\b|duolingo|\brocketseat\b|\bmatricula\b|mensalidade escolar|livraria|\blivro(s)?\b|\bkindle\b|papelaria|\bcultura inglesa\b|\bwizard\b|\bccaa\b|\bfisk\b/;

const RE_FEES =
  /\btarifa\b|\banuidade\b|\biof\b|\bjuros\b|\bmulta\b|\bencargo|\btaxa\b|\bimposto\b|\bdarf\b|\bdas mei\b|\bseguro\b|cesta de servicos|pacote de servicos|\bmora\b/;

const RE_TRANSFERS =
  /\bpix\b|\bted\b|\bdoc\b|transferencia|\btransf\b|pagamento de fatura|pagto fatura|pgto fatura|\baplicacao\b|\bresgate\b|\bcdb\b|\bpoupanca\b|tesouro direto|\binvestimento|corretora|\bxp invest|\brico invest|nu ?invest|\bsaque\b/;

const RE_SHOPPING =
  /amazon|mercado ?livre|mercadolivre|\bmeli\b|mercado ?pago|shopee|aliexpress|\bshein\b|magalu|magazine luiza|americanas|casas bahia|ponto frio|\bkabum\b|fast ?shop|\brenner\b|\briachuelo\b|\bc&a\b|\bzara\b|\bnike\b|adidas|centauro|netshoes|\bdafiti\b|decathlon|o boticario|boticario|\bnatura\b|sephora|\bshopping\b|\bloja\b|\blojas\b|\bstore\b|petz|cobasi|pet ?shop/;

/** Categoria do app → grupo (fallback quando nenhuma palavra-chave bate). */
const CATEGORY_GROUP: Record<string, SpendGroup> = {
  alimentacao: "eating_out",
  transporte: "transport",
  moradia: "home",
  lazer: "leisure",
  saude: "health",
  educacao: "education",
  compras: "shopping",
  viagem: "travel",
  assinaturas: "subscriptions",
  servicos: "other",
  taxas: "fees",
  transferencias: "transfers",
  investimentos: "transfers",
  salario: "other",
  outros: "other",
};

/** Categorias vagas: a palavra-chave refina mesmo quando o casal editou na mão. */
const VAGUE_CATEGORIES = new Set(["alimentacao", "transporte", "compras", "servicos", "outros", ""]);

/**
 * Categorias específicas vindas do banco ou do casal: valem mais que palavra-chave
 * solta (aluguel não vira lazer, farmácia não vira besteira). Transferências ficam
 * de fora de propósito: muito Pix é compra em loja e a palavra-chave refina.
 */
const STRONG_CATEGORIES = new Set([
  "moradia",
  "lazer",
  "saude",
  "educacao",
  "viagem",
  "assinaturas",
  "taxas",
  "investimentos",
  "salario",
]);

/** Regras por palavra-chave, na ordem de prioridade (depois de delivery/corrida/besteira). */
const KEYWORD_RULES: readonly (readonly [RegExp, SpendGroup])[] = [
  [RE_SUBSCRIPTIONS, "subscriptions"],
  [RE_MARKET, "market"],
  [RE_EATING_OUT, "eating_out"],
  [RE_HEALTH, "health"],
  [RE_TRANSPORT, "transport"],
  [RE_TRAVEL, "travel"],
  [RE_LEISURE, "leisure"],
  [RE_EDUCATION, "education"],
  [RE_HOME, "home"],
  [RE_FEES, "fees"],
  [RE_TRANSFERS, "transfers"],
  [RE_SHOPPING, "shopping"],
];

/** Categoria bruta do banco (Pluggy, em inglês ou português) → grupo. */
const RAW_CATEGORY_RULES: readonly (readonly [RegExp, SpendGroup])[] = [
  [/food delivery|delivery/, "delivery"],
  [/ride-?hailing|taxi/, "ride"],
  [/grocer|supermarket|supermercado|mercado/, "market"],
  [/eating out|restaurant|restaurante|\bbars?\b|cafe|food and drink|alimentacao/, "eating_out"],
  [/streaming|digital service|subscription|assinatura|telecom|mobile|internet/, "subscriptions"],
  [/gas station|fuel|parking|toll|public transport|combustivel|estacionamento|pedagio|automotive|transport/, "transport"],
  [/pharmacy|health|hospital|dentist|gym|wellness|farmacia|saude/, "health"],
  [/entertainment|leisure|cinema|ticket|gaming|lazer|gambling|lottery/, "leisure"],
  [/travel|airport|airline|accomodation|accommodation|hotel|mileage|viagem/, "travel"],
  [/education|school|university|bookstore|educacao/, "education"],
  [/\brent\b|housing|utilities|electricity|water|houseware|moradia/, "home"],
  [/\btax(es)?\b|\bfees?\b|interest|insurance|tarifa|imposto|juros/, "fees"],
  [/transfer|investment|loan|credit card payment|same person|pix|ted/, "transfers"],
  [/shopping|clothing|electronics|online shopping|compras|\bpets?\b/, "shopping"],
];

function categoryKey(category: string | null | undefined): string {
  return normalize(category).replace(/[^a-z]/g, "");
}

/**
 * Classifica um lançamento num grupo do painel.
 *
 * Ordem:
 *  1. Marcas de delivery (iFood, IFD*, 99Food, Rappi, Zé Delivery, aiqfome,
 *     Uber Eats, "delivery") — sempre ganham.
 *  2. Corridas (Uber, UBER *TRIP, 99app/99pop/99*, Cabify, inDrive) — sempre
 *     ganham ("Uber One" é assinatura).
 *  3. Se o casal editou a categoria na mão (`user_edited`) e ela é específica
 *     (ex.: Lazer, Saude), respeita a categoria.
 *  4. Besteiras de carteirinha (conveniência, doceria, sorveteria, tabacaria,
 *     vending, lanche…) → "silly" — exceto quando o casal marcou `silly=false`.
 *  5. Demais palavras-chave (mercado, restaurante, assinatura, combustível…).
 *  6. Categoria bruta do banco (`raw_category`), quando a do app é vaga.
 *  7. Fallback pela categoria do app.
 *
 * Marcar `silly=true` na mão NÃO muda o grupo (um iFood continua "delivery");
 * só liga o `isSilly`.
 */
export function classifyTransaction(tx: Transaction): SpendGroup {
  const text = normalize(`${tx.merchant ?? ""} ${tx.description ?? ""}`);
  const cat = categoryKey(tx.category);
  const byCategory: SpendGroup = CATEGORY_GROUP[cat] ?? "other";

  if (text.length > 0) {
    if (RE_DELIVERY.test(text)) return "delivery";
    if (RE_UBER_ONE.test(text)) return "subscriptions";
    if (RE_RIDE.test(text)) return "ride";
  }

  if (STRONG_CATEGORIES.has(cat)) return byCategory;

  if (tx.user_edited === true && !VAGUE_CATEGORIES.has(cat) && CATEGORY_GROUP[cat] !== undefined) {
    return byCategory;
  }

  if (text.length > 0) {
    if (tx.silly !== false && RE_SILLY.test(text)) return "silly";
    for (const [re, group] of KEYWORD_RULES) {
      if (re.test(text)) return group;
    }
  }

  if (VAGUE_CATEGORIES.has(cat) || CATEGORY_GROUP[cat] === undefined) {
    const raw = normalize(tx.raw_category);
    if (raw.length > 0) {
      for (const [re, group] of RAW_CATEGORY_RULES) {
        if (re.test(raw)) return group;
      }
    }
  }

  return byCategory;
}

/** Teto de valor pra uma compra pequena "de impulso" virar besteira. */
const SILLY_IMPULSE_MAX = 20;

/** Grupos que nunca viram besteira pela heurística. */
const NEVER_SILLY_GROUPS: ReadonlySet<SpendGroup> = new Set<SpendGroup>([
  "home",
  "health",
  "education",
  "fees",
  "transfers",
]);

/**
 * É besteira?
 *
 *  - Receita e lançamento `ignored` nunca são besteira.
 *  - `tx.silly === true/false` (decisão manual) sempre ganha.
 *  - Automático (`silly` null/undefined):
 *      a) grupo "silly" (conveniência, doce, chocolate, sorvete, bomboniere,
 *         doceria, tabacaria, vending, lanche/quiosque, energético) → sim;
 *      b) compra pequena de impulso: despesa de até R$ 20 em "eating_out"
 *         (café, salgado, cervejinha avulsa) → sim;
 *      c) casa, saúde, educação, taxas e transferências → nunca.
 */
export function detectSilly(tx: Transaction, group: SpendGroup): boolean {
  if (tx.type !== "expense") return false;
  if (tx.ignored === true) return false;
  if (tx.silly === true) return true;
  if (tx.silly === false) return false;
  if (NEVER_SILLY_GROUPS.has(group)) return false;
  if (group === "silly") return true;
  const amount = Math.abs(num(tx.amount));
  return group === "eating_out" && amount > 0 && amount <= SILLY_IMPULSE_MAX;
}

// ---------------------------------------------------------------------------
// Enriquecimento
// ---------------------------------------------------------------------------

type AccountsLookup = ReadonlyMap<string, BankAccount> | Readonly<Record<string, BankAccount | undefined>>;

function lookupAccount(accounts: AccountsLookup, id: string | null | undefined): BankAccount | undefined {
  if (typeof id !== "string" || id.length === 0) return undefined;
  if (accounts instanceof Map) return (accounts as ReadonlyMap<string, BankAccount>).get(id);
  const record = accounts as Readonly<Record<string, BankAccount | undefined>>;
  return Object.prototype.hasOwnProperty.call(record, id) ? record[id] : undefined;
}

function excludedSet(settings: SpendSettings): Set<string> {
  const list = Array.isArray(settings.daily_limit_excluded_categories) ? settings.daily_limit_excluded_categories : [];
  return new Set(list.map((c) => categoryKey(c)));
}

function enrichWith(tx: Transaction, accounts: AccountsLookup, excluded: ReadonlySet<string>): SpendTx {
  const account = lookupAccount(accounts, tx.bank_account_id);
  const group = classifyTransaction(tx);
  const counts = tx.ignored !== true && account?.hidden !== true;
  const countsInDailyLimit =
    counts && tx.type === "expense" && tx.relationship !== true && !excluded.has(categoryKey(tx.category));
  const merchant = typeof tx.merchant === "string" ? tx.merchant.trim() : "";
  const description = typeof tx.description === "string" ? tx.description.trim() : "";
  return {
    ...tx,
    amount: round2(Math.abs(num(tx.amount))),
    date: typeof tx.date === "string" ? tx.date.slice(0, 10) : "",
    group,
    isSilly: counts && detectSilly(tx, group),
    counts,
    countsInDailyLimit,
    label: merchant || description || tx.category || "Lançamento",
  };
}

/**
 * Enriquece um lançamento: grupo, besteira, se conta nos totais e no limite
 * diário, rótulo. Também normaliza `amount` (número positivo, em centavos
 * arredondados) e `date` (yyyy-mm-dd).
 *
 * `accountsById` aceita Map ou objeto simples indexado por id.
 */
export function enrichTransaction(tx: Transaction, accountsById: AccountsLookup, settings: SpendSettings): SpendTx {
  return enrichWith(tx, accountsById, excludedSet(settings));
}

// ---------------------------------------------------------------------------
// Resumo do mês
// ---------------------------------------------------------------------------

function byNewest(a: SpendTx, b: SpendTx): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  const ca = a.created_at ?? "";
  const cb = b.created_at ?? "";
  if (ca !== cb) return ca < cb ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function byAmountDesc(a: SpendTx, b: SpendTx): number {
  if (a.amount !== b.amount) return b.amount - a.amount;
  return byNewest(a, b);
}

function gauge(spent: number, budget: number): BudgetGauge {
  const s = round2(spent);
  const b = round2(Math.max(budget, 0));
  return { spent: s, budget: b, remaining: round2(b - s), pct: b > 0 ? round4(s / b) : 0 };
}

function hasText(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function isCountedExpense(tx: SpendTx): boolean {
  return tx.counts && tx.type === "expense";
}

interface Prepared {
  all: SpendTx[];
  accountsById: Map<string, BankAccount>;
  /** dates feitos, por dia local de São Paulo */
  datesByDay: Map<string, DateIdea[]>;
  reviewsByDay: Map<string, DayReview>;
  limitWeekdays: Set<number>;
  dailyLimit: number;
  /** dias com delivery liberado; null = regra desligada */
  deliveryDays: Set<number> | null;
}

function prepare(input: SpendInput): Prepared {
  const accountsById = new Map<string, BankAccount>();
  for (const acc of input.accounts ?? []) accountsById.set(acc.id, acc);

  const excluded = excludedSet(input.settings);
  const all: SpendTx[] = [];
  for (const tx of input.transactions ?? []) {
    if (!isDateString(tx.date)) continue;
    all.push(enrichWith(tx, accountsById, excluded));
  }

  const datesByDay = new Map<string, DateIdea[]>();
  for (const d of input.dates ?? []) {
    if (d.status !== "done") continue;
    // Date feito sem data/hora marcada: usa quando foi marcado como feito
    // (mesmo fallback da tela de Dates).
    const day = saoPauloDay(d.date_time ?? d.updated_at);
    if (day === null) continue;
    const list = datesByDay.get(day);
    if (list) list.push(d);
    else datesByDay.set(day, [d]);
  }

  const reviewsByDay = new Map<string, DayReview>();
  for (const r of input.reviews ?? []) {
    if (isDateString(r.date)) reviewsByDay.set(r.date.slice(0, 10), r);
  }

  const weekdays = Array.isArray(input.settings.limit_weekdays) ? input.settings.limit_weekdays : [];
  const limitWeekdays = new Set<number>(weekdays.map((w) => num(w)));
  const dailyLimit = round2(Math.max(num(input.settings.weekday_daily_limit), 0));
  const deliveryList = Array.isArray(input.settings.delivery_allowed_weekdays)
    ? input.settings.delivery_allowed_weekdays.map((w) => num(w)).filter((w) => w >= 0 && w <= 6)
    : [];
  const deliveryDays = deliveryList.length > 0 ? new Set<number>(deliveryList) : null;

  return { all, accountsById, datesByDay, reviewsByDay, limitWeekdays, dailyLimit, deliveryDays };
}

function dateCost(d: DateIdea): number {
  return Math.max(num(d.actual_cost), 0);
}

function buildDay(date: string, txs: SpendTx[], prep: Prepared, today: string): DaySummary {
  const weekday = weekdayOf(date);
  const isLimitDay = prep.limitWeekdays.has(weekday);
  const dates = prep.datesByDay.get(date) ?? [];
  const review = prep.reviewsByDay.get(date) ?? null;

  let total = 0;
  let income = 0;
  let personal = 0;
  let relationshipTx = 0;
  let silly = 0;
  let delivery = 0;
  let ride = 0;
  for (const tx of txs) {
    if (!tx.counts) continue;
    if (tx.type === "income") {
      income += tx.amount;
      continue;
    }
    total += tx.amount;
    if (tx.countsInDailyLimit) personal += tx.amount;
    if (tx.relationship === true) relationshipTx += tx.amount;
    if (tx.isSilly) silly += tx.amount;
    if (tx.group === "delivery") delivery += tx.amount;
    if (tx.group === "ride") ride += tx.amount;
  }
  total = round2(total);
  personal = round2(personal);
  relationshipTx = round2(relationshipTx);
  let datesCost = 0;
  for (const d of dates) datesCost += dateCost(d);
  datesCost = round2(datesCost);

  const limit = isLimitDay ? prep.dailyLimit : 0;
  const over = isLimitDay && personal > limit ? round2(personal - limit) : 0;
  const deliveryBreak = prep.deliveryDays !== null && !prep.deliveryDays.has(weekday) ? round2(delivery) : 0;

  let status: DayStatus;
  if (date > today) status = "future";
  else if (total === 0 && datesCost === 0) status = "empty";
  else if (!isLimitDay) status = "free";
  else if (over > 0) status = hasText(review?.justification) ? "justified" : "over";
  else status = "ok";

  return {
    date,
    weekday,
    isLimitDay,
    status,
    total,
    income: round2(income),
    personal,
    limit,
    over,
    relationshipTx,
    datesCost,
    relationship: Math.max(relationshipTx, datesCost),
    silly: round2(silly),
    delivery: round2(delivery),
    deliveryBreak,
    ride: round2(ride),
    transactions: [...txs].sort(byNewest),
    dates,
    review,
  };
}

/**
 * Sequência (streak): dias de limite seguidos dentro do teto, andando de
 * `from` pra trás.
 *   - dias que não são de limite (fim de semana) são pulados, não quebram;
 *   - dia "ok" ou sem gasto ("empty") conta +1;
 *   - dia estourado quebra a sequência — justificado ou não (a justificativa
 *     tira o alerta, mas o teto foi furado);
 *   - para no primeiro dia com qualquer registro (lançamento ou date), pra
 *     não contar o "passado vazio" de antes de começar a usar o painel.
 * Atravessa a virada do mês.
 */
function computeStreak(prep: Prepared, personalByDay: Map<string, number>, from: string, earliest: string | null): number {
  if (earliest === null || from < earliest) return 0;
  let streak = 0;
  let cursor = from;
  for (let i = 0; i < 400 && cursor >= earliest; i++) {
    if (prep.limitWeekdays.has(weekdayOf(cursor))) {
      const personal = round2(personalByDay.get(cursor) ?? 0);
      if (personal > prep.dailyLimit) break;
      streak++;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

/** Pedido de delivery que conta (despesa, não ignorado). */
function isCountedDelivery(tx: SpendTx): boolean {
  return isCountedExpense(tx) && tx.group === "delivery";
}

/**
 * Dias fora da regra do delivery seguidos sem pedido, de `from` pra trás.
 * Dias liberados (fim de semana) são pulados. Para no primeiro lançamento
 * registrado. Atravessa a virada do mês.
 */
function computeDeliveryStreak(
  prep: Prepared,
  breakDays: ReadonlySet<string>,
  from: string,
  earliest: string | null,
): number {
  if (prep.deliveryDays === null || earliest === null || from < earliest) return 0;
  let streak = 0;
  let cursor = from;
  for (let i = 0; i < 400 && cursor >= earliest; i++) {
    if (!prep.deliveryDays.has(weekdayOf(cursor))) {
      if (breakDays.has(cursor)) break;
      streak++;
    }
    cursor = addDays(cursor, -1);
  }
  return streak;
}

function merchantKey(label: string): string {
  return normalize(label).replace(/[^a-z0-9]+/g, " ").trim();
}

function buildGroups(expenses: SpendTx[], totalExpense: number): GroupSlice[] {
  interface Acc {
    total: number;
    count: number;
    merchants: Map<string, { name: string; total: number; count: number }>;
  }
  const map = new Map<SpendGroup, Acc>();
  for (const tx of expenses) {
    let acc = map.get(tx.group);
    if (!acc) {
      acc = { total: 0, count: 0, merchants: new Map() };
      map.set(tx.group, acc);
    }
    acc.total += tx.amount;
    acc.count++;
    const key = merchantKey(tx.label) || tx.label;
    const m = acc.merchants.get(key);
    if (m) {
      m.total += tx.amount;
      m.count++;
    } else {
      acc.merchants.set(key, { name: tx.label, total: tx.amount, count: 1 });
    }
  }
  const slices: GroupSlice[] = [];
  for (const [group, acc] of map) {
    const meta = SPEND_GROUPS[group];
    const merchants = [...acc.merchants.values()]
      .map((m) => ({ name: m.name, total: round2(m.total), count: m.count }))
      .sort((a, b) => b.total - a.total || b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5);
    const total = round2(acc.total);
    slices.push({
      group,
      label: meta.label,
      emoji: meta.emoji,
      hue: meta.hue,
      total,
      count: acc.count,
      share: totalExpense > 0 ? round4(total / totalExpense) : 0,
      merchants,
    });
  }
  return slices.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
}

function findMonthRow(months: SpendMonth[] | undefined, month: string): SpendMonth | null {
  for (const row of months ?? []) {
    if (typeof row.month === "string" && row.month.slice(0, 7) === month) return row;
  }
  return null;
}

function buildInvoices(input: SpendInput, prep: Prepared, from: string, to: string): CardInvoice[] {
  const invoices: CardInvoice[] = [];
  for (const account of input.accounts ?? []) {
    if (account.type !== "CREDIT" || account.hidden === true) continue;

    const accountTx = prep.all.filter((tx) => tx.bank_account_id === account.id && isCountedExpense(tx));
    const monthTx = accountTx.filter((tx) => tx.date >= from && tx.date <= to);

    const historyMap = new Map<string, number>();
    for (const tx of accountTx) {
      const key = tx.date.slice(0, 7);
      historyMap.set(key, (historyMap.get(key) ?? 0) + tx.amount);
    }
    const history = [...historyMap.entries()]
      .map(([m, total]) => ({ month: m, total: round2(total) }))
      .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));

    const bills: CardBill[] = (input.bills ?? [])
      .filter((b) => b.bank_account_id === account.id)
      .map((b) => ({
        ...b,
        total_amount: round2(num(b.total_amount)),
        minimum_payment: b.minimum_payment === null || b.minimum_payment === undefined ? null : round2(num(b.minimum_payment)),
      }))
      .sort((a, b) => (a.due_date < b.due_date ? 1 : a.due_date > b.due_date ? -1 : 0));

    // Fatura aberta = o que ainda não foi faturado (Open Finance marca como
    // PENDING tudo que está no ciclo aberto, inclusive a parcela do mês).
    // Pagamento de fatura e afins (ignored) ficam fora; estorno abate.
    const allCardTx = prep.all.filter((tx) => tx.bank_account_id === account.id);
    const openItems = allCardTx
      .filter((tx) => tx.status === "pending" && !tx.ignored)
      .sort(byNewest);
    let open = 0;
    for (const tx of openItems) open += tx.type === "expense" ? tx.amount : -tx.amount;
    const committedBalance = round2(num(account.balance));
    // Sem nenhum lançamento em aberto (banco que não marca pendente, ou cartão
    // recém-conectado): cai no número do banco.
    const currentBalance = openItems.length > 0 ? round2(Math.max(open, 0)) : committedBalance;

    // Vencimento: o do banco costuma ficar parado no da última fatura fechada;
    // empurra mês a mês até chegar em hoje ou depois.
    let dueDate: string | null = isDateString(account.bill_due_date) ? account.bill_due_date.slice(0, 10) : null;
    const latestBill = bills[0]?.due_date;
    if (latestBill && isDateString(latestBill) && (!dueDate || latestBill > dueDate)) dueDate = latestBill.slice(0, 10);
    const today = isDateString(input.today) ? input.today.slice(0, 10) : "";
    if (dueDate && today) {
      for (let i = 0; i < 24 && addDays(dueDate, -CLOSING_DAYS_BEFORE_DUE) < today; i++) {
        dueDate = addMonthsKeepDay(dueDate, 1);
      }
    }
    const closingDate = dueDate ? addDays(dueDate, -CLOSING_DAYS_BEFORE_DUE) : null;

    const limitRaw = numOrNull(account.credit_limit);
    const availableRaw = numOrNull(account.available_credit_limit);
    const creditLimit = limitRaw === null ? null : round2(limitRaw);
    const availableLimit = availableRaw === null ? null : round2(availableRaw);
    let usedPct: number | null = null;
    if (creditLimit !== null && creditLimit > 0) {
      const used = availableLimit !== null ? creditLimit - availableLimit : committedBalance;
      usedPct = round4(Math.max(used, 0) / creditLimit);
    }

    let monthSpend = 0;
    for (const tx of monthTx) monthSpend += tx.amount;

    invoices.push({
      account,
      currentBalance,
      committedBalance,
      openItems,
      dueDate,
      closingDate,
      creditLimit,
      availableLimit,
      usedPct,
      monthSpend: round2(monthSpend),
      monthCount: monthTx.length,
      bills,
      history,
      topPurchases: [...monthTx].sort(byAmountDesc).slice(0, 5),
      installments: monthTx.filter((tx) => hasText(tx.installment)).sort(byNewest),
    });
  }
  return invoices.sort((a, b) => b.currentBalance - a.currentBalance || a.account.name.localeCompare(b.account.name));
}

/**
 * Monta o painel inteiro de um mês ("yyyy-mm").
 *
 * Decisões que a UI precisa conhecer:
 *  - `days` tem TODOS os dias do mês (inclusive futuros, com status "future").
 *  - `daily.limitDays` conta só os dias de limite que já chegaram (<= hoje), e
 *    `daysOk + daysOver + daysJustified === limitDays` (dia de limite sem
 *    gasto conta como ok).
 *  - `daily.avgPersonal` = gasto pessoal médio nesses dias de limite.
 *  - `cumulative` vai só até hoje no mês corrente (mês passado: mês inteiro;
 *    mês futuro: vazio) — pra linha do gráfico não ficar reta no futuro.
 *  - `previous.deltaPct` é FRAÇÃO (0.25 = +25%), igual a `pct`/`share`.
 *  - `transactions` inclui os lançamentos que não contam (`counts=false`),
 *    pra o extrato poder mostrá-los apagados.
 */
/** Período do mês inteiro: dia 1 ao último dia. */
export function monthRange(month: string): SpendRange {
  const key = isMonthString(month) ? month : String(month ?? "").slice(0, 7);
  const total = daysInMonth(key);
  return { from: `${key}-01`, to: `${key}-${pad2(Math.max(total, 1))}` };
}

const SHORT_MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "novembro de 2026" (mês cheio) ou "04 nov – 03 dez" / "04 nov 2026 – 03 jan 2027". */
export function rangeLabel(range: SpendRange): string {
  const { from, to } = range;
  const full = monthRange(from.slice(0, 7));
  if (full.from === from && full.to === to) return monthLabel(from.slice(0, 7));
  const fmt = (d: string, withYear: boolean) => {
    const [y, m, day] = splitDate(d);
    return `${pad2(day)} ${SHORT_MONTHS[m - 1] ?? ""}${withYear ? ` ${y}` : ""}`;
  };
  if (from === to) return fmt(from, true);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${fmt(from, !sameYear)} – ${fmt(to, !sameYear)}`;
}

/** Conta quantos dias tem o período (inclusivo). */
function rangeLength(from: string, to: string): number {
  const [y1, m1, d1] = splitDate(from);
  const [y2, m2, d2] = splitDate(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000) + 1;
}

/** Deixa só os lançamentos/contas/faturas das contas escolhidas. */
export function filterInputByAccounts(input: SpendInput, filter: AccountFilter | null | undefined): SpendInput {
  if (!filter) return input;
  const ids = new Set(filter.accountIds);
  return {
    ...input,
    transactions: (input.transactions ?? []).filter((tx) =>
      tx.bank_account_id ? ids.has(tx.bank_account_id) : filter.includeManual
    ),
    accounts: (input.accounts ?? []).filter((a) => ids.has(a.id)),
    bills: (input.bills ?? []).filter((b) => ids.has(b.bank_account_id)),
  };
}

/**
 * Orçamento mensal proporcional ao período: cada mês tocado entra com a
 * fração de dias dele que cai no período. Mês cheio = orçamento do mês.
 */
function proratedBudget(
  months: SpendMonth[] | undefined,
  from: string,
  to: string,
  pick: (row: SpendMonth | null) => number
): number {
  let total = 0;
  let cursor = from.slice(0, 7);
  for (let i = 0; i < 40 && `${cursor}-01` <= to; i++) {
    const r = monthRange(cursor);
    const start = r.from > from ? r.from : from;
    const end = r.to < to ? r.to : to;
    if (start <= end) {
      total += pick(findMonthRow(months, cursor)) * (rangeLength(start, end) / daysInMonth(cursor));
    }
    const [y, m] = splitDate(`${cursor}-01`);
    cursor = m >= 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
  }
  return round2(total);
}

export function buildMonthSummary(input: SpendInput, month: string): MonthSummary {
  return buildSummary(input, { range: monthRange(month) });
}

const MAX_RANGE_DAYS = 400;

/**
 * Resumo de um período qualquer (de/até), opcionalmente só de algumas contas.
 * Mesmas regras do mês; orçamentos mensais entram proporcionais aos dias.
 */
export function buildSummary(
  rawInput: SpendInput,
  options: { range: SpendRange; accounts?: AccountFilter | null }
): MonthSummary {
  const input = filterInputByAccounts(rawInput, options.accounts);
  let from = isDateString(options.range.from) ? options.range.from.slice(0, 10) : monthRange(rawInput.today.slice(0, 7)).from;
  let to = isDateString(options.range.to) ? options.range.to.slice(0, 10) : from;
  if (to < from) [from, to] = [to, from];
  if (rangeLength(from, to) > MAX_RANGE_DAYS) to = addDays(from, MAX_RANGE_DAYS - 1);
  const monthKey = from.slice(0, 7);
  const fullMonth = monthRange(monthKey);
  const isFullMonth = fullMonth.from === from && fullMonth.to === to;
  const totalDays = rangeLength(from, to);
  const prevTo = addDays(from, -1);
  const prevFrom = isFullMonth ? monthRange(previousMonth(monthKey)).from : addDays(from, -totalDays);

  const today = isDateString(input.today) ? input.today.slice(0, 10) : "";
  const prep = prepare(input);

  // --- lançamentos do período, por dia -------------------------------------
  const monthTx: SpendTx[] = [];
  const txByDay = new Map<string, SpendTx[]>();
  const personalByDay = new Map<string, number>();
  let earliest: string | null = null;
  let previousExpense = 0;

  for (const tx of prep.all) {
    if (earliest === null || tx.date < earliest) earliest = tx.date;
    if (tx.countsInDailyLimit) personalByDay.set(tx.date, (personalByDay.get(tx.date) ?? 0) + tx.amount);
    if (tx.date >= from && tx.date <= to) {
      monthTx.push(tx);
      const list = txByDay.get(tx.date);
      if (list) list.push(tx);
      else txByDay.set(tx.date, [tx]);
    } else if (tx.date >= prevFrom && tx.date <= prevTo && isCountedExpense(tx)) {
      previousExpense += tx.amount;
    }
  }
  // `earliest` = primeiro lançamento registrado. Dates não contam: sem nenhum
  // lançamento, não existe "sequência dentro do limite" pra mostrar.
  monthTx.sort(byNewest);

  // --- dias ----------------------------------------------------------------
  const days: DaySummary[] = [];
  for (let i = 0, date = from; i < totalDays; i++, date = addDays(date, 1)) {
    days.push(buildDay(date, txByDay.get(date) ?? [], prep, today));
  }
  const todaySummary = days.find((d) => d.date === today) ?? null;

  // --- totais --------------------------------------------------------------
  // Entradas = só o que caiu em conta (Pix, salário…). Crédito no cartão é
  // estorno: abate a despesa em vez de virar "receita".
  const accountType = new Map((input.accounts ?? []).map((a) => [a.id, a.type]));
  let income = 0;
  let expense = 0;
  let refunds = 0;
  const expenses: SpendTx[] = [];
  for (const tx of monthTx) {
    if (!tx.counts) continue;
    if (tx.type === "income") {
      if (tx.bank_account_id && accountType.get(tx.bank_account_id) === "CREDIT") refunds += tx.amount;
      else income += tx.amount;
    } else {
      expense += tx.amount;
      expenses.push(tx);
    }
  }
  income = round2(income);
  refunds = round2(refunds);
  expense = round2(Math.max(expense - refunds, 0));

  // Dinheiro na conta agora: saldo das contas (não cartão), não escondidas.
  const cashAccounts = (input.accounts ?? [])
    .filter((a) => a.type === "BANK" && a.hidden !== true && a.balance !== null && a.balance !== undefined)
    .map((a) => ({ id: a.id, name: a.name, balance: round2(num(a.balance)) }));
  const cash = { total: round2(cashAccounts.reduce((s, a) => s + a.balance, 0)), accounts: cashAccounts };

  const monthRow = findMonthRow(input.months, monthKey);
  // "Guardei X" na mão só vale quando o período é o mês inteiro.
  const savedOverride = isFullMonth && monthRow ? numOrNull(monthRow.saved_override) : null;
  // Guardado é só o que o dono informa (padrão 0). Receitas − despesas não é
  // "guardado" de verdade (o salário entra, mas nem tudo sobra).
  const saved = round2(savedOverride !== null ? Math.max(savedOverride, 0) : 0);

  let allocated = 0;
  for (const dep of input.goalDeposits ?? []) {
    const day = saoPauloDay(dep.created_at);
    if (day !== null && day >= from && day <= to) allocated += num(dep.amount);
  }
  allocated = round2(Math.max(allocated, 0));

  // --- limite diário -------------------------------------------------------
  let limitDays = 0;
  let daysOk = 0;
  let daysOver = 0;
  let daysJustified = 0;
  let personalSum = 0;
  let totalOver = 0;
  const pending: DaySummary[] = [];
  for (const day of days) {
    if (!day.isLimitDay || day.status === "future") continue;
    // Antes do primeiro lançamento não há o que medir (não conta como "ok").
    if (earliest === null || day.date < earliest) continue;
    limitDays++;
    personalSum += day.personal;
    if (day.status === "over") {
      daysOver++;
      totalOver += day.over;
      pending.push(day);
    } else if (day.status === "justified") {
      daysJustified++;
      totalOver += day.over;
    } else {
      daysOk++;
    }
  }

  let streak = 0;
  if (today !== "" && totalDays > 0 && from <= today) {
    streak = computeStreak(prep, personalByDay, to < today ? to : today, earliest);
  }

  // --- regra do delivery ---------------------------------------------------
  const deliveryBreaks: SpendTx[] = [];
  let deliveryBreakTotal = 0;
  let deliveryAllowedCount = 0;
  let deliveryAllowedTotal = 0;
  let deliveryStreak = 0;
  if (prep.deliveryDays !== null) {
    for (const tx of monthTx) {
      if (!isCountedDelivery(tx)) continue;
      if (prep.deliveryDays.has(weekdayOf(tx.date))) {
        deliveryAllowedCount++;
        deliveryAllowedTotal += tx.amount;
      } else {
        deliveryBreaks.push(tx);
        deliveryBreakTotal += tx.amount;
      }
    }
    if (today !== "" && totalDays > 0 && from <= today) {
      const breakDays = new Set<string>();
      for (const tx of prep.all) {
        if (isCountedDelivery(tx) && !prep.deliveryDays.has(weekdayOf(tx.date))) breakDays.add(tx.date);
      }
      deliveryStreak = computeDeliveryStreak(prep, breakDays, to < today ? to : today, earliest);
    }
  }

  // --- relacionamento ------------------------------------------------------
  let relSpent = 0;
  let relDates = 0;
  let relTagged = 0;
  const relDays: DaySummary[] = [];
  for (const day of days) {
    relDates += day.datesCost;
    relTagged += day.relationshipTx;
    if (day.relationship > 0) {
      relSpent += day.relationship;
      relDays.push(day);
    }
  }
  const relDefault = num(input.settings.relationship_monthly_budget);
  const relBudget = proratedBudget(input.months, from, to, (row) => {
    const o = row ? numOrNull(row.relationship_budget) : null;
    return o ?? relDefault;
  });

  // --- lazer ---------------------------------------------------------------
  let leisureSpent = 0;
  for (const tx of expenses) if (tx.group === "leisure") leisureSpent += tx.amount;
  const leisureDefault = num(input.settings.leisure_monthly_budget);
  const leisureBudget = proratedBudget(input.months, from, to, (row) => {
    const o = row ? numOrNull(row.leisure_budget) : null;
    return o ?? leisureDefault;
  });
  const fromMonth = from.slice(0, 7);
  const toMonth = to.slice(0, 7);
  const plans: LeisurePlan[] = (input.leisurePlans ?? [])
    .filter((p) => typeof p.month === "string" && p.month.slice(0, 7) >= fromMonth && p.month.slice(0, 7) <= toMonth)
    .map((p) => ({ ...p, amount: round2(Math.max(num(p.amount), 0)) }))
    .sort((a, b) => {
      const da = a.planned_date ?? "9999-99-99";
      const db = b.planned_date ?? "9999-99-99";
      if (da !== db) return da < db ? -1 : 1;
      const ca = a.created_at ?? "";
      const cb = b.created_at ?? "";
      return ca < cb ? -1 : ca > cb ? 1 : 0;
    });
  let planned = 0;
  let plannedDone = 0;
  for (const p of plans) {
    planned += p.amount;
    if (p.done === true) plannedDone += p.amount;
  }

  // --- grupos / besteiras --------------------------------------------------
  const groups = buildGroups(expenses, expense);
  const sillyTx = expenses.filter((tx) => tx.isSilly);
  let sillyTotal = 0;
  for (const tx of sillyTx) sillyTotal += tx.amount;

  // --- série acumulada -----------------------------------------------------
  const cumulative: MonthSummary["cumulative"] = [];
  let accSpent = 0;
  let accPersonal = 0;
  let accRel = 0;
  for (const day of days) {
    if (today !== "" && day.date > today) break;
    accSpent += day.total;
    accPersonal += day.personal;
    accRel += day.relationship;
    cumulative.push({
      date: day.date,
      day: cumulative.length + 1,
      spent: round2(accSpent),
      personal: round2(accPersonal),
      relationship: round2(accRel),
    });
  }

  // --- mês anterior --------------------------------------------------------
  previousExpense = round2(previousExpense);
  const previous =
    previousExpense > 0 ? { expense: previousExpense, deltaPct: round4((expense - previousExpense) / previousExpense) } : null;

  return {
    month: monthKey,
    from,
    to,
    isFullMonth,
    label: rangeLabel({ from, to }),
    income,
    expense,
    refunds,
    cash,
    balance: round2(income - expense),
    saved,
    savedIsManual: savedOverride !== null,
    allocated,
    availableToAllocate: round2(Math.max(saved - allocated, 0)),

    days,
    today: todaySummary,

    daily: {
      limit: prep.dailyLimit,
      limitDays,
      daysOk,
      daysOver,
      daysJustified,
      pending,
      streak,
      avgPersonal: limitDays > 0 ? round2(personalSum / limitDays) : 0,
      totalOver: round2(totalOver),
    },

    relationship: {
      ...gauge(relSpent, relBudget),
      datesCost: round2(relDates),
      taggedTx: round2(relTagged),
      days: relDays,
    },

    leisure: {
      ...gauge(leisureSpent, leisureBudget),
      planned: round2(planned),
      plannedDone: round2(plannedDone),
      plans,
    },

    groups,
    delivery: groups.find((g) => g.group === "delivery") ?? null,
    ride: groups.find((g) => g.group === "ride") ?? null,
    silly: { total: round2(sillyTotal), count: sillyTx.length, transactions: sillyTx },
    deliveryRule: {
      active: prep.deliveryDays !== null,
      allowedWeekdays: prep.deliveryDays === null ? [] : [...prep.deliveryDays].sort((a, b) => a - b),
      breaks: deliveryBreaks,
      breakTotal: round2(deliveryBreakTotal),
      allowedCount: deliveryAllowedCount,
      allowedTotal: round2(deliveryAllowedTotal),
      cleanStreak: deliveryStreak,
    },

    cumulative,
    previous,

    invoices: buildInvoices(input, prep, from, to),
    transactions: monthTx,
  };
}

/**
 * Meses ("yyyy-mm") que têm algum lançamento ou date feito, mais o mês
 * corrente — do mais recente pro mais antigo.
 */
export function listAvailableMonths(input: SpendInput): string[] {
  const set = new Set<string>();
  if (isDateString(input.today)) set.add(input.today.slice(0, 7));
  for (const tx of input.transactions ?? []) {
    if (isDateString(tx.date)) set.add(tx.date.slice(0, 7));
  }
  for (const d of input.dates ?? []) {
    if (d.status !== "done") continue;
    const day = saoPauloDay(d.date_time);
    if (day !== null) set.add(day.slice(0, 7));
  }
  return [...set].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}
