/**
 * DEV-ONLY demo data for visual preview. Never imported by production routes.
 *
 * Gera um cenário brasileiro realista e DETERMINÍSTICO (PRNG com seed, sem
 * Math.random / Date.now) de 2026-10-01 até `today` (esperado: 2026-11-27):
 * conta corrente + cartão, salário, contas fixas, gastinhos de dia de semana
 * em volta do teto de R$10, delivery, corridas, besteiras, assinaturas,
 * parcelas, dates com gasto real, revisões de dia, lazer, faturas e metas.
 *
 * Nada aqui toca o Supabase: `createDemoApi` devolve um SpendControlApi cujas
 * mutations só alteram estado em memória.
 */
import type { BankAccount, DateIdea, FinancialGoal, GoalDeposit, GoalItem, Transaction } from "../../types";
import {
  DEFAULT_SPEND_SETTINGS,
  type CardBill,
  type DayReview,
  type LeisurePlan,
  type SpendControlApi,
  type SpendInput,
  type SpendMonth,
  type SpendSettings,
} from "./types";

const DEMO_COUPLE = "demo-couple";
const DEMO_USER = "demo-user";
const DEMO_CONN = "demo-connection";
const ACC_CHECKING = "demo-acc-checking";
const ACC_CARD = "demo-acc-card";
const RANGE_START = "2026-10-01";
const RANGE_END_FALLBACK = "2026-11-27";

// ---------------------------------------------------------------------------
// Utilitários determinísticos
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function parts(date: string): { y: number; m: number; d: number } {
  const [y, m, d] = date.split("-");
  return { y: Number(y), m: Number(m), d: Number(d) };
}

