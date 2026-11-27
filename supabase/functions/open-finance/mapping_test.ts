import { assertEquals } from "jsr:@std/assert@1";
import { buildCategoryIndex, mapTransaction, toLocalDate, last4 } from "./mapping.ts";

const cats = buildCategoryIndex([
  { id: "05000000", description: "Transfers" },
  { id: "05100000", description: "Credit card payment", parentId: "05000000" },
  { id: "04000000", description: "Same person transfer" },
  { id: "04030000", description: "Same person transfer - PIX", parentId: "04000000" },
  { id: "11000000", description: "Food and drinks" },
  { id: "11010000", description: "Eating out", parentId: "11000000" },
  { id: "19000000", description: "Transportation" },
  { id: "19050000", description: "Taxi and ride-hailing", parentId: "19000000" },
  { id: "01000000", description: "Income" },
  { id: "01010000", description: "Salary", parentId: "01000000" },
]);
const bank = { type: "BANK" as const };
const card = { type: "CREDIT" as const };
const tx = (o: Record<string, unknown>) => ({ id: "t", description: "X", amount: -10, date: "2026-11-20T02:30:00.000Z", ...o });

Deno.test("bank debit is expense, categorized by Pluggy tree", () => {
  const r = mapTransaction(bank, tx({ amount: -42.5, categoryId: "11010000", description: "RESTAURANTE BOM" }), cats)!;
  assertEquals([r.type, r.amount, r.category, r.ignored], ["expense", 42.5, "Alimentacao", false]);
});
Deno.test("date converted to Sao Paulo", () => {
  assertEquals(toLocalDate("2026-11-20T02:30:00.000Z"), "2026-11-19");
});
Deno.test("salary income", () => {
  const r = mapTransaction(bank, tx({ amount: 5000, categoryId: "01010000" }), cats)!;
  assertEquals([r.type, r.category], ["income", "Salario"]);
});
Deno.test("bill payment on bank is ignored", () => {
  const r = mapTransaction(bank, tx({ amount: -1200, categoryId: "05100000", description: "PAGAMENTO FATURA" }), cats)!;
  assertEquals(r.ignored, true);
});
Deno.test("same person transfer ignored", () => {
  assertEquals(mapTransaction(bank, tx({ amount: -300, categoryId: "04030000" }), cats)!.ignored, true);
});
Deno.test("card purchase positive = expense, installment", () => {
  const r = mapTransaction(card, tx({ amount: 159.2, description: "UBER *TRIP", creditCardMetadata: { installmentNumber: 2, totalInstallments: 5 } }), cats)!;
  assertEquals([r.type, r.category, r.installment, r.ignored], ["expense", "Transporte", "2/5", false]);
});
Deno.test("card payment received ignored", () => {
  const r = mapTransaction(card, tx({ amount: -800, description: "PAGAMENTO RECEBIDO" }), cats)!;
  assertEquals(r.ignored, true);
});
Deno.test("card refund counts as income", () => {
  const r = mapTransaction(card, tx({ amount: -55.9, description: "ESTORNO NETFLIX.COM" }), cats)!;
  assertEquals([r.type, r.ignored, r.category], ["income", false, "Assinaturas"]);
});
Deno.test("fallback by description + pending", () => {
  const r = mapTransaction(bank, tx({ amount: -20, description: "DROGARIA SAO PAULO", status: "PENDING" }), cats)!;
  assertEquals([r.category, r.status], ["Saude", "pending"]);
});
Deno.test("unknown -> Outros; zero skipped; last4", () => {
  assertEquals(mapTransaction(bank, tx({ description: "QWERTY" }), cats)!.category, "Outros");
  assertEquals(mapTransaction(bank, tx({ amount: 0 }), cats), null);
  assertEquals(last4("1234-5678 9"), "6789");
});
