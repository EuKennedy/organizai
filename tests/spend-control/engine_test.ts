// Testes do engine do Controle de Gastos.
// Rodar: deno test --sloppy-imports tests/spend-control/engine_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  buildMonthSummary,
  buildSummary,
  rangeLabel,
  classifyTransaction,
  dayOfMonth,
  detectSilly,
  enrichTransaction,
  formatBRL,
  formatBRLCompact,
  listAvailableMonths,
  monthLabel,
  SPEND_GROUPS,
  weekdayShort,
} from "../../src/lib/spend-control/engine.ts";
import type { CardBill, DayReview, LeisurePlan, SpendGroup, SpendInput, SpendMonth, SpendSettings } from "../../src/lib/spend-control/types.ts";
import type { BankAccount, DateIdea, GoalDeposit, Transaction } from "../../src/types/index.ts";

// ---------------------------------------------------------------------------
// Fábricas
// Novembro/2026: dia 1 = domingo; 2 = seg … 6 = sex; 7 = sáb; 27 = sex.
// ---------------------------------------------------------------------------
const SETTINGS: SpendSettings = {
  couple_id: "c1",
  weekday_daily_limit: 10,
  limit_weekdays: [1, 2, 3, 4, 5],
  relationship_monthly_budget: 1500,
  leisure_monthly_budget: 300,
  daily_limit_excluded_categories: ["Moradia", "Taxas", "Investimentos", "Transferencias", "Educacao", "Saude", "Assinaturas", "Servicos"],
};

let seq = 0;
function tx(over: Partial<Transaction> = {}): Transaction {
  seq++;
  return {
    id: `t${seq}`,
    user_id: "u1",
    amount: 10,
    category: "Outros",
    description: "",
    date: "2026-11-02",
    type: "expense",
    created_at: `2026-11-02T12:00:${String(seq % 60).padStart(2, "0")}Z`,
    ...over,
  };
}