/** 0=domingo … 6=sábado, sem depender do fuso do navegador. */
function weekdayOf(date: string): number {
  const { y, m, d } = parts(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  const s = parts(start);
  const cursor = new Date(Date.UTC(s.y, s.m - 1, s.d));
  for (let i = 0; i < 400; i += 1) {
    const iso = `${cursor.getUTCFullYear()}-${pad(cursor.getUTCMonth() + 1)}-${pad(cursor.getUTCDate())}`;
    if (iso > end) break;
    out.push(iso);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

function at(date: string, time: string): string {
  return `${date}T${time}:00-03:00`;
}

function pick<T>(rng: () => number, list: readonly [T, ...T[]]): T {
  return list[Math.floor(rng() * list.length)] ?? list[0];
}

/** Valor entre min e max, em passos de 10 centavos. */
function money(rng: () => number, min: number, max: number): number {
  return Math.round((min + rng() * (max - min)) * 10) / 10;
}

let demoSeq = 0;
function demoId(prefix: string): string {
  demoSeq += 1;
  return `demo-${prefix}-new-${demoSeq}`;
}

// ---------------------------------------------------------------------------
// Catálogo
// ---------------------------------------------------------------------------
interface Merchant {
  description: string;
  merchant: string;
}

const COFFEE: readonly [Merchant, ...Merchant[]] = [
  { description: "PADARIA BELLA PAULISTA", merchant: "Padaria Bella Paulista" },
  { description: "CAFE DO PONTO", merchant: "Café do Ponto" },
  { description: "PAO DE QUEIJO DA ESQUINA", merchant: "Pão de Queijo da Esquina" },
  { description: "CASA DO PAO DE QUEIJO", merchant: "Casa do Pão de Queijo" },
];
const LUNCH: readonly [Merchant, ...Merchant[]] = [
  { description: "RESTAURANTE SABOR MINEIRO", merchant: "Sabor Mineiro" },
  { description: "MARMITARIA DA VILA", merchant: "Marmitaria da Vila" },
  { description: "SELF SERVICE BOM PRATO", merchant: "Bom Prato Self Service" },
];
const DELIVERY: readonly [Merchant, ...Merchant[]] = [
  { description: "IFD*IFOOD BURGER KING", merchant: "iFood" },
  { description: "IFOOD *PIZZARIA NAPOLI", merchant: "iFood" },
  { description: "IFD*IFOOD CHINA IN BOX", merchant: "iFood" },
  { description: "IFOOD *ACAI DO BAIRRO", merchant: "iFood" },
  { description: "99FOOD *HABIBS", merchant: "99Food" },
  { description: "99FOOD *POKE HOUSE", merchant: "99Food" },
  { description: "RAPPI*RAPPI BRASIL", merchant: "Rappi" },
  { description: "ZE DELIVERY", merchant: "Zé Delivery" },
];
const RIDES: readonly [Merchant, ...Merchant[]] = [
  { description: "UBER *TRIP", merchant: "Uber" },
  { description: "UBER *TRIP HELP.UBER.COM", merchant: "Uber" },
  { description: "99APP *99 POP", merchant: "99" },
  { description: "99 TECNOLOGIA *CORRIDA", merchant: "99" },
];
const JUNK: readonly [Merchant, ...Merchant[]] = [
  { description: "OXXO PAULISTA", merchant: "OXXO" },
  { description: "AM PM POSTO IPIRANGA", merchant: "AM/PM" },
  { description: "CACAU SHOW", merchant: "Cacau Show" },
  { description: "TABACARIA CENTRAL", merchant: "Tabacaria Central" },
  { description: "LOJAS AMERICANAS DOCES", merchant: "Americanas" },
  { description: "SORVETERIA BACIO DI LATTE", merchant: "Bacio di Latte" },
];
const MARKET: readonly [Merchant, ...Merchant[]] = [
  { description: "PAO DE ACUCAR LJ 1204", merchant: "Pão de Açúcar" },
  { description: "CARREFOUR BAIRRO", merchant: "Carrefour" },
  { description: "HORTIFRUTI OBA", merchant: "Oba Hortifruti" },
];
const EATING_OUT: readonly [Merchant, ...Merchant[]] = [
  { description: "BAR DO ZE", merchant: "Bar do Zé" },
  { description: "OUTBACK STEAKHOUSE", merchant: "Outback" },
  { description: "PASTELARIA DA FEIRA", merchant: "Pastelaria da Feira" },
  { description: "BOTECO SAO BENTO", merchant: "Boteco São Bento" },
];

const JUSTIFICATIONS: readonly [string, ...string[]] = [
  "Esqueci a marmita em casa e tive que almoçar fora.",
  "Chuva forte na saída do trabalho, peguei um carro pra voltar.",
  "Reunião emendou no almoço, pedi delivery pra não ficar sem comer.",
  "Dia puxado, me dei um agrado. Não vira hábito!",
  "Rachei o almoço com a galera do trabalho, foi aniversário.",
  "Ônibus atrasou e eu ia perder o horário, fui de app.",
];

// ---------------------------------------------------------------------------
// Dates do casal
// ---------------------------------------------------------------------------
interface DemoDate {
  date: string;
  time: string;
  name: string;
  place: string;
  tier: 1 | 2 | 3;
  estimated: number;
  actual: number | null;
  status: DateIdea["status"];
  weather: DateIdea["expected_weather"];
  /** lançamentos no cartão que pagaram o date (podem não fechar com o `actual`) */
  charges: { description: string; merchant: string; amount: number; category: string }[];
  /** nota da revisão do dia (quando cai em dia de semana) */
  note?: string;
}

const DEMO_DATES: DemoDate[] = [
  {
    date: "2026-10-03", time: "20:00", name: "Jantar japonês", place: "Sushi Kenzo", tier: 2,
    estimated: 220, actual: 240, status: "done", weather: "cloudy",
    charges: [{ description: "SUSHI KENZO", merchant: "Sushi Kenzo", amount: 240, category: "Alimentacao" }],
  },
  {
    date: "2026-10-07", time: "19:30", name: "Cinema + pipoca", place: "Cinemark Paulista", tier: 1,
    estimated: 90, actual: 98, status: "done", weather: "rainy",
    charges: [
      { description: "CINEMARK PAULISTA", merchant: "Cinemark", amount: 62, category: "Lazer" },
      { description: "CINEMARK BOMBONIERE", merchant: "Cinemark", amount: 36, category: "Lazer" },
    ],
    note: "Vi a Ju na quarta: cinema e pipoca depois do trabalho.",
  },
  {
    date: "2026-10-11", time: "15:00", name: "Piquenique no parque", place: "Parque Ibirapuera", tier: 1,
    estimated: 50, actual: 45, status: "done", weather: "sunny",
    charges: [],
  },
  {
    date: "2026-10-17", time: "20:30", name: "Rodízio de pizza", place: "Bráz Pizzaria", tier: 2,
    estimated: 200, actual: 210, status: "done", weather: "cloudy",
    charges: [
      { description: "BRAZ PIZZARIA", merchant: "Bráz Pizzaria", amount: 186, category: "Alimentacao" },
      { description: "UBER *TRIP", merchant: "Uber", amount: 24, category: "Transporte" },
    ],
  },
  {
    date: "2026-10-24", time: "19:00", name: "Jantar no terraço + show", place: "Terraço Itália", tier: 3,
    estimated: 500, actual: 600, status: "done", weather: "sunny",
    charges: [
      { description: "TERRACO ITALIA RESTAURANTE", merchant: "Terraço Itália", amount: 412, category: "Alimentacao" },
      { description: "SYMPLA *SHOW AO VIVO", merchant: "Sympla", amount: 140, category: "Lazer" },
      { description: "99APP *99 POP", merchant: "99", amount: 48, category: "Transporte" },
    ],
  },
  {
    date: "2026-10-30", time: "21:00", name: "Barzinho com música ao vivo", place: "Bar Brahma", tier: 2,
    estimated: 120, actual: 130, status: "done", weather: "cloudy",
    charges: [{ description: "BAR BRAHMA CENTRO", merchant: "Bar Brahma", amount: 130, category: "Alimentacao" }],
    note: "Sextou com a Ju no barzinho.",
  },
  {
    date: "2026-11-04", time: "20:00", name: "Hamburgueria nova", place: "Z Deli Sandwiches", tier: 1,
    estimated: 100, actual: 104, status: "done", weather: "rainy",
    charges: [{ description: "Z DELI SANDWICHES", merchant: "Z Deli", amount: 104, category: "Alimentacao" }],
    note: "Vi a Ju na quarta e gastei uns R$ 100 a mais.",
  },
  {
    date: "2026-11-08", time: "11:00", name: "Brunch de domingo", place: "Padoca do Maní", tier: 2,
    estimated: 110, actual: 118, status: "done", weather: "sunny",
    charges: [{ description: "PADOCA DO MANI", merchant: "Padoca do Maní", amount: 118, category: "Alimentacao" }],
  },
  {
    date: "2026-11-14", time: "08:00", name: "Bate-volta na praia", place: "Guarujá", tier: 3,
    estimated: 300, actual: 320, status: "done", weather: "sunny",
    charges: [
      { description: "POSTO SHELL RODOVIA", merchant: "Shell", amount: 150, category: "Transporte" },
      { description: "QUIOSQUE PE NA AREIA", merchant: "Quiosque Pé na Areia", amount: 138, category: "Alimentacao" },
    ],
  },
  {
    date: "2026-11-21", time: "20:00", name: "Noite de fondue", place: "Chalezinho", tier: 3,
    estimated: 250, actual: 260, status: "done", weather: "cloudy",
    charges: [{ description: "CHALEZINHO FONDUE", merchant: "Chalezinho", amount: 260, category: "Alimentacao" }],
  },
  {
    date: "2026-11-25", time: "18:30", name: "Café e livraria", place: "Livraria da Vila", tier: 1,
    estimated: 60, actual: 62, status: "done", weather: "cloudy",
    charges: [{ description: "CAFE LIVRARIA DA VILA", merchant: "Livraria da Vila", amount: 62, category: "Alimentacao" }],
    note: "Café rapidinho com a Ju depois do expediente.",
  },
  {
    date: "2026-11-28", time: "20:00", name: "Comida mexicana", place: "La Mexicana", tier: 2,
    estimated: 180, actual: null, status: "scheduled", weather: "cloudy",
    charges: [],
  },
];

/** Gastos de relacionamento que não são um date (presente, flores…). */
const EXTRA_RELATIONSHIP: { date: string; description: string; merchant: string; amount: number; note: string }[] = [
  {
    date: "2026-10-15", description: "FLORICULTURA JARDIM DAS ROSAS", merchant: "Jardim das Rosas", amount: 89.9,
    note: "Flores pra Ju, mesversário.",
  },
  {
    date: "2026-11-12", description: "O BOTICARIO SHOPPING", merchant: "O Boticário", amount: 159.9,
    note: "Presente da Ju: perfume que ela queria.",
  },
];

// ---------------------------------------------------------------------------
// Construção
// ---------------------------------------------------------------------------
interface TxSeed {
  date: string;
  time: string;
  amount: number;
  category: string;
  description: string;
  merchant?: string;
  type?: "income" | "expense";
  account?: typeof ACC_CHECKING | typeof ACC_CARD | null;
  installment?: string;
  ignored?: boolean;
  relationship?: boolean;
  silly?: boolean | null;
  note?: string;
  rawCategory?: string;
}

function buildTransactions(days: string[], end: string): Transaction[] {
  const rng = mulberry32(20261001);
  const seeds: TxSeed[] = [];
  const push = (s: TxSeed) => seeds.push(s);
  const dateDays = new Set(DEMO_DATES.filter((d) => d.status === "done").map((d) => d.date));

  for (const date of days) {
    const { d } = parts(date);
    const wd = weekdayOf(date);
    const isWeekend = wd === 0 || wd === 6;

    // --- receitas ---
    if (d === 5) {
      push({ date, time: "08:10", amount: 6800, category: "Salario", description: "PAGAMENTO DE SALARIO", type: "income", account: ACC_CHECKING });
    }
    if (date === "2026-10-20") {
      push({ date, time: "16:42", amount: 850, category: "Salario", description: "PIX RECEBIDO - FREELA LANDING PAGE", type: "income", account: ACC_CHECKING });
    }

    // --- contas fixas (conta corrente) ---
    if (d === 7) {
      const total = date.startsWith("2026-10") ? 2314.8 : 2689.37;
      push({ date, time: "09:00", amount: total, category: "Transferencias", description: "PAGAMENTO DE FATURA CARTAO", account: ACC_CHECKING, ignored: true });
    }
    if (d === 8) push({ date, time: "06:30", amount: 129.9, category: "Saude", description: "SMARTFIT ACADEMIA", merchant: "Smart Fit", account: ACC_CARD });
    if (d === 10) {
      push({ date, time: "09:15", amount: 1650, category: "Moradia", description: "PIX ENVIADO - ALUGUEL IMOBILIARIA LAR", account: ACC_CHECKING });
      push({ date, time: "09:17", amount: 380, category: "Moradia", description: "BOLETO CONDOMINIO ED. AURORA", account: ACC_CHECKING });
    }
    if (d === 12) push({ date, time: "10:02", amount: money(rng, 128, 164), category: "Moradia", description: "ENEL DISTRIBUICAO SP", merchant: "Enel", account: ACC_CHECKING });
    if (d === 15) push({ date, time: "07:45", amount: 119.9, category: "Servicos", description: "VIVO FIBRA INTERNET", merchant: "Vivo", account: ACC_CHECKING });
    if (d === 18) push({ date, time: "07:50", amount: 59.9, category: "Servicos", description: "CLARO MOVEL", merchant: "Claro", account: ACC_CHECKING });

    // --- assinaturas (cartão) ---
    if (d === 3) push({ date, time: "03:12", amount: 44.9, category: "Assinaturas", description: "NETFLIX.COM", merchant: "Netflix", account: ACC_CARD });
    if (d === 7) push({ date, time: "03:20", amount: 21.9, category: "Assinaturas", description: "SPOTIFY BRASIL", merchant: "Spotify", account: ACC_CARD });
    if (d === 14) push({ date, time: "03:05", amount: 14.9, category: "Assinaturas", description: "APPLE.COM/BILL ICLOUD", merchant: "iCloud", account: ACC_CARD });
    if (d === 21) push({ date, time: "03:40", amount: 19.9, category: "Assinaturas", description: "AMAZON PRIME BR", merchant: "Amazon Prime", account: ACC_CARD });

    // --- parcelas (cartão) ---
    const second = date.startsWith("2026-11");
    if (d === 9) push({ date, time: "00:10", amount: 89.9, category: "Compras", description: "MERCADOLIVRE*TENISCORRIDA", merchant: "Mercado Livre", account: ACC_CARD, installment: second ? "4/10" : "3/10" });
    if (d === 16) push({ date, time: "00:10", amount: 74.5, category: "Compras", description: "MAGALU *FONE BLUETOOTH", merchant: "Magalu", account: ACC_CARD, installment: second ? "6/6" : "5/6" });
    if (d === 22) push({ date, time: "00:10", amount: 133.3, category: "Compras", description: "AMAZON.COM.BR *KINDLE", merchant: "Amazon", account: ACC_CARD, installment: second ? "2/3" : "1/3" });

    // --- dia a dia ---
    if (!isWeekend) {
      const r = rng();
      if (r < 0.16) {
        // dia zerado: marmita e ônibus já pago
      } else if (r < 0.48) {
        const m = pick(rng, COFFEE);
        push({ date, time: "08:20", amount: money(rng, 3.5, 9.8), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
      } else if (r < 0.58) {
        push({ date, time: "07:40", amount: 5, category: "Transporte", description: "RECARGA BILHETE UNICO SPTRANS", merchant: "SPTrans", account: ACC_CHECKING });
        if (rng() < 0.5) {
          const m = pick(rng, COFFEE);
          push({ date, time: "15:30", amount: money(rng, 4, 8.5), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
        }
      } else if (r < 0.7) {
        const m = pick(rng, LUNCH);
        push({ date, time: "12:35", amount: money(rng, 18, 32), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
      } else if (r < 0.84) {
        const m = pick(rng, DELIVERY);
        push({ date, time: rng() < 0.5 ? "12:48" : "20:15", amount: money(rng, 24, 58), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CARD });
      } else if (r < 0.93) {
        const m = pick(rng, RIDES);
        push({ date, time: "18:52", amount: money(rng, 11, 27), category: "Transporte", description: m.description, merchant: m.merchant, account: ACC_CARD });
        if (rng() < 0.4) {
          const c = pick(rng, COFFEE);
          push({ date, time: "09:05", amount: money(rng, 4, 8), category: "Alimentacao", description: c.description, merchant: c.merchant, account: ACC_CHECKING });
        }
      } else {
        const m = pick(rng, JUNK);
        push({ date, time: "16:10", amount: money(rng, 9, 26), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
      }
      // besteirinha extra de vez em quando
      if (rng() < 0.14) {
        const m = pick(rng, JUNK);
        push({ date, time: "17:25", amount: money(rng, 4.5, 14), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
      }
    } else {
      if (wd === 6) {
        const m = pick(rng, MARKET);
        push({ date, time: "10:40", amount: money(rng, 180, 310), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CARD, rawCategory: "Groceries" });
      }
      const r = rng();
      if (r < 0.4) {
        const m = pick(rng, DELIVERY);
        push({ date, time: "20:40", amount: money(rng, 38, 82), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CARD });
      } else if (r < 0.65 && !dateDays.has(date)) {
        const m = pick(rng, EATING_OUT);
        push({ date, time: "13:30", amount: money(rng, 45, 110), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CARD });
      }
      if (rng() < 0.35) {
        const m = pick(rng, RIDES);
        push({ date, time: "23:10", amount: money(rng, 14, 36), category: "Transporte", description: m.description, merchant: m.merchant, account: ACC_CARD });
      }
      if (rng() < 0.3) {
        const m = pick(rng, JUNK);
        push({ date, time: "16:00", amount: money(rng, 8, 24), category: "Alimentacao", description: m.description, merchant: m.merchant, account: ACC_CHECKING });
      }
    }
  }

  // --- avulsos fixos (dão cor ao extrato) ---
  const extras: TxSeed[] = [
    { date: "2026-10-06", time: "19:05", amount: 64.9, category: "Saude", description: "DROGASIL 1123", merchant: "Drogasil", account: ACC_CARD },
    { date: "2026-10-10", time: "15:20", amount: 249.9, category: "Lazer", description: "TICKETMASTER *SHOW ALLIANZ", merchant: "Ticketmaster", account: ACC_CARD, note: "Lazer planejado do mês" },
    { date: "2026-10-18", time: "17:00", amount: 68, category: "Lazer", description: "CINEMARK IMAX", merchant: "Cinemark", account: ACC_CARD },
    { date: "2026-10-22", time: "21:30", amount: 119.9, category: "Lazer", description: "STEAM GAMES", merchant: "Steam", account: ACC_CARD },
    { date: "2026-10-27", time: "13:10", amount: 179.9, category: "Compras", description: "RENNER SHOPPING CENTER", merchant: "Renner", account: ACC_CARD },
    { date: "2026-10-31", time: "09:30", amount: 42, category: "Alimentacao", description: "Feira de sábado (dinheiro)", account: null },
    { date: "2026-11-01", time: "14:10", amount: 86, category: "Lazer", description: "FESTIVAL FOOD TRUCK", merchant: "Festival Food Truck", account: ACC_CARD },
    { date: "2026-11-10", time: "12:00", amount: 38.5, category: "Saude", description: "DROGA RAIA", merchant: "Droga Raia", account: ACC_CARD },
    { date: "2026-11-13", time: "22:15", amount: 110, category: "Lazer", description: "SYMPLA *STAND UP COMEDY", merchant: "Sympla", account: ACC_CARD },
    { date: "2026-11-19", time: "11:45", amount: 229, category: "Compras", description: "SHOPEE *CAPA E PELICULA", merchant: "Shopee", account: ACC_CARD },
    { date: "2026-11-20", time: "18:00", amount: 35, category: "Outros", description: "Vaquinha do churrasco (pix)", account: null },
    { date: "2026-11-23", time: "08:50", amount: 12.9, category: "Taxas", description: "TARIFA PACOTE DE SERVICOS", account: ACC_CHECKING },
    { date: "2026-11-26", time: "16:20", amount: 7.5, category: "Alimentacao", description: "OXXO PAULISTA", merchant: "OXXO", account: ACC_CHECKING, silly: false, note: "Era só uma água." },
  ];
  for (const e of extras) push(e);

  // --- dates e relacionamento ---
  for (const dt of DEMO_DATES) {
    if (dt.status !== "done") continue;
    dt.charges.forEach((c, i) => {
      push({
        date: dt.date,
        time: `${pad(Math.min(Number(dt.time.slice(0, 2)) + 1 + i, 23))}:${pad(10 + i * 7)}`,
        amount: c.amount,
        category: c.category,
        description: c.description,
        merchant: c.merchant,
        account: ACC_CARD,
        relationship: true,
        note: dt.name,
      });
    });
  }
  for (const r of EXTRA_RELATIONSHIP) {
    push({ date: r.date, time: "18:40", amount: r.amount, category: "Compras", description: r.description, merchant: r.merchant, account: ACC_CARD, relationship: true, note: r.note });
  }

  const inRange = seeds.filter((s) => s.date >= RANGE_START && s.date <= end);
  inRange.sort((a, b) => (a.date === b.date ? b.time.localeCompare(a.time) : b.date.localeCompare(a.date)));

  return inRange.map((s, i): Transaction => {
    const manual = s.account === null;
    const id = `demo-tx-${s.date}-${pad(i % 100)}-${i}`;
    return {
      id,
      user_id: DEMO_USER,
      amount: round2(s.amount),
      category: s.category,
      description: s.description,
      date: s.date,
      type: s.type ?? "expense",
      created_at: at(s.date, s.time),
      source: manual ? "manual" : "open_finance",
      external_id: manual ? null : `pluggy-${id}`,
      bank_account_id: manual ? null : (s.account ?? ACC_CHECKING),
      status: s.date === end && s.account === ACC_CARD ? "pending" : "posted",
      merchant: s.merchant ?? null,
      installment: s.installment ?? null,
      raw_category: s.rawCategory ?? null,
      ignored: s.ignored ?? false,
      user_edited: s.silly !== undefined || s.relationship === true,
      relationship: s.relationship ?? false,
      silly: s.silly ?? null,
      note: s.note ?? null,
    };
  });
}

function buildAccounts(end: string): BankAccount[] {
  const stamp = at(end, "07:00");
  return [
    {
      id: ACC_CHECKING, couple_id: DEMO_COUPLE, connection_id: DEMO_CONN, external_id: "pluggy-acc-1",
      type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta Corrente", number_last4: "4471",
      balance: 3841.27, currency_code: "BRL", credit_limit: null, available_credit_limit: null,
      bill_due_date: null, hidden: false, created_at: at(RANGE_START, "09:00"), updated_at: stamp,
    },
    {
      id: ACC_CARD, couple_id: DEMO_COUPLE, connection_id: DEMO_CONN, external_id: "pluggy-acc-2",
      type: "CREDIT", subtype: "CREDIT_CARD", name: "Cartão Platinum", number_last4: "8820",
      balance: 2146.9, currency_code: "BRL", credit_limit: 8000, available_credit_limit: 5853.1,
      bill_due_date: "2026-12-07", hidden: false, created_at: at(RANGE_START, "09:00"), updated_at: stamp,
    },
  ];
}

function buildDates(): DateIdea[] {
  const list = DEMO_DATES.map((d, i): DateIdea => ({
    id: `demo-date-${i + 1}`,
    user_id: DEMO_USER,
    name: d.name,
    address: null,
    date_time: at(d.date, d.time),
    expected_weather: d.weather,
    maps_link: null,
    place_name: d.place,
    place_photos: [],
    status: d.status,
    cost_tier: d.tier,
    estimated_cost: d.estimated,
    actual_cost: d.actual,
    created_at: at(d.date, "09:00"),
    updated_at: at(d.date, "23:30"),
  }));
  // Date feito sem valor anotado (mostra o "Buscar gastos do dia").
  list.push({
    id: "demo-date-nocost-1", user_id: DEMO_USER, name: "Jantar + cinema", address: null,
    date_time: at("2026-11-21", "20:00"), expected_weather: null, maps_link: null, place_name: "Shopping",
    place_photos: [], status: "done", cost_tier: 2, estimated_cost: 200, actual_cost: null,
    created_at: at("2026-11-21", "09:00"), updated_at: at("2026-11-21", "23:30"),
  });
  list.push({
    id: "demo-date-idea-1", user_id: DEMO_USER, name: "Fim de semana na serra", address: null, date_time: null,
    expected_weather: null, maps_link: null, place_name: "Campos do Jordão", place_photos: [], status: "idea",
    cost_tier: 3, estimated_cost: 900, actual_cost: null,
    created_at: at("2026-11-02", "21:00"), updated_at: at("2026-11-02", "21:00"),
  });
  return list;
}

function buildReviews(transactions: Transaction[], settings: SpendSettings, end: string): DayReview[] {
  const rng = mulberry32(7741);
  const excluded = new Set(settings.daily_limit_excluded_categories);
  const personalByDay = new Map<string, number>();
  for (const t of transactions) {
    if (t.type !== "expense" || t.ignored || t.relationship || excluded.has(t.category)) continue;
    personalByDay.set(t.date, (personalByDay.get(t.date) ?? 0) + t.amount);
  }

  const byDate = new Map<string, DayReview>();
  const ensure = (date: string): DayReview => {
    const found = byDate.get(date);
    if (found) return found;
    const row: DayReview = {
      id: `demo-review-${date}`, couple_id: DEMO_COUPLE, date,
      justification: null, relationship: false, relationship_note: null,
    };
    byDate.set(date, row);
    return row;
  };

  // Dias que estouraram: outubro quase todo justificado, novembro com pendências
  // (os 4 estouros mais recentes ficam sem justificativa pra mostrar o alerta).
  const overDays = [...personalByDay.entries()]
    .filter(([date, total]) => settings.limit_weekdays.includes(weekdayOf(date)) && total > settings.weekday_daily_limit)
    .map(([date]) => date)
    .sort();
  const pendingRecent = new Set(overDays.slice(-4));
  for (const date of overDays) {
    if (pendingRecent.has(date)) continue;
    const isOctober = date.startsWith("2026-10");
    if (rng() < (isOctober ? 0.85 : 0.55)) ensure(date).justification = pick(rng, JUSTIFICATIONS);
  }

  for (const d of DEMO_DATES) {
    if (d.status !== "done" || !d.note || d.date > end) continue;
    const row = ensure(d.date);
    row.relationship = true;
    row.relationship_note = d.note;
  }
  for (const r of EXTRA_RELATIONSHIP) {
    if (r.date > end) continue;
    const row = ensure(r.date);
    row.relationship = true;
    row.relationship_note = r.note;
  }

  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

function buildLeisurePlans(): LeisurePlan[] {
  const plan = (
    n: number, month: string, name: string, emoji: string, amount: number, planned: string | null, done: boolean
  ): LeisurePlan => ({
    id: `demo-plan-${n}`, couple_id: DEMO_COUPLE, month, name, emoji, amount,
    planned_date: planned, done, created_at: at(month, `09:${pad(n)}`),
  });
  return [
    plan(1, "2026-10-01", "Show no Allianz", "🎤", 250, "2026-10-10", true),
    plan(2, "2026-10-01", "Cinema IMAX", "🎬", 70, "2026-10-18", true),
    plan(3, "2026-10-01", "Jogo novo na Steam", "🎮", 120, "2026-10-22", true),
    plan(4, "2026-11-01", "Festival de food truck", "🍔", 90, "2026-11-01", true),
    plan(5, "2026-11-01", "Stand-up comedy", "🎭", 110, "2026-11-13", true),
    plan(6, "2026-11-01", "Boliche com a galera", "🎳", 80, "2026-11-28", false),
    plan(7, "2026-11-01", "Livro novo", "📚", 60, null, false),
  ];
}

function buildBills(): CardBill[] {
  return [
    {
      id: "demo-bill-2", couple_id: DEMO_COUPLE, bank_account_id: ACC_CARD, external_id: "pluggy-bill-2026-11",
      due_date: "2026-11-07", total_amount: 2689.37, minimum_payment: 403.41,
    },
    {
      id: "demo-bill-1", couple_id: DEMO_COUPLE, bank_account_id: ACC_CARD, external_id: "pluggy-bill-2026-10",
      due_date: "2026-10-07", total_amount: 2314.8, minimum_payment: 347.22,
    },
  ];
}

const GOAL_TRIP = "demo-goal-trip";
const GOAL_RESERVE = "demo-goal-reserve";
const GOAL_RINGS = "demo-goal-rings";
const GOAL_HOME = "demo-goal-home";

function buildDeposits(end: string): GoalDeposit[] {
  const dep = (n: number, goal: string, date: string, amount: number, note: string | null): GoalDeposit => ({
    id: `demo-deposit-${n}`, user_id: DEMO_USER, goal_id: goal, amount, note, created_at: at(date, "20:15"),
  });
  const all = [
    dep(1, GOAL_RESERVE, "2026-07-06", 1500, "Começo da reserva"),
    dep(2, GOAL_TRIP, "2026-08-06", 600, null),
    dep(3, GOAL_RESERVE, "2026-08-06", 800, null),
    dep(4, GOAL_TRIP, "2026-09-07", 700, "Sobrou do freela"),
    dep(5, GOAL_RESERVE, "2026-09-07", 900, null),
    dep(6, GOAL_RINGS, "2026-09-07", 450, "Primeiro passo 💍"),
    dep(7, GOAL_TRIP, "2026-10-06", 500, "Guardado de setembro"),
    dep(8, GOAL_RESERVE, "2026-10-06", 300, null),
    dep(9, GOAL_RINGS, "2026-10-21", 200, "Parte do freela"),
    dep(10, GOAL_TRIP, "2026-11-06", 400, "Guardado de outubro"),
    dep(11, GOAL_RINGS, "2026-11-06", 300, null),
  ];
  return all.filter((d) => d.created_at.slice(0, 10) <= end).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function resolveEnd(today: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(today) && today >= RANGE_START ? today : RANGE_END_FALLBACK;
}

/** Cenário completo pro engine. `today` esperado: "2026-11-27". */
export function buildDemoInput(today: string): SpendInput {
  const end = resolveEnd(today);
  const settings: SpendSettings = {
    couple_id: DEMO_COUPLE,
    ...DEFAULT_SPEND_SETTINGS,
    leisure_monthly_budget: 400,
    updated_at: at(RANGE_START, "09:00"),
  };
  const transactions = buildTransactions(daysBetween(RANGE_START, end), end);
  const months: SpendMonth[] = [
    {
      id: "demo-month-2026-11", couple_id: DEMO_COUPLE, month: "2026-11-01",
      leisure_budget: 450, relationship_budget: null, saved_override: null, note: null,
    },
    {
      id: "demo-month-2026-10", couple_id: DEMO_COUPLE, month: "2026-10-01",
      leisure_budget: 500, relationship_budget: null, saved_override: null,
      note: "Mês do show, liberei um pouco mais de lazer.",
    },
  ];
  return {
    transactions,
    accounts: buildAccounts(end),
    dates: buildDates(),
    settings,
    months,
    reviews: buildReviews(transactions, settings, end),
    leisurePlans: buildLeisurePlans(),
    bills: buildBills(),
    goalDeposits: buildDeposits(end),
    today: end,
  };
}

/**
 * Metas de demonstração. `current_amount` fica 0 aqui de propósito: na API demo
 * ele é sempre derivado da soma dos depósitos (`input.goalDeposits`).
 */
export function buildDemoGoals(today: string): FinancialGoal[] {
  const stamp = at(resolveEnd(today), "07:00");
  const goal = (
    id: string, name: string, emoji: string, target: number, deadline: string | null, priority: number, created: string
  ): FinancialGoal => ({
    id, user_id: DEMO_USER, name, emoji, target_amount: target, current_amount: 0, deadline, priority,
    created_at: at(created, "10:00"), updated_at: stamp,
  });
  return [
    { ...goal(GOAL_HOME, "Morar juntos", "🏡", 20000, "2027-06-01", 3, "2026-11-01"), target_mode: "sum", wishlist_categories: ["sala", "quarto", "cozinha"] },
    goal(GOAL_TRIP, "Viagem pra Gramado", "✈️", 6000, "2027-07-01", 3, "2026-08-01"),
    goal(GOAL_RESERVE, "Reserva de emergência", "🛟", 15000, null, 2, "2026-07-01"),
    goal(GOAL_RINGS, "Alianças", "💍", 3500, "2027-02-14", 3, "2026-09-01"),
  ];
}

/** Submetas de demonstração ("Morar juntos": sofá, TV, cama…). */
export function buildDemoItems(): GoalItem[] {
  const item = (i: number, name: string, emoji: string, target: number, section: string, done = false, link: string | null = null): GoalItem => ({
    id: `demo-item-${i}`, couple_id: DEMO_COUPLE, goal_id: GOAL_HOME, name, emoji, target_amount: target,
    current_amount: 0, done, sort_order: i, section, link, image_url: null, wishlist_item_id: `demo-wish-${i}`,
    created_at: at("2026-11-01", "10:00"), updated_at: at("2026-11-01", "10:00"),
  });
  return [
    item(0, "Sofá", "🛋️", 3500, "Sala", false, "https://example.com/sofa"),
    item(1, "TV", "📺", 2800, "Sala", true),
    item(2, "Mesa e cadeiras", "🪑", 1000, "Sala"),
    item(3, "Cama + colchão", "🛏️", 4200, "Quarto"),
    item(4, "Geladeira", "🧊", 4500, "Cozinha", true, "https://example.com/geladeira"),
    item(5, "Fogão", "🍳", 1500, "Cozinha"),
    item(6, "Máquina de lavar", "🫧", 2500, "Cozinha"),
  ];
}

// ---------------------------------------------------------------------------
// API em memória
// ---------------------------------------------------------------------------
export type DemoInputSetter = (updater: (prev: SpendInput) => SpendInput) => void;

/** Estado extra das metas (a lista de metas não faz parte do SpendInput). */
export interface DemoGoalsState {
  goals: FinancialGoal[];
  setGoals: (updater: (prev: FinancialGoal[]) => FinancialGoal[]) => void;
  items?: GoalItem[];
  setItems?: (updater: (prev: GoalItem[]) => GoalItem[]) => void;
}

function itemsWithProgress(items: GoalItem[], deposits: GoalDeposit[]): Record<string, GoalItem[]> {
  const totals = new Map<string, number>();
  for (const d of deposits) if (d.item_id) totals.set(d.item_id, (totals.get(d.item_id) ?? 0) + Number(d.amount));
  const map: Record<string, GoalItem[]> = {};
  for (const i of [...items].sort((a, b) => a.sort_order - b.sort_order)) {
    (map[i.goal_id] ??= []).push({ ...i, current_amount: round2(totals.get(i.id) ?? 0) });
  }
  return map;
}

function groupDeposits(deposits: GoalDeposit[]): Record<string, GoalDeposit[]> {
  const map: Record<string, GoalDeposit[]> = {};
  for (const d of deposits) (map[d.goal_id] ??= []).push(d);
  return map;
}

function withProgress(goals: FinancialGoal[], deposits: GoalDeposit[]): FinancialGoal[] {
  const totals = new Map<string, number>();
  for (const d of deposits) totals.set(d.goal_id, (totals.get(d.goal_id) ?? 0) + Number(d.amount));
  return goals.map((g) => ({ ...g, current_amount: round2(totals.get(g.id) ?? 0) }));
}

function clean(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

function applyReview(
  reviews: DayReview[],
  date: string,
  patch: Partial<Pick<DayReview, "justification" | "relationship" | "relationship_note">>
): DayReview[] {
  const existing = reviews.find((r) => r.date === date);
  const merged: DayReview = {
    id: existing?.id ?? `demo-review-${date}`,
    couple_id: DEMO_COUPLE,
    date,
    justification: clean("justification" in patch ? patch.justification : existing?.justification),
    relationship: patch.relationship ?? existing?.relationship ?? false,
    relationship_note: clean("relationship_note" in patch ? patch.relationship_note : existing?.relationship_note),
  };
  const rest = reviews.filter((r) => r.date !== date);
  const isEmpty = !merged.justification && !merged.relationship && !merged.relationship_note;
  return isEmpty ? rest : [merged, ...rest];
}

/**
 * SpendControlApi 100% em memória. Toda mutation usa o `prev` do updater, então
 * o objeto pode ser recriado a cada render (use-demo.ts) ou vivido fora do React
 * (buildDemoApi). Sem `goalsState`, as metas de demonstração ficam fixas e
 * `addGoal` rejeita.
 */
export function createDemoApi(
  input: SpendInput,
  setInput: DemoInputSetter,
  goalsState?: DemoGoalsState
): SpendControlApi {
  const baseGoals = goalsState?.goals ?? buildDemoGoals(input.today);
  const baseItems = goalsState?.items ?? buildDemoItems();
  const stamp = at(input.today, "12:00");
  const sumOf = (goalId: string, items: GoalItem[]) =>
    round2(items.filter((i) => i.goal_id === goalId).reduce((s, i) => s + i.target_amount, 0));
  const resyncSum = (items: GoalItem[]) =>
    goalsState?.setGoals((prev) => prev.map((g) => (g.target_mode === "sum" ? { ...g, target_amount: sumOf(g.id, items) } : g)));

  return {
    loading: false,
    input,
    goals: withProgress(baseGoals, input.goalDeposits),
    depositsByGoal: groupDeposits(input.goalDeposits),
    itemsByGoal: itemsWithProgress(baseItems, input.goalDeposits),
    hasBankConnection: true,
    lastBankSync: `${input.today}T09:30:00Z`,
    syncing: false,

    async updateSettings(patch) {
      setInput((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
    },

    async upsertMonth(month, patch) {
      const key = `${month.slice(0, 7)}-01`;
      setInput((prev) => {
        const existing = prev.months.find((m) => m.month === key);
        const row: SpendMonth = {
          id: existing?.id ?? `demo-month-${key.slice(0, 7)}`,
          couple_id: DEMO_COUPLE,
          month: key,
          leisure_budget: existing?.leisure_budget ?? null,
          relationship_budget: existing?.relationship_budget ?? null,
          saved_override: existing?.saved_override ?? null,
          note: existing?.note ?? null,
          ...patch,
        };
        return {
          ...prev,
          months: existing ? prev.months.map((m) => (m.month === key ? row : m)) : [row, ...prev.months],
        };
      });
    },

    async saveDayReview(date, patch) {
      setInput((prev) => ({ ...prev, reviews: applyReview(prev.reviews, date, patch) }));
    },

    async setRelationshipForDay(date, txIds, note) {
      const selected = new Set(txIds);
      setInput((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) => {
          if (t.date !== date || t.type !== "expense") return t;
          const next = selected.has(t.id);
          return (t.relationship ?? false) === next ? t : { ...t, relationship: next };
        }),
        reviews: applyReview(prev.reviews, date, { relationship: txIds.length > 0, relationship_note: note }),
      }));
    },

    async updateTransaction(id, patch) {
      setInput((prev) => ({
        ...prev,
        transactions: prev.transactions.map((t) => {
          if (t.id !== id) return t;
          const lock = t.source === "open_finance" && ("category" in patch || "ignored" in patch);
          return lock ? { ...t, ...patch, user_edited: true } : { ...t, ...patch };
        }),
      }));
    },

    async addTransaction(tx) {
      if (!Number.isFinite(tx.amount) || tx.amount <= 0) throw new Error("Valor inválido");
      const row: Transaction = {
        id: demoId("tx"),
        user_id: DEMO_USER,
        amount: round2(tx.amount),
        category: tx.category,
        description: tx.description.trim(),
        date: tx.date,
        type: tx.type,
        created_at: stamp,
        source: "manual",
        external_id: null,
        bank_account_id: null,
        status: "posted",
        merchant: null,
        installment: null,
        raw_category: null,
        ignored: false,
        user_edited: false,
        relationship: tx.relationship ?? false,
        silly: tx.silly ?? null,
        note: clean(tx.note),
      };
      setInput((prev) => ({
        ...prev,
        transactions: [...prev.transactions, row].sort((a, b) =>
          a.date === b.date ? b.created_at.localeCompare(a.created_at) : b.date.localeCompare(a.date)
        ),
      }));
    },

    async deleteTransaction(id) {
      const current = input.transactions.find((t) => t.id === id);
      if (current?.source === "open_finance") {
        throw new Error("Lançamento importado do banco não pode ser apagado. Marque como ignorado.");
      }
      setInput((prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== id || t.source === "open_finance"),
      }));
    },

    async addLeisurePlan(plan) {
      const name = plan.name.trim();
      if (!name) throw new Error("Dá um nome pro lazer");
      const row: LeisurePlan = {
        id: demoId("plan"),
        couple_id: DEMO_COUPLE,
        month: `${plan.month.slice(0, 7)}-01`,
        name,
        emoji: plan.emoji ?? null,
        amount: round2(plan.amount),
        planned_date: plan.planned_date ?? null,
        done: false,
        created_at: stamp,
      };
      setInput((prev) => ({ ...prev, leisurePlans: [...prev.leisurePlans, row] }));
    },

    async updateLeisurePlan(id, patch) {
      setInput((prev) => ({
        ...prev,
        leisurePlans: prev.leisurePlans.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      }));
    },

    async deleteLeisurePlan(id) {
      setInput((prev) => ({ ...prev, leisurePlans: prev.leisurePlans.filter((p) => p.id !== id) }));
    },

    async updateDateCost(dateId, actualCost) {
      setInput((prev) => ({
        ...prev,
        dates: prev.dates.map((d) => (d.id === dateId ? { ...d, actual_cost: actualCost, updated_at: stamp } : d)),
      }));
    },

    async addGoal(goal) {
      if (!goalsState) throw new Error("Metas fixas nesta prévia.");
      const name = goal.name.trim();
      if (!name) throw new Error("Dá um nome pra meta");
      const id = demoId("goal");
      const newItems: GoalItem[] = (goal.items ?? []).map((it, i) => ({
        id: demoId("item"), couple_id: DEMO_COUPLE, goal_id: id, name: it.name.trim(), emoji: it.emoji ?? null,
        target_amount: round2(it.target_amount), current_amount: 0, done: false, sort_order: i, created_at: stamp, updated_at: stamp,
      }));
      const mode = goal.target_mode ?? (newItems.length > 0 && !(goal.target_amount > 0) ? "sum" : "manual");
      const target = mode === "sum" ? sumOf(id, newItems) : round2(goal.target_amount);
      if (mode === "manual" && (!Number.isFinite(target) || target <= 0)) throw new Error("Valor inválido");
      const row: FinancialGoal = {
        id, user_id: DEMO_USER, name, target_amount: target, current_amount: 0, deadline: goal.deadline ?? null,
        emoji: goal.emoji ?? null, priority: 2, target_mode: mode, created_at: stamp, updated_at: stamp,
      };
      goalsState.setGoals((prev) => [row, ...prev]);
      if (newItems.length > 0) goalsState.setItems?.((prev) => [...prev, ...newItems]);
    },

    async updateGoal(id, patch) {
      goalsState?.setGoals((prev) =>
        prev.map((g) => {
          if (g.id !== id) return g;
          const next = { ...g, ...patch };
          if (next.target_mode === "sum") next.target_amount = sumOf(id, baseItems);
          return next;
        })
      );
    },

    async deleteGoal(id) {
      goalsState?.setGoals((prev) => prev.filter((g) => g.id !== id));
      goalsState?.setItems?.((prev) => prev.filter((i) => i.goal_id !== id));
      setInput((prev) => ({ ...prev, goalDeposits: prev.goalDeposits.filter((d) => d.goal_id !== id) }));
    },

    async addGoalItem(goalId, item) {
      const row: GoalItem = {
        id: demoId("item"), couple_id: DEMO_COUPLE, goal_id: goalId, name: item.name.trim(), emoji: item.emoji ?? null,
        target_amount: round2(item.target_amount), current_amount: 0, done: false,
        sort_order: baseItems.filter((i) => i.goal_id === goalId).length, created_at: stamp, updated_at: stamp,
      };
      const next = [...baseItems, row];
      goalsState?.setItems?.(() => next);
      resyncSum(next);
    },

    async updateGoalItem(id, patch) {
      const next = baseItems.map((i) => (i.id === id ? { ...i, ...patch } : i));
      goalsState?.setItems?.(() => next);
      if (patch.target_amount !== undefined) resyncSum(next);
    },

    async deleteGoalItem(id) {
      const next = baseItems.filter((i) => i.id !== id);
      goalsState?.setItems?.(() => next);
      resyncSum(next);
      setInput((prev) => ({
        ...prev,
        goalDeposits: prev.goalDeposits.map((d) => (d.item_id === id ? { ...d, item_id: null } : d)),
      }));
    },

    async listWishlistCategories() {
      return [
        { value: "sala", label: "Sala", emoji: "🛋️", count: 2 },
        { value: "cozinha", label: "Cozinha", emoji: "🍳", count: 3 },
        { value: "quarto", label: "Quarto", emoji: "🛏️", count: 2 },
      ];
    },

    async linkGoalToWishlist(goalId, categories) {
      goalsState?.setGoals((prev) =>
        prev.map((g) => (g.id === goalId ? { ...g, wishlist_categories: categories.length ? categories : null } : g))
      );
      return 0;
    },

    async addDeposit(goalId, amount, note, month, itemId) {
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("Valor inválido");
      const row: GoalDeposit = {
        id: demoId("deposit"),
        user_id: DEMO_USER,
        goal_id: goalId,
        item_id: itemId ?? null,
        amount: round2(amount),
        note: clean(note),
        created_at: month && month.slice(0, 7) < stamp.slice(0, 7) ? `${month.slice(0, 7)}-28T15:00:00.000Z` : stamp,
      };
      setInput((prev) => ({ ...prev, goalDeposits: [row, ...prev.goalDeposits] }));
    },

    async deleteDeposit(depositId) {
      setInput((prev) => ({ ...prev, goalDeposits: prev.goalDeposits.filter((d) => d.id !== depositId) }));
    },

    async refresh() {
      // demo: tudo já está em memória
    },

    async syncBank() {
      // prévia: não há banco de verdade pra sincronizar
    },
  };
}

/**
 * Versão sem React: guarda o estado num closure. `input`, `goals` e
 * `depositsByGoal` são getters sempre atualizados; `onChange` avisa a cada
 * mutation (útil pra testes/storybook).
 */
export function buildDemoApi(today: string, onChange?: (next: SpendInput) => void): SpendControlApi {
  const store = { input: buildDemoInput(today), goals: buildDemoGoals(today) };
  const setInput: DemoInputSetter = (updater) => {
    store.input = updater(store.input);
    onChange?.(store.input);
  };
  const goalsState: DemoGoalsState = {
    get goals() {
      return store.goals;
    },
    setGoals(updater) {
      store.goals = updater(store.goals);
      onChange?.(store.input);
    },
  };
  const methods = createDemoApi(store.input, setInput, goalsState);
  return {
    ...methods,
    // `deleteTransaction` consulta o snapshot; aqui ele precisa ver o estado vivo.
    deleteTransaction: (id) => createDemoApi(store.input, setInput, goalsState).deleteTransaction(id),
    get input() {
      return store.input;
    },
    get goals() {
      return withProgress(store.goals, store.input.goalDeposits);
    },
    get depositsByGoal() {
      return groupDeposits(store.input.goalDeposits);
    },
  };
}
