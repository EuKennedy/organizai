// Testes do "dados até" (até quando cada conta tem lançamento).
// Rodar: deno test --sloppy-imports tests/spend-control/freshness_test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { buildFreshness } from "../../src/lib/spend-control/freshness.ts";
import type { BankAccount, Transaction } from "../../src/types/index.ts";

function account(over: Partial<BankAccount>): BankAccount {
  return {
    id: "a", couple_id: "c1", connection_id: "conn1", external_id: "e", type: "BANK", subtype: null, name: "Conta",
    number_last4: null, balance: 0, currency_code: "BRL", credit_limit: null, available_credit_limit: null,
    bill_due_date: null, hidden: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    ...over,
  };
}
let n = 0;
function tx(over: Partial<Transaction>): Transaction {
  n++;
  return { id: `t${n}`, user_id: "u", amount: 10, category: "Outros", description: "", date: "2026-11-20", type: "expense", created_at: "2026-11-20T12:00:00Z", ...over };
}

Deno.test("freshness: data e hora do último lançamento por conta, com aviso de parado", () => {
  const accounts = [
    account({ id: "itau", name: "itau" }),
    account({ id: "pp", name: "PIC PAY MASTERCARD PLATINUM", type: "CREDIT" }),
    account({ id: "bc", name: "Brasilcard", type: "CREDIT", connection_id: null, manual: true }),
    account({ id: "old", name: "Escondida", hidden: true }),
  ];
  const transactions = [
    tx({ bank_account_id: "itau", date: "2026-11-30", occurred_at: "2026-12-01T01:30:29Z" }),
    tx({ bank_account_id: "itau", date: "2026-11-29" }),
    tx({ bank_account_id: "pp", date: "2026-11-26" }),
    tx({ bank_account_id: "bc", date: "2026-11-23" }),
    tx({ bank_account_id: "old", date: "2026-10-01" }),
  ];
  const f = buildFreshness({ accounts, transactions, today: "2026-12-02" });
  assertEquals(f.map((a) => a.id), ["itau", "pp", "bc"]);
  const [itau, pp, bc] = f;
  assertEquals(itau.lastDate, "2026-11-30");
  assertEquals(itau.lastTime, "22:30");
  assertEquals(itau.daysSince, 2);
  assertEquals(itau.status, "ok");
  assertEquals(pp.daysSince, 6);
  assertEquals(pp.status, "stale");
  assertEquals(bc.manual, true);
  assertEquals(bc.status, "stale");
});

Deno.test("freshness: conta sem nenhum lançamento fica 'empty'", () => {
  const f = buildFreshness({ accounts: [account({ id: "x" })], transactions: [], today: "2026-12-02" });
  assertEquals(f[0].status, "empty");
  assertEquals(f[0].lastDate, null);
});

Deno.test("freshness: manual só vira aviso depois de 5 dias; banco depois de 3", () => {
  const accounts = [account({ id: "b" }), account({ id: "m", manual: true, connection_id: null })];
  const transactions = [tx({ bank_account_id: "b", date: "2026-11-30" }), tx({ bank_account_id: "m", date: "2026-11-28" })];
  const f = buildFreshness({ accounts, transactions, today: "2026-12-02" });
  assertEquals(f.find((a) => a.id === "b")?.status, "ok"); // 2 dias
  assertEquals(f.find((a) => a.id === "m")?.status, "ok"); // 4 dias
  const g = buildFreshness({ accounts, transactions, today: "2026-12-03" });
  assertEquals(g.find((a) => a.id === "b")?.status, "stale"); // 3 dias
  assertEquals(g.find((a) => a.id === "m")?.status, "stale"); // 5 dias
});