function account(over: Partial<BankAccount> = {}): BankAccount {
  return {
    id: "acc1",
    couple_id: "c1",
    connection_id: "conn1",
    external_id: "ext1",
    type: "BANK",
    subtype: null,
    name: "Conta",
    number_last4: null,
    balance: 0,
    currency_code: "BRL",
    credit_limit: null,
    available_credit_limit: null,
    bill_due_date: null,
    hidden: false,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}

function dateIdea(over: Partial<DateIdea> = {}): DateIdea {
  seq++;
  return {
    id: `d${seq}`,
    user_id: "u1",
    name: "Date",
    address: null,
    date_time: "2026-11-07T23:00:00Z",
    expected_weather: null,
    maps_link: null,
    place_name: null,
    place_photos: [],
    status: "done",
    cost_tier: null,
    estimated_cost: null,
    actual_cost: 0,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
    ...over,
  };
}

function review(date: string, over: Partial<DayReview> = {}): DayReview {
  return { id: `r-${date}`, couple_id: "c1", date, justification: null, relationship: false, relationship_note: null, ...over };
}

function input(over: Partial<SpendInput> = {}): SpendInput {
  return {
    transactions: [],
    accounts: [],
    dates: [],
    settings: SETTINGS,
    months: [],
    reviews: [],
    leisurePlans: [],
    bills: [],
    goalDeposits: [],
    today: "2026-11-27",
    ...over,
  };
}

function day(summary: ReturnType<typeof buildMonthSummary>, date: string) {
  const found = summary.days.find((d) => d.date === date);
  assert(found, `dia ${date} não encontrado`);
  return found;
}

function classify(merchantOrDesc: string, over: Partial<Transaction> = {}): SpendGroup {
  return classifyTransaction(tx({ description: merchantOrDesc, ...over }));
}

const nbsp = (s: string) => s.split(String.fromCharCode(160)).join(" ");

// ---------------------------------------------------------------------------
// Classificação
// ---------------------------------------------------------------------------
Deno.test("classify: delivery (iFood, IFD*, 99Food, Rappi, Zé Delivery, aiqfome, Uber Eats)", () => {
  for (const name of [
    "iFood",
    "IFOOD *RESTAURANTE DO ZE",
    "IFD*BURGER HOUSE",
    "PAG*IFD*Lanches",
    "99Food",
    "99 food",
    "99*FOOD",
    "Rappi Brasil",
    "Zé Delivery",
    "ZE DELIVERY",
    "aiqfome",
    "Uber Eats",
    "UBER *EATS PENDING",
    "UBEREATS",
    "Pizzaria Bella Delivery",
  ]) {
    assertEquals(classify(name), "delivery", name);
  }
});

Deno.test("classify: corridas (Uber, 99, Cabify, inDrive) — e não confunde com food", () => {
  for (const name of [
    "Uber",
    "UBER *TRIP",
    "UBER   *TRIP HELP.UBER.COM",
    "Uber do Brasil Tecnologia",
    "99app",
    "99 Tecnologia Ltda",
    "99pop",
    "99*",
    "99* 99POP",
    "99",
    "PAG*99APP",
    "Cabify",
    "inDrive",
    "INDRIVER",
  ]) {
    assertEquals(classify(name), "ride", name);
  }
  assertEquals(classify("Uber Eats"), "delivery");
  assertEquals(classify("99Food"), "delivery");
  assertEquals(classify("Uber One"), "subscriptions");
  // "99" solto no meio de outro nome não é corrida
  assert(classify("Loja 99 Utilidades") !== "ride");
  assert(classify("Uberaba Auto Center") !== "ride");
});

Deno.test("classify: usa merchant além da description", () => {
  assertEquals(classifyTransaction(tx({ merchant: "IFOOD", description: "Compra no crédito" })), "delivery");
  assertEquals(classifyTransaction(tx({ merchant: null, description: "Uber *Trip" })), "ride");
});

Deno.test("classify: mercado, comer fora, assinaturas, transporte e afins", () => {
  const cases: [string, SpendGroup][] = [
    ["Supermercado Zona Sul", "market"],
    ["CARREFOUR 123", "market"],
    ["Assaí Atacadista", "market"],
    ["Hortifruti da Vila", "market"],
    ["Restaurante Sabor Caseiro", "eating_out"],
    ["Bar do Zé", "eating_out"],
    ["Padaria Pão Quente", "eating_out"],
    ["Starbucks", "eating_out"],
    ["Café Cultura", "eating_out"],
    ["Netflix.com", "subscriptions"],
    ["Spotify", "subscriptions"],
    ["APPLE.COM/BILL", "subscriptions"],
    ["Posto Ipiranga", "transport"],
    ["Estacionamento Central", "transport"],
    ["Sem Parar", "transport"],
    ["Pedágio Ecovias", "transport"],
    ["Drogasil", "health"],
    ["Smart Fit", "health"],
    ["Cinemark", "leisure"],
    ["Steam Games", "leisure"],
    ["Airbnb", "travel"],
    ["Amazon Marketplace", "shopping"],
    ["Mercado Livre", "shopping"],
    ["MERCADOLIVRE*LOJA", "shopping"],
    ["Aluguel apartamento", "home"],
    ["ENEL Distribuição", "home"],
    ["Udemy", "education"],
    ["Tarifa bancária", "fees"],
    ["IOF compra internacional", "fees"],
    ["Loja de Conveniência BR Mania", "silly"],
    ["Cacau Show", "silly"],
    ["Sorveteria Bacio", "silly"],
    ["Tabacaria Central", "silly"],
    ["Red Bull", "silly"],
  ];
  for (const [name, group] of cases) assertEquals(classify(name), group, name);
});

Deno.test("classify: sem acento/maiúscula não importa", () => {
  assertEquals(classify("FARMÁCIA SÃO JOÃO"), "health");
  assertEquals(classify("açougue do joão"), "market");
  assertEquals(classify("Família Silva", { category: "Outros" }), "other"); // "amil" não casa dentro de "família"
});

Deno.test("classify: fallback pela categoria do app", () => {
  const cases: [string, SpendGroup][] = [
    ["Alimentacao", "eating_out"],
    ["Alimentação", "eating_out"],
    ["Transporte", "transport"],
    ["Moradia", "home"],
    ["Lazer", "leisure"],
    ["Saude", "health"],
    ["Educacao", "education"],
    ["Compras", "shopping"],
    ["Viagem", "travel"],
    ["Assinaturas", "subscriptions"],
    ["Servicos", "other"],
    ["Taxas", "fees"],
    ["Transferencias", "transfers"],
    ["Investimentos", "transfers"],
    ["Salario", "other"],
    ["Outros", "other"],
    ["Categoria Inventada", "other"],
  ];
  for (const [category, group] of cases) {
    assertEquals(classifyTransaction(tx({ category, description: "xyz qwerty" })), group, category);
  }
});

Deno.test("classify: raw_category do banco refina categoria vaga", () => {
  assertEquals(classifyTransaction(tx({ category: "Outros", description: "ABC LTDA", raw_category: "Groceries" })), "market");
  assertEquals(classifyTransaction(tx({ category: "Alimentacao", description: "ABC LTDA", raw_category: "Food delivery" })), "delivery");
  // categoria específica ganha do raw
  assertEquals(classifyTransaction(tx({ category: "Lazer", description: "ABC LTDA", raw_category: "Groceries" })), "leisure");
});

Deno.test("classify: categoria editada na mão é respeitada, mas marca de delivery/corrida ganha", () => {
  assertEquals(classifyTransaction(tx({ category: "Lazer", description: "Bar do Zé", user_edited: true })), "leisure");
  // categoria específica (do banco ou do casal) ganha de palavra-chave solta
  assertEquals(classifyTransaction(tx({ category: "Lazer", description: "Bar do Zé" })), "leisure");
  assertEquals(classifyTransaction(tx({ category: "Moradia", description: "Aluguel Cinema Hall" })), "home");
  assertEquals(classifyTransaction(tx({ category: "Saude", description: "Drogaria Chocolate", amount: 12 })), "health");
  assertEquals(classifyTransaction(tx({ category: "Lazer", description: "iFood", user_edited: true })), "delivery");
  // categoria vaga editada ainda é refinada pela palavra-chave
  assertEquals(classifyTransaction(tx({ category: "Alimentacao", description: "Supermercado Dia", user_edited: true })), "market");
});

Deno.test("SPEND_GROUPS: todo grupo tem meta coerente", () => {
  for (const [key, meta] of Object.entries(SPEND_GROUPS)) {
    assertEquals(meta.group, key);
    assert(meta.label.length > 0);
    assert(meta.emoji.length > 0);
    assert(meta.hue >= 0 && meta.hue <= 360);
  }
});

// ---------------------------------------------------------------------------
// Besteiras
// ---------------------------------------------------------------------------
Deno.test("silly: decisão manual ganha da heurística", () => {
  const conv = tx({ description: "Loja de Conveniência", amount: 12 });
  assertEquals(detectSilly(conv, classifyTransaction(conv)), true);

  const convNo = tx({ description: "Loja de Conveniência", amount: 12, silly: false });
  assertEquals(detectSilly(convNo, classifyTransaction(convNo)), false);
  // com silly=false a palavra-chave de besteira nem define o grupo
  assert(classifyTransaction(convNo) !== "silly");

  const market = tx({ description: "Supermercado Extra", amount: 300, silly: true });
  assertEquals(classifyTransaction(market), "market"); // grupo não muda
  assertEquals(detectSilly(market, "market"), true);
});

Deno.test("silly: heurística de compra pequena de impulso (<= R$20 comendo fora)", () => {
  const coffee = tx({ description: "Padaria da Esquina", amount: 8.5 });
  assertEquals(detectSilly(coffee, classifyTransaction(coffee)), true);
  const limit = tx({ description: "Padaria da Esquina", amount: 20 });
  assertEquals(detectSilly(limit, "eating_out"), true);
  const dinner = tx({ description: "Restaurante Fino", amount: 180 });
  assertEquals(detectSilly(dinner, classifyTransaction(dinner)), false);
  const smallMarket = tx({ description: "Supermercado", amount: 15 });
  assertEquals(detectSilly(smallMarket, classifyTransaction(smallMarket)), false);
  const stringAmount = tx({ description: "Café", amount: "12.00" as unknown as number });
  assertEquals(detectSilly(stringAmount, "eating_out"), true);
});

Deno.test("silly: nunca pra receita, ignorado, casa/saúde/educação/taxas/transferências", () => {
  assertEquals(detectSilly(tx({ type: "income", description: "Doceria", silly: true }), "silly"), false);
  assertEquals(detectSilly(tx({ ignored: true, description: "Doceria" }), "silly"), false);
  for (const g of ["home", "health", "education", "fees", "transfers"] as SpendGroup[]) {
    assertEquals(detectSilly(tx({ amount: 5 }), g), false, g);
  }
});

// ---------------------------------------------------------------------------
// enrichTransaction
// ---------------------------------------------------------------------------
Deno.test("enrich: counts, limite diário, label e amount normalizado", () => {
  const accounts = new Map([["hid", account({ id: "hid", hidden: true })]]);

  const normal = enrichTransaction(tx({ merchant: " iFood ", description: "compra", amount: "25.555" as unknown as number }), accounts, SETTINGS);
  assertEquals(normal.group, "delivery");
  assertEquals(normal.counts, true);
  assertEquals(normal.countsInDailyLimit, true);
  assertEquals(normal.label, "iFood");
  assertEquals(normal.amount, 25.56);

  const hidden = enrichTransaction(tx({ bank_account_id: "hid" }), accounts, SETTINGS);
  assertEquals(hidden.counts, false);
  assertEquals(hidden.countsInDailyLimit, false);

  // aceita objeto simples também
  const hiddenRecord = enrichTransaction(tx({ bank_account_id: "hid" }), { hid: account({ id: "hid", hidden: true }) }, SETTINGS);
  assertEquals(hiddenRecord.counts, false);

  const ignored = enrichTransaction(tx({ ignored: true, description: "Doceria" }), accounts, SETTINGS);
  assertEquals(ignored.counts, false);
  assertEquals(ignored.isSilly, false);

  const rent = enrichTransaction(tx({ category: "Moradia", description: "Aluguel" }), accounts, SETTINGS);
  assertEquals(rent.counts, true);
  assertEquals(rent.countsInDailyLimit, false);

  const rel = enrichTransaction(tx({ relationship: true }), accounts, SETTINGS);
  assertEquals(rel.countsInDailyLimit, false);

  const inc = enrichTransaction(tx({ type: "income", category: "Salario" }), accounts, SETTINGS);
  assertEquals(inc.countsInDailyLimit, false);

  const negative = enrichTransaction(tx({ amount: -42 }), accounts, SETTINGS);
  assertEquals(negative.amount, 42);

  const noLabel = enrichTransaction(tx({ description: "", merchant: null, category: "Lazer" }), accounts, SETTINGS);
  assertEquals(noLabel.label, "Lazer");
});

// ---------------------------------------------------------------------------
// Dias e regra dos R$10
// ---------------------------------------------------------------------------
Deno.test("mês: tem todos os dias, com weekday certo", () => {
  const s = buildMonthSummary(input(), "2026-11");
  assertEquals(s.days.length, 30);
  assertEquals(day(s, "2026-11-01").weekday, 0);
  assertEquals(day(s, "2026-11-02").weekday, 1);
  assertEquals(day(s, "2026-11-07").weekday, 6);
  assertEquals(day(s, "2026-11-02").isLimitDay, true);
  assertEquals(day(s, "2026-11-07").isLimitDay, false);
  assertEquals(buildMonthSummary(input(), "2028-02").days.length, 29);
});

Deno.test("status do dia: future, empty, free, ok, over, justified", () => {
  const s = buildMonthSummary(
    input({
      today: "2026-11-10",
      transactions: [
        tx({ date: "2026-11-02", amount: 10 }), // seg, no teto → ok
        tx({ date: "2026-11-03", amount: 10.01 }), // ter, estourou
        tx({ date: "2026-11-04", amount: 50 }), // qua, estourou + justificou
        tx({ date: "2026-11-05", amount: 50 }), // qui, justificativa em branco
        tx({ date: "2026-11-07", amount: 500 }), // sáb → free
        tx({ date: "2026-11-11", amount: 500 }), // amanhã → future
      ],
      reviews: [review("2026-11-04", { justification: "Almoço com cliente" }), review("2026-11-05", { justification: "   " })],
    }),
    "2026-11",
  );
  assertEquals(day(s, "2026-11-02").status, "ok");
  assertEquals(day(s, "2026-11-02").over, 0);
  assertEquals(day(s, "2026-11-03").status, "over");
  assertEquals(day(s, "2026-11-03").over, 0.01);
  assertEquals(day(s, "2026-11-04").status, "justified");
  assertEquals(day(s, "2026-11-04").over, 40);
  assertEquals(day(s, "2026-11-04").review?.justification, "Almoço com cliente");
  assertEquals(day(s, "2026-11-05").status, "over");
  assertEquals(day(s, "2026-11-06").status, "empty");
  assertEquals(day(s, "2026-11-07").status, "free");
  assertEquals(day(s, "2026-11-07").limit, 0);
  assertEquals(day(s, "2026-11-08").status, "empty");
  assertEquals(day(s, "2026-11-10").status, "empty");
  assertEquals(day(s, "2026-11-11").status, "future");
  assertEquals(day(s, "2026-11-30").status, "future");

  assertEquals(s.daily.limit, 10);
  assertEquals(s.daily.limitDays, 7); // 2–6, 9, 10
  assertEquals(s.daily.daysOver, 2);
  assertEquals(s.daily.daysJustified, 1);
  assertEquals(s.daily.daysOk, 4);
  assertEquals(s.daily.pending.map((d) => d.date), ["2026-11-03", "2026-11-05"]);
  assertEquals(s.daily.totalOver, 80.01);
  assertEquals(s.daily.avgPersonal, Math.round((120.01 / 7) * 100) / 100);
  assertEquals(s.today?.date, "2026-11-10");
});

Deno.test("limite: categorias fixas e gastos do relacionamento não contam como pessoal", () => {
  const s = buildMonthSummary(
    input({
      transactions: [
        tx({ date: "2026-11-04", amount: 8, description: "Café" }),
        tx({ date: "2026-11-04", amount: 1800, category: "Moradia", description: "Aluguel" }),
        tx({ date: "2026-11-04", amount: 39.9, category: "Assinaturas", description: "Netflix" }),
        tx({ date: "2026-11-04", amount: 100, description: "Jantar com a Ju", relationship: true }),
        tx({ date: "2026-11-04", amount: 3000, type: "income", category: "Salario" }),
      ],
    }),
    "2026-11",
  );
  const d = day(s, "2026-11-04");
  assertEquals(d.personal, 8);
  assertEquals(d.status, "ok");
  assertEquals(d.total, 1947.9);
  assertEquals(d.income, 3000);
  assertEquals(d.relationshipTx, 100);
  assertEquals(d.relationship, 100);
  assertEquals(s.daily.pending.length, 0);
});

Deno.test("limite: configurável (teto, dias da semana, categorias excluídas com acento)", () => {
  const s = buildMonthSummary(
    input({
      settings: { ...SETTINGS, weekday_daily_limit: "25" as unknown as number, limit_weekdays: [6], daily_limit_excluded_categories: ["Alimentação"] },
      transactions: [
        tx({ date: "2026-11-07", amount: 30 }), // sáb agora é dia de limite
        tx({ date: "2026-11-07", amount: 200, category: "Alimentacao", description: "xyz" }),
        tx({ date: "2026-11-02", amount: 300 }), // seg agora é livre
      ],
    }),
    "2026-11",
  );
  assertEquals(day(s, "2026-11-07").status, "over");
  assertEquals(day(s, "2026-11-07").personal, 30);
  assertEquals(day(s, "2026-11-07").limit, 25);
  assertEquals(day(s, "2026-11-07").over, 5);
  assertEquals(day(s, "2026-11-02").status, "free");
});

Deno.test("ignorados e contas ocultas não contam em nada", () => {
  const s = buildMonthSummary(
    input({
      accounts: [account({ id: "hid", hidden: true }), account({ id: "ok" })],
      transactions: [
        tx({ date: "2026-11-03", amount: 500, ignored: true, description: "Pagamento de fatura" }),
        tx({ date: "2026-11-03", amount: 700, bank_account_id: "hid" }),
        tx({ date: "2026-11-03", amount: 9000, bank_account_id: "hid", type: "income" }),
        tx({ date: "2026-11-03", amount: 6, bank_account_id: "ok" }),
      ],
    }),
    "2026-11",
  );
  const d = day(s, "2026-11-03");
  assertEquals(d.total, 6);
  assertEquals(d.personal, 6);
  assertEquals(d.income, 0);
  assertEquals(d.status, "ok");
  assertEquals(d.transactions.length, 4); // aparecem no dia, mas com counts=false
  assertEquals(s.expense, 6);
  assertEquals(s.income, 0);
  assertEquals(s.transactions.length, 4);
  assertEquals(s.transactions.filter((t) => !t.counts).length, 3);
});

// ---------------------------------------------------------------------------
// Relacionamento e dates
// ---------------------------------------------------------------------------
Deno.test("relacionamento: max(marcados, dates) por dia, sem contar 2x", () => {
  const s = buildMonthSummary(
    input({
      transactions: [
        // sábado 7: date de 600 que também apareceu no cartão (2 lançamentos marcados = 450)
        tx({ date: "2026-11-07", amount: 300, relationship: true, description: "Restaurante" }),
        tx({ date: "2026-11-07", amount: 150, relationship: true, description: "Cinema" }),
        // quarta 4: 100 marcados, sem date
        tx({ date: "2026-11-04", amount: 100, relationship: true, description: "Jantar" }),
        // sábado 14: marcados (250) > date (80)
        tx({ date: "2026-11-14", amount: 250, relationship: true, description: "Show" }),
      ],
      dates: [
        dateIdea({ date_time: "2026-11-07T22:00:00Z", actual_cost: 600 }),
        dateIdea({ date_time: "2026-11-14T15:00:00Z", actual_cost: "80.00" as unknown as number }),
        dateIdea({ date_time: "2026-11-21T15:00:00Z", actual_cost: 120 }),
        dateIdea({ date_time: "2026-11-21T18:00:00Z", actual_cost: 30 }),
        dateIdea({ date_time: "2026-11-22T15:00:00Z", actual_cost: 999, status: "scheduled" }), // não feito
        dateIdea({ date_time: "2026-11-23T15:00:00Z", actual_cost: null }), // feito, sem custo
        dateIdea({ date_time: null, actual_cost: 999 }), // sem data
        dateIdea({ date_time: "2026-10-31T15:00:00Z", actual_cost: 400 }), // outro mês
      ],
    }),
    "2026-11",
  );
  assertEquals(day(s, "2026-11-07").relationshipTx, 450);
  assertEquals(day(s, "2026-11-07").datesCost, 600);
  assertEquals(day(s, "2026-11-07").relationship, 600);
  assertEquals(day(s, "2026-11-07").dates.length, 1);
  assertEquals(day(s, "2026-11-07").status, "free");
  assertEquals(day(s, "2026-11-04").relationship, 100);
  assertEquals(day(s, "2026-11-14").relationship, 250);
  assertEquals(day(s, "2026-11-21").datesCost, 150);
  assertEquals(day(s, "2026-11-21").status, "free"); // só date, sem lançamento
  assertEquals(day(s, "2026-11-22").datesCost, 0);
  assertEquals(day(s, "2026-11-22").dates.length, 0);
  assertEquals(day(s, "2026-11-23").dates.length, 1);
  assertEquals(day(s, "2026-11-23").datesCost, 0);
  assertEquals(day(s, "2026-11-23").status, "empty");

  assertEquals(s.relationship.spent, 600 + 100 + 250 + 150);
  assertEquals(s.relationship.budget, 1500);
  assertEquals(s.relationship.remaining, 400);
  assertEquals(s.relationship.pct, 0.7333);
  assertEquals(s.relationship.datesCost, 600 + 80 + 150);
  assertEquals(s.relationship.taggedTx, 450 + 100 + 250);
  assertEquals(s.relationship.days.map((d) => d.date), ["2026-11-04", "2026-11-07", "2026-11-14", "2026-11-21"]);
});

Deno.test("dates: dia local de São Paulo (02:00Z cai no dia anterior)", () => {
  const s = buildMonthSummary(
    input({
      dates: [
        dateIdea({ date_time: "2026-11-08T02:00:00Z", actual_cost: 600 }), // 23h de sábado 7 em SP
        dateIdea({ date_time: "2026-11-01T02:30:00+00:00", actual_cost: 90 }), // 31/out em SP
        dateIdea({ date_time: "2026-12-01T01:00:00Z", actual_cost: 70 }), // 30/nov em SP
        dateIdea({ date_time: "2026-11-10T03:00:00Z", actual_cost: 40 }), // 00h do dia 10 em SP
      ],
    }),
    "2026-11",
  );
  assertEquals(day(s, "2026-11-07").datesCost, 600);
  assertEquals(day(s, "2026-11-08").datesCost, 0);
  assertEquals(day(s, "2026-11-01").datesCost, 0);
  assertEquals(day(s, "2026-11-30").datesCost, 70);
  assertEquals(day(s, "2026-11-10").datesCost, 40);
  assertEquals(day(s, "2026-11-09").datesCost, 0);
  assertEquals(s.relationship.spent, 710);

  const oct = buildMonthSummary(input({ dates: [dateIdea({ date_time: "2026-11-01T02:30:00Z", actual_cost: 90 })] }), "2026-10");
  assertEquals(day(oct, "2026-10-31").datesCost, 90);
});

Deno.test("dia de limite só com date: pessoal zero → ok", () => {
  const s = buildMonthSummary(input({ dates: [dateIdea({ date_time: "2026-11-04T23:00:00Z", actual_cost: 100 })] }), "2026-11");
  assertEquals(day(s, "2026-11-04").status, "ok");
  assertEquals(day(s, "2026-11-04").personal, 0);
});

// ---------------------------------------------------------------------------
// Orçamentos, lazer, guardado
// ---------------------------------------------------------------------------
Deno.test("orçamento do mês: override de spend_months ganha das settings", () => {
  const months: SpendMonth[] = [
    { id: "m1", couple_id: "c1", month: "2026-11-01", leisure_budget: 500, relationship_budget: "2000" as unknown as number, saved_override: null, note: null },
    { id: "m2", couple_id: "c1", month: "2026-10-01", leisure_budget: null, relationship_budget: null, saved_override: null, note: null },
  ];
  const nov = buildMonthSummary(input({ months }), "2026-11");
  assertEquals(nov.relationship.budget, 2000);
  assertEquals(nov.leisure.budget, 500);
  const oct = buildMonthSummary(input({ months }), "2026-10");
  assertEquals(oct.relationship.budget, 1500);
  assertEquals(oct.leisure.budget, 300);
  const sep = buildMonthSummary(input({ months }), "2026-09");
  assertEquals(sep.relationship.budget, 1500);
});

Deno.test("lazer: gasto = despesas do grupo leisure; planos do mês somados", () => {
  const plans: LeisurePlan[] = [
    { id: "p1", couple_id: "c1", month: "2026-11-01", name: "Show", emoji: null, amount: 200, planned_date: "2026-11-20", done: false, created_at: "2026-11-01T00:00:00Z" },
    { id: "p2", couple_id: "c1", month: "2026-11-01", name: "Cinema", emoji: "🎬", amount: "60" as unknown as number, planned_date: "2026-11-05", done: true, created_at: "2026-11-02T00:00:00Z" },
    { id: "p3", couple_id: "c1", month: "2026-11-01", name: "Sem data", emoji: null, amount: 40, planned_date: null, done: false, created_at: "2026-11-03T00:00:00Z" },
    { id: "p4", couple_id: "c1", month: "2026-10-01", name: "Outubro", emoji: null, amount: 999, planned_date: null, done: true, created_at: "2026-10-03T00:00:00Z" },
  ];
  const s = buildMonthSummary(
    input({
      leisurePlans: plans,
      transactions: [
        tx({ date: "2026-11-05", amount: 60, description: "Cinemark" }),
        tx({ date: "2026-11-06", amount: 90, category: "Lazer", description: "xyz" }),
        tx({ date: "2026-11-06", amount: 90, category: "Lazer", description: "xyz", ignored: true }),
        tx({ date: "2026-11-06", amount: 50, description: "Supermercado" }),
      ],
    }),
    "2026-11",
  );
  assertEquals(s.leisure.spent, 150);
  assertEquals(s.leisure.budget, 300);
  assertEquals(s.leisure.remaining, 150);
  assertEquals(s.leisure.pct, 0.5);
  assertEquals(s.leisure.planned, 300);
  assertEquals(s.leisure.plannedDone, 60);
  assertEquals(s.leisure.plans.map((p) => p.id), ["p2", "p1", "p3"]);

  const noBudget = buildMonthSummary(input({ settings: { ...SETTINGS, leisure_monthly_budget: 0 }, transactions: [tx({ description: "Cinemark", amount: 60 })] }), "2026-11");
  assertEquals(noBudget.leisure.pct, 0);
  assertEquals(noBudget.leisure.remaining, -60);
});

Deno.test("guardado, alocado e disponível pras metas", () => {
  const deposits: GoalDeposit[] = [
    { id: "g1", user_id: "u1", goal_id: "goal1", amount: 300, note: null, created_at: "2026-11-10T15:00:00Z" },
    { id: "g2", user_id: "u1", goal_id: "goal2", amount: "200.50" as unknown as number, note: null, created_at: "2026-12-01T02:00:00Z" }, // 30/nov 23h SP
    { id: "g3", user_id: "u1", goal_id: "goal1", amount: 999, note: null, created_at: "2026-11-01T01:00:00Z" }, // 31/out SP
    { id: "g4", user_id: "u1", goal_id: "goal1", amount: 999, note: null, created_at: "2026-12-05T12:00:00Z" },
  ];
  const txs = [
    tx({ date: "2026-11-05", type: "income", category: "Salario", amount: 5000 }),
    tx({ date: "2026-11-06", amount: 3200, category: "Moradia", description: "Aluguel" }),
  ];
  const s = buildMonthSummary(input({ transactions: txs, goalDeposits: deposits }), "2026-11");
  assertEquals(s.income, 5000);
  assertEquals(s.expense, 3200);
  assertEquals(s.balance, 1800);
  // guardado só existe quando o dono informa: receitas − despesas não conta
  assertEquals(s.saved, 0);
  assertEquals(s.savedIsManual, false);
  assertEquals(s.allocated, 500.5);
  assertEquals(s.availableToAllocate, 0);

  const manual = buildMonthSummary(
    input({
      transactions: txs,
      goalDeposits: deposits,
      months: [{ id: "m1", couple_id: "c1", month: "2026-11-01", leisure_budget: null, relationship_budget: null, saved_override: 400, note: null }],
    }),
    "2026-11",
  );
  assertEquals(manual.saved, 400);
  assertEquals(manual.savedIsManual, true);
  assertEquals(manual.availableToAllocate, 0); // alocou mais do que guardou → mínimo 0

  const negative = buildMonthSummary(input({ transactions: [tx({ amount: 900 })] }), "2026-11");
  assertEquals(negative.balance, -900);
  assertEquals(negative.saved, 0);
  assertEquals(negative.availableToAllocate, 0);
});

// ---------------------------------------------------------------------------
// Streak
// ---------------------------------------------------------------------------
Deno.test("streak: conta dias de limite ok/vazios, pula fim de semana, estouro quebra", () => {
  const base = [
    tx({ date: "2026-11-18", amount: 80 }), // qua: estourou
    tx({ date: "2026-11-19", amount: 9 }), // qui ok
    // sex 20 vazio
    tx({ date: "2026-11-21", amount: 400 }), // sáb livre — não quebra
    tx({ date: "2026-11-23", amount: 10 }), // seg ok
    tx({ date: "2026-11-27", amount: 5 }), // hoje (sex) ok
  ];
  const s = buildMonthSummary(input({ transactions: base }), "2026-11");
  // 19, 20, 23, 24, 25, 26, 27
  assertEquals(s.daily.streak, 7);

  const overToday = buildMonthSummary(input({ transactions: [...base, tx({ date: "2026-11-27", amount: 30 })] }), "2026-11");
  assertEquals(overToday.daily.streak, 0);

  // justificado também quebra
  const justified = buildMonthSummary(
    input({ transactions: [...base, tx({ date: "2026-11-25", amount: 30 })], reviews: [review("2026-11-25", { justification: "remédio" })] }),
    "2026-11",
  );
  assertEquals(day(justified, "2026-11-25").status, "justified");
  assertEquals(justified.daily.streak, 2); // 26 e 27
});

Deno.test("streak: atravessa o mês, para no primeiro registro e é 0 sem dados", () => {
  assertEquals(buildMonthSummary(input(), "2026-11").daily.streak, 0);

  // primeiro registro em 29/out (qui) → 29, 30 + 20 dias úteis de nov até 27
  const s = buildMonthSummary(input({ transactions: [tx({ date: "2026-10-29", amount: 5 })] }), "2026-11");
  assertEquals(s.daily.streak, 22);

  // mês passado: conta a partir do último dia do mês
  const oct = buildMonthSummary(input({ transactions: [tx({ date: "2026-10-27", amount: 50 }), tx({ date: "2026-10-28", amount: 5 })] }), "2026-10");
  assertEquals(oct.daily.streak, 3); // 28, 29, 30

  // mês futuro
  assertEquals(buildMonthSummary(input({ transactions: [tx({ date: "2026-10-27", amount: 5 })] }), "2026-12").daily.streak, 0);
});

// ---------------------------------------------------------------------------
// Grupos, besteiras, acumulado, mês anterior
// ---------------------------------------------------------------------------
Deno.test("grupos: totais, share, top merchants e fatias de delivery/corrida", () => {
  const txs = [
    tx({ date: "2026-11-02", amount: 40, merchant: "iFood" }),
    tx({ date: "2026-11-03", amount: 60, merchant: "IFOOD" }),
    tx({ date: "2026-11-04", amount: 30, merchant: "Rappi" }),
    tx({ date: "2026-11-05", amount: 20, merchant: "99Food" }),
    tx({ date: "2026-11-05", amount: 10, merchant: "aiqfome" }),
    tx({ date: "2026-11-05", amount: 5, merchant: "Zé Delivery" }),
    tx({ date: "2026-11-05", amount: 3, merchant: "Uber Eats" }),
    tx({ date: "2026-11-06", amount: 32, merchant: "Uber", description: "UBER *TRIP" }),
    tx({ date: "2026-11-06", amount: 100, type: "income", merchant: "iFood reembolso" }),
    tx({ date: "2026-11-06", amount: 100, merchant: "iFood", ignored: true }),
  ];
  const s = buildMonthSummary(input({ transactions: txs }), "2026-11");
  assertEquals(s.expense, 200);
  assertEquals(s.groups.map((g) => g.group), ["delivery", "ride"]);
  const delivery = s.delivery;
  assert(delivery);
  assertEquals(delivery.total, 168);
  assertEquals(delivery.count, 7);
  assertEquals(delivery.share, 0.84);
  assertEquals(delivery.label, SPEND_GROUPS.delivery.label);
  assertEquals(delivery.merchants.length, 5);
  // "iFood" e "IFOOD" viram um só; o nome exibido é o do lançamento mais recente
  assertEquals(delivery.merchants[0], { name: "IFOOD", total: 100, count: 2 });
  assertEquals(delivery.merchants[1]?.name, "Rappi");
  assertEquals(s.ride?.total, 32);
  assertEquals(s.ride?.share, 0.16);

  const none = buildMonthSummary(input({ transactions: [tx({ description: "Supermercado", amount: 50 })] }), "2026-11");
  assertEquals(none.delivery, null);
  assertEquals(none.ride, null);
});

Deno.test("besteiras do mês e por dia", () => {
  const s = buildMonthSummary(
    input({
      transactions: [
        tx({ date: "2026-11-02", amount: 12, description: "Loja de Conveniência" }),
        tx({ date: "2026-11-02", amount: 7, description: "Padaria" }),
        tx({ date: "2026-11-03", amount: 45, description: "iFood", silly: true }),
        tx({ date: "2026-11-03", amount: 9, description: "Doceria", silly: false }),
        tx({ date: "2026-11-03", amount: 9, description: "Doceria", ignored: true }),
        tx({ date: "2026-11-04", amount: 200, description: "Restaurante" }),
      ],
    }),
    "2026-11",
  );
  assertEquals(s.silly.total, 64);
  assertEquals(s.silly.count, 3);
  assertEquals(s.silly.transactions.every((t) => t.isSilly), true);
  assertEquals(day(s, "2026-11-02").silly, 19);
  assertEquals(day(s, "2026-11-03").silly, 45);
  assertEquals(day(s, "2026-11-03").delivery, 45);
});

Deno.test("série acumulada: só até hoje no mês corrente, mês inteiro no passado", () => {
  const txs = [
    tx({ date: "2026-11-02", amount: 10 }),
    tx({ date: "2026-11-03", amount: 20, relationship: true }),
    tx({ date: "2026-11-03", amount: 5.5 }),
    tx({ date: "2026-11-29", amount: 999 }), // futuro
    tx({ date: "2026-10-10", amount: 70 }),
  ];
  const s = buildMonthSummary(input({ transactions: txs }), "2026-11");
  assertEquals(s.cumulative.length, 27);
  assertEquals(s.cumulative[0], { date: "2026-11-01", day: 1, spent: 0, personal: 0, relationship: 0 });
  assertEquals(s.cumulative[1], { date: "2026-11-02", day: 2, spent: 10, personal: 10, relationship: 0 });
  assertEquals(s.cumulative[2], { date: "2026-11-03", day: 3, spent: 35.5, personal: 15.5, relationship: 20 });
  assertEquals(s.cumulative[26], { date: "2026-11-27", day: 27, spent: 35.5, personal: 15.5, relationship: 20 });

  const oct = buildMonthSummary(input({ transactions: txs }), "2026-10");
  assertEquals(oct.cumulative.length, 31);
  assertEquals(oct.cumulative[30]?.spent, 70);
  assertEquals(buildMonthSummary(input({ transactions: txs }), "2026-12").cumulative.length, 0);
});

Deno.test("mês anterior: delta em fração; null sem dados", () => {
  const txs = [
    tx({ date: "2026-10-10", amount: 400 }),
    tx({ date: "2026-10-11", amount: 999, ignored: true }),
    tx({ date: "2026-10-12", amount: 5000, type: "income" }),
    tx({ date: "2026-11-10", amount: 500 }),
  ];
  const s = buildMonthSummary(input({ transactions: txs }), "2026-11");
  assertEquals(s.previous, { expense: 400, deltaPct: 0.25 });

  const down = buildMonthSummary(input({ transactions: [tx({ date: "2026-10-10", amount: 400 }), tx({ date: "2026-11-10", amount: 100 })] }), "2026-11");
  assertEquals(down.previous?.deltaPct, -0.75);

  assertEquals(buildMonthSummary(input({ transactions: txs }), "2026-10").previous, null);
  // virada de ano
  const jan = buildMonthSummary(input({ today: "2027-01-15", transactions: [tx({ date: "2026-12-20", amount: 200 }), tx({ date: "2027-01-05", amount: 300 })] }), "2027-01");
  assertEquals(jan.previous, { expense: 200, deltaPct: 0.5 });
});

// ---------------------------------------------------------------------------
// Faturas
// ---------------------------------------------------------------------------
Deno.test("faturas: uma por cartão de crédito, com bills, histórico, top compras e parcelas", () => {
  const card = account({
    id: "card",
    type: "CREDIT",
    name: "Nubank",
    balance: "1234.56" as unknown as number,
    credit_limit: 5000,
    available_credit_limit: 3000,
    bill_due_date: "2026-12-10",
  });
  const card2 = account({ id: "card2", type: "CREDIT", name: "Sem limite", balance: null });
  const hiddenCard = account({ id: "card3", type: "CREDIT", name: "Oculto", hidden: true });
  const bank = account({ id: "bank", type: "BANK" });
  const bills: CardBill[] = [
    { id: "b1", couple_id: "c1", bank_account_id: "card", external_id: "e1", due_date: "2026-10-10", total_amount: 900, minimum_payment: null },
    { id: "b2", couple_id: "c1", bank_account_id: "card", external_id: "e2", due_date: "2026-11-10", total_amount: "1100.10" as unknown as number, minimum_payment: 165 },
    { id: "b3", couple_id: "c1", bank_account_id: "card2", external_id: "e3", due_date: "2026-11-15", total_amount: 50, minimum_payment: null },
  ];
  const txs = [
    tx({ date: "2026-11-02", amount: 100, bank_account_id: "card", description: "A" }),
    tx({ date: "2026-11-03", amount: 600, bank_account_id: "card", description: "B", installment: "2/10" }),
    tx({ date: "2026-11-04", amount: 50, bank_account_id: "card", description: "C" }),
    tx({ date: "2026-11-05", amount: 70, bank_account_id: "card", description: "D" }),
    tx({ date: "2026-11-06", amount: 20, bank_account_id: "card", description: "E" }),
    tx({ date: "2026-11-07", amount: 10, bank_account_id: "card", description: "F" }),
    tx({ date: "2026-11-08", amount: 5000, bank_account_id: "card", description: "ignorado", ignored: true }),
    tx({ date: "2026-11-08", amount: 300, bank_account_id: "card", description: "estorno", type: "income" }),
    tx({ date: "2026-10-08", amount: 250, bank_account_id: "card", description: "Out" }),
    tx({ date: "2026-11-08", amount: 77, bank_account_id: "bank", description: "débito" }),
  ];
  const s = buildMonthSummary(input({ accounts: [bank, card2, card, hiddenCard], bills, transactions: txs }), "2026-11");
  assertEquals(s.invoices.length, 2);
  const inv = s.invoices[0];
  assert(inv);
  assertEquals(inv.account.id, "card");
  assertEquals(inv.currentBalance, 1234.56);
  assertEquals(inv.dueDate, "2026-12-10");
  assertEquals(inv.creditLimit, 5000);
  assertEquals(inv.availableLimit, 3000);
  assertEquals(inv.usedPct, 0.4);
  assertEquals(inv.monthSpend, 850);
  assertEquals(inv.monthCount, 6);
  assertEquals(inv.bills.map((b) => b.id), ["b2", "b1"]);
  assertEquals(inv.bills[0]?.total_amount, 1100.1);
  assertEquals(inv.history, [
    { month: "2026-11", total: 850 },
    { month: "2026-10", total: 250 },
  ]);
  assertEquals(inv.topPurchases.map((t) => t.description), ["B", "A", "D", "C", "E"]);
  assertEquals(inv.installments.map((t) => t.description), ["B"]);

  const inv2 = s.invoices[1];
  assert(inv2);
  assertEquals(inv2.account.id, "card2");
  assertEquals(inv2.currentBalance, 0);
  assertEquals(inv2.creditLimit, null);
  assertEquals(inv2.usedPct, null);
  assertEquals(inv2.dueDate, "2026-12-15"); // deduzido da última fatura (15/11) + 1 mês
  assertEquals(inv2.monthSpend, 0);
  assertEquals(inv2.bills.length, 1);
  assertEquals(inv2.history, []);
});

// ---------------------------------------------------------------------------
// Robustez
// ---------------------------------------------------------------------------
Deno.test("valores como string (numeric do PostgREST) e lixo não viram NaN", () => {
  const s = buildMonthSummary(
    input({
      transactions: [
        tx({ date: "2026-11-02", amount: "12.34" as unknown as number }),
        tx({ date: "2026-11-02", amount: "abc" as unknown as number }),
        tx({ date: "2026-11-02", amount: null as unknown as number }),
        tx({ date: "2026-11-02", amount: 0.1 }),
        tx({ date: "2026-11-02", amount: 0.2 }),
        tx({ date: "not-a-date", amount: 500 }),
      ],
      dates: [dateIdea({ date_time: "lixo", actual_cost: 50 }), dateIdea({ date_time: "2026-11-07T20:00:00Z", actual_cost: "abc" as unknown as number })],
    }),
    "2026-11",
  );
  assertEquals(day(s, "2026-11-02").total, 12.64);
  assertEquals(s.expense, 12.64);
  assertEquals(day(s, "2026-11-07").datesCost, 0);
  const json = JSON.stringify(s);
  assert(!json.includes("NaN"));
  assert(!json.includes("null,null"));
  assert(Number.isFinite(s.daily.avgPersonal));
});

Deno.test("transações do mês: mais recentes primeiro", () => {
  const s = buildMonthSummary(
    input({
      transactions: [
        tx({ id: "a", date: "2026-11-02", created_at: "2026-11-02T10:00:00Z" }),
        tx({ id: "b", date: "2026-11-20", created_at: "2026-11-20T10:00:00Z" }),
        tx({ id: "c", date: "2026-11-20", created_at: "2026-11-20T18:00:00Z" }),
        tx({ id: "d", date: "2026-10-30", created_at: "2026-10-30T18:00:00Z" }),
      ],
    }),
    "2026-11",
  );
  assertEquals(s.transactions.map((t) => t.id), ["c", "b", "a"]);
  assertEquals(day(s, "2026-11-20").transactions.map((t) => t.id), ["c", "b"]);
});

Deno.test("entrada vazia: tudo zerado e sem quebrar", () => {
  const s = buildMonthSummary(input(), "2026-11");
  assertEquals(s.month, "2026-11");
  assertEquals(s.income, 0);
  assertEquals(s.expense, 0);
  assertEquals(s.balance, 0);
  assertEquals(s.saved, 0);
  assertEquals(s.allocated, 0);
  assertEquals(s.availableToAllocate, 0);
  assertEquals(s.days.length, 30);
  assertEquals(s.days.filter((d) => d.status === "empty").length, 27);
  assertEquals(s.days.filter((d) => d.status === "future").length, 3);
  assertEquals(s.today?.date, "2026-11-27");
  assertEquals(s.daily.pending, []);
  // sem nenhum lançamento não há o que medir: nada de "20 dias no limite"
  assertEquals(s.daily.limitDays, 0);
  assertEquals(s.daily.daysOk, 0);
  assertEquals(s.daily.streak, 0);
  assertEquals(s.daily.avgPersonal, 0);
  assertEquals(s.relationship.spent, 0);
  assertEquals(s.relationship.budget, 1500);
  assertEquals(s.relationship.remaining, 1500);
  assertEquals(s.relationship.pct, 0);
  assertEquals(s.groups, []);
  assertEquals(s.delivery, null);
  assertEquals(s.ride, null);
  assertEquals(s.silly, { total: 0, count: 0, transactions: [] });
  assertEquals(s.previous, null);
  assertEquals(s.invoices, []);
  assertEquals(s.transactions, []);

  const other = buildMonthSummary(input(), "2026-10");
  assertEquals(other.today, null);
  assertEquals(other.days.length, 31);
});

// ---------------------------------------------------------------------------
// listAvailableMonths + formatação
// ---------------------------------------------------------------------------
Deno.test("listAvailableMonths: lançamentos + dates feitos + mês corrente, mais recente primeiro", () => {
  assertEquals(listAvailableMonths(input()), ["2026-11"]);
  const months = listAvailableMonths(
    input({
      transactions: [tx({ date: "2026-10-05" }), tx({ date: "2026-10-20" }), tx({ date: "2026-08-01" })],
      dates: [
        dateIdea({ date_time: "2026-10-01T01:00:00Z" }), // 30/set em SP
        dateIdea({ date_time: "2026-07-10T15:00:00Z", status: "idea" }),
        dateIdea({ date_time: null }),
      ],
    }),
  );
  assertEquals(months, ["2026-11", "2026-10", "2026-09", "2026-08"]);
});

Deno.test("formatadores", () => {
  assertEquals(nbsp(formatBRL(1234.5)), "R$ 1.234,50");
  assertEquals(nbsp(formatBRL(0)), "R$ 0,00");
  assertEquals(nbsp(formatBRL(-10)), "-R$ 10,00");
  assertEquals(nbsp(formatBRL(Number.NaN)), "R$ 0,00");
  assertEquals(nbsp(formatBRLCompact(1200)), "R$ 1,2 mil");
  assertEquals(nbsp(formatBRLCompact(1000)), "R$ 1 mil");
  assertEquals(nbsp(formatBRLCompact(15480)), "R$ 15,5 mil");
  assertEquals(nbsp(formatBRLCompact(850)), "R$ 850");
  assertEquals(nbsp(formatBRLCompact(9.6)), "R$ 10");
  assertEquals(nbsp(formatBRLCompact(0)), "R$ 0");
  assertEquals(nbsp(formatBRLCompact(2_500_000)), "R$ 2,5 mi");
  assertEquals(nbsp(formatBRLCompact(-1500)), "-R$ 1,5 mil");
  assertEquals(monthLabel("2026-11"), "novembro de 2026");
  assertEquals(monthLabel("2026-03"), "março de 2026");
  assertEquals(monthLabel("2026-11-01"), "novembro de 2026");
  assertEquals(weekdayShort(0), "dom");
  assertEquals(weekdayShort(3), "qua");
  assertEquals(weekdayShort(6), "sáb");
  assertEquals(dayOfMonth("2026-11-27"), 27);
  assertEquals(dayOfMonth("2026-11-05"), 5);
});

// ---------------------------------------------------------------------------
// Correções da revisão
// ---------------------------------------------------------------------------
Deno.test("date feito sem data/hora usa updated_at e entra no orçamento do casal", () => {
  const s = buildMonthSummary(
    input({ dates: [dateIdea({ date_time: null, status: "done", actual_cost: 180, updated_at: "2026-11-14T22:00:00.000Z" })] }),
    "2026-11"
  );
  assertEquals(s.relationship.datesCost, 180);
  assertEquals(s.days.find((d) => d.date === "2026-11-14")?.datesCost, 180);
});

Deno.test("só dates (sem lançamentos): sequência e dias no limite ficam em zero", () => {
  const s = buildMonthSummary(
    input({ dates: [dateIdea({ date_time: "2026-03-10T23:00:00.000Z", status: "done", actual_cost: 90 })] }),
    "2026-11"
  );
  assertEquals(s.daily.streak, 0);
  assertEquals(s.daily.daysOk, 0);
});

Deno.test("fatura aberta = lançamentos pendentes do cartão (não o saldo comprometido) e vencimento rola", () => {
  const card: BankAccount = {
    id: "card1", couple_id: "c1", connection_id: "conn1", external_id: "x", type: "CREDIT", subtype: "CREDIT_CARD",
    name: "PicPay", number_last4: "6021", balance: 2469, currency_code: "BRL", credit_limit: 2483,
    available_credit_limit: 14, bill_due_date: "2026-11-10", hidden: false, created_at: "", updated_at: "",
  };
  const s = buildMonthSummary(
    input({
      accounts: [card],
      transactions: [
        tx({ bank_account_id: "card1", status: "pending", amount: 249.7, date: "2026-10-31", description: "Cantina" }),
        tx({ bank_account_id: "card1", status: "pending", amount: 296.8, date: "2026-11-09", installment: "1/4" }),
        tx({ bank_account_id: "card1", status: "pending", amount: 1619.54, type: "income", ignored: true, date: "2026-11-06", description: "PAGAMENTO DE FATURA" }),
        tx({ bank_account_id: "card1", status: "posted", amount: 20.99, date: "2026-10-25", description: "99 food" }),
      ],
    }),
    "2026-11"
  );
  const inv = s.invoices[0]!;
  assertEquals(inv.currentBalance, 546.5);
  assertEquals(inv.committedBalance, 2469);
  assertEquals(inv.dueDate, "2026-12-10");
  assertEquals(inv.closingDate, "2026-12-03");
  assertEquals(inv.openItems.length, 2);
});

Deno.test("período livre: dias, totais, orçamento proporcional e rótulo", () => {
  const txs = [
    tx({ date: "2026-11-03", amount: 50 }),
    tx({ date: "2026-11-04", amount: 20 }),
    tx({ date: "2026-12-02", amount: 30 }),
    tx({ date: "2026-10-30", amount: 999 }), // fora
  ];
  const s = buildSummary(input({ transactions: txs, today: "2026-12-10" }), { range: { from: "2026-11-04", to: "2026-12-03" } });
  assertEquals(s.days.length, 30);
  assertEquals(s.days[0]?.date, "2026-11-04");
  assertEquals(s.days.at(-1)?.date, "2026-12-03");
  assertEquals(s.expense, 50);
  assertEquals(s.isFullMonth, false);
  assertEquals(s.label, "04 nov – 03 dez");
  // 27 dias de novembro (de 30) + 3 de dezembro (de 31) do orçamento de 1500
  assertEquals(s.relationship.budget, Math.round((1500 * 27 / 30 + 1500 * 3 / 31) * 100) / 100);
  assertEquals(s.cumulative[0]?.day, 1);
  assertEquals(rangeLabel({ from: "2026-11-01", to: "2026-11-30" }), "novembro de 2026");
});

Deno.test("filtro de contas: só o cartão, ou só manuais", () => {
  const card = account({ id: "card", type: "CREDIT", name: "PicPay" });
  const bank = account({ id: "bank", type: "BANK", name: "Itaú" });
  const txs = [
    tx({ bank_account_id: "card", amount: 40, description: "UBER *TRIP" }),
    tx({ bank_account_id: "bank", amount: 25, description: "UBER *TRIP" }),
    tx({ amount: 7, description: "Pão" }),
  ];
  const base = input({ accounts: [card, bank], transactions: txs });
  const onlyCard = buildSummary(base, { range: { from: "2026-11-01", to: "2026-11-30" }, accounts: { accountIds: ["card"], includeManual: false } });
  assertEquals(onlyCard.expense, 40);
  assertEquals(onlyCard.ride?.total, 40);
  const manual = buildSummary(base, { range: { from: "2026-11-01", to: "2026-11-30" }, accounts: { accountIds: [], includeManual: true } });
  assertEquals(manual.expense, 7);
  const all = buildSummary(base, { range: { from: "2026-11-01", to: "2026-11-30" }, accounts: null });
  assertEquals(all.expense, 72);
  assertEquals(all.ride?.total, 65);
});

Deno.test("entradas só da conta; estorno no cartão abate despesa; dinheiro na conta", () => {
  const card = account({ id: "card", type: "CREDIT", name: "PicPay Card" });
  const bank = account({ id: "bank", type: "BANK", name: "itau", balance: "2240.02" as unknown as number });
  const hidden = account({ id: "poup", type: "BANK", name: "Poupança", balance: 999, hidden: true });
  const s = buildMonthSummary(
    input({
      accounts: [card, bank, hidden],
      transactions: [
        tx({ bank_account_id: "bank", type: "income", amount: 4033, description: "Pix recebido" }),
        tx({ bank_account_id: "card", type: "income", amount: 50, description: "ESTORNO LOJA" }),
        tx({ bank_account_id: "card", amount: 300, description: "LOJA" }),
        tx({ bank_account_id: "card", type: "income", amount: 1619.54, ignored: true, description: "PAGAMENTO DE FATURA" }),
      ],
    }),
    "2026-11"
  );
  assertEquals(s.income, 4033);
  assertEquals(s.refunds, 50);
  assertEquals(s.expense, 250);
  assertEquals(s.cash.total, 2240.02);
  assertEquals(s.cash.accounts.length, 1);
});

// ---------------------------------------------------------------------------
// Regra do delivery (só nos dias liberados — padrão sábado e domingo)
// Novembro/2026: 21 = sáb, 22 = dom, 24 = ter, 25 = qua, 26 = qui, 27 = sex.
// ---------------------------------------------------------------------------
Deno.test("delivery rule: pedido em dia de semana é furo; sáb/dom é liberado", () => {
  const s = buildMonthSummary(
    input({
      settings: { ...SETTINGS, delivery_allowed_weekdays: [0, 6] },
      transactions: [
        tx({ description: "99 FOOD LTDA.", amount: 30, date: "2026-11-24" }),
        tx({ description: "IFD*Burger", amount: 45, date: "2026-11-25" }),
        tx({ description: "99 FOOD LTDA.", amount: 28, date: "2026-11-21" }),
        tx({ description: "iFood", amount: 40, date: "2026-11-22" }),
        tx({ description: "Padaria", amount: 12, date: "2026-11-26" }),
      ],
    }),
    "2026-11",
  );
  const r = s.deliveryRule;
  assert(r.active);
  assertEquals(r.allowedWeekdays, [0, 6]);
  assertEquals(r.breaks.length, 2);
  assertEquals(r.breakTotal, 75);
  assertEquals(r.allowedCount, 2);
  assertEquals(r.allowedTotal, 68);
  assertEquals(day(s, "2026-11-25").deliveryBreak, 45);
  assertEquals(day(s, "2026-11-21").deliveryBreak, 0);
  // furo mais recente: 25/11 (qua). Hoje 27 (sex): 26 e 27 limpos = 2.
  assertEquals(r.cleanStreak, 2);
});

Deno.test("delivery rule: desligada quando não há dias configurados", () => {
  const s = buildMonthSummary(
    input({
      settings: { ...SETTINGS, delivery_allowed_weekdays: null },
      transactions: [tx({ description: "99 FOOD", amount: 30, date: "2026-11-24" })],
    }),
    "2026-11",
  );
  assertEquals(s.deliveryRule.active, false);
  assertEquals(s.deliveryRule.breaks.length, 0);
  assertEquals(day(s, "2026-11-24").deliveryBreak, 0);
});

Deno.test("delivery rule: lançamento ignorado ou estorno não é furo", () => {
  const s = buildMonthSummary(
    input({
      settings: { ...SETTINGS, delivery_allowed_weekdays: [0, 6] },
      transactions: [
        tx({ description: "99 FOOD", amount: 30, date: "2026-11-24", ignored: true }),
        tx({ description: "99 FOOD estorno", amount: 30, date: "2026-11-24", type: "income" }),
      ],
    }),
    "2026-11",
  );
  assertEquals(s.deliveryRule.breaks.length, 0);
  assertEquals(s.deliveryRule.breakTotal, 0);
});
