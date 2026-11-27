import { assertEquals } from "jsr:@std/assert@1";
import {
  extractInstallment,
  parseBRLAmount,
  parseInvoice,
  parseInvoiceCsv,
  parseInvoiceOfx,
  parseInvoiceText,
  resolveDate,
  summarizeParsed,
} from "../../src/lib/spend-control/import/parse.ts";
import { categorizeDescription } from "../../src/lib/spend-control/import/categorize.ts";

const opts = { dueDate: "2026-12-10" };

Deno.test("valores em real", () => {
  assertEquals(parseBRLAmount("1.234,56"), 1234.56);
  assertEquals(parseBRLAmount("R$ 12,90"), 12.9);
  assertEquals(parseBRLAmount("-12,90"), -12.9);
  assertEquals(parseBRLAmount("12,90-"), -12.9);
  assertEquals(parseBRLAmount("1,234.56"), 1234.56);
  assertEquals(parseBRLAmount("abc"), null);
});

Deno.test("ano pelo vencimento", () => {
  assertEquals(resolveDate(5, 11, null, "2026-12-10"), "2026-11-05");
  assertEquals(resolveDate(28, 12, null, "2027-01-10"), "2026-12-28");
  assertEquals(resolveDate(31, 2, null, "2026-03-10"), null);
});

Deno.test("parcela no fim da descrição", () => {
  assertEquals(extractInstallment("MAGAZINE LUIZA PARC 02/10"), { description: "MAGAZINE LUIZA", installment: "2/10" });
  assertEquals(extractInstallment("NETSHOES 3/6"), { description: "NETSHOES", installment: "3/6" });
  assertEquals(extractInstallment("UBER TRIP").installment, null);
});

Deno.test("texto colado / PDF", () => {
  const text = `
FATURA BRASILCARD
Vencimento 10/12/2026
Data Descrição Valor
12/11 UBER *TRIP HELP.UBER.COM 23,90
13/11 IFOOD *RESTAURANTE 45,00
15/11 MAGAZINE LUIZA PARC 02/10 199,90
20/11 PAGAMENTO EFETUADO -1.500,00
21/11 ESTORNO LOJA X 30,00 C
Total da fatura 238,80
`;
  const rows = parseInvoiceText(text, opts);
  assertEquals(rows.length, 5);
  assertEquals(rows[0]?.date, "2026-11-12");
  assertEquals(rows[0]?.kind, "expense");
  assertEquals(rows[2]?.installment, "2/10");
  assertEquals(rows[3]?.kind, "payment");
  assertEquals(rows[4]?.kind, "credit");
  assertEquals(summarizeParsed(rows).total, 238.8);
  // reimportar o mesmo texto gera os mesmos ids (dedup)
  assertEquals(parseInvoiceText(text, opts).map((r) => r.fingerprint), rows.map((r) => r.fingerprint));
});

Deno.test("compras iguais no mesmo dia viram duas", () => {
  const rows = parseInvoiceText("05/11 CAFE 5,00\n05/11 CAFE 5,00", opts);
  assertEquals(rows.length, 2);
  assertEquals(rows[0]?.fingerprint !== rows[1]?.fingerprint, true);
});

Deno.test("CSV com cabeçalho", () => {
  const csv = "Data;Estabelecimento;Valor;Parcela\n12/11/2026;UBER TRIP;23,90;\n15/11/2026;MAGALU;199,90;2/10\n";
  const rows = parseInvoiceCsv(csv, opts);
  assertEquals(rows.length, 2);
  assertEquals(rows[1]?.installment, "2/10");
  assertEquals(rows[0]?.amount, 23.9);
});

Deno.test("OFX de cartão", () => {
  const ofx = `<OFX><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261112<TRNAMT>-23.90<FITID>abc1<NAME>UBER TRIP</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261120<TRNAMT>1500.00<FITID>abc2<NAME>PAGAMENTO RECEBIDO</STMTTRN></OFX>`;
  const rows = parseInvoiceOfx(ofx, opts);
  assertEquals(rows.length, 2);
  assertEquals(rows[0]?.kind, "expense");
  assertEquals(rows[0]?.fingerprint, "ofx-abc1");
  assertEquals(rows[1]?.kind, "payment");
  assertEquals(parseInvoice(ofx, opts).length, 2);
});

Deno.test("categoria pela descrição", () => {
  assertEquals(categorizeDescription("UBER *TRIP"), "Transporte");
  assertEquals(categorizeDescription("IFOOD *LANCHE"), "Alimentacao");
  assertEquals(categorizeDescription("MERCADO LIVRE"), "Compras");
  assertEquals(categorizeDescription("XYZ"), "Outros");
});

Deno.test("texto copiado do print do app (blocos com mês por extenso e horário)", () => {
  const text = `16:43
Resumo de Fatura
Cartão Principal R$ 731,78
IFD*IFOOD
23 NOV 2026 - 07:58:00
R$ 5,95
DL *99 RIDE
20 NOV 2026 - 15:03:00
R$ 12,70
99FOOD
*RESTAURANTE
PONTO
20 NOV 2026 - 13:22:00
R$ 18,98
99FOOD *BURGER KING - BIA R$ 28,98
19 NOV 2026 - 19:46:00
Pagar Fatura`;
  const rows = parseInvoice(text, { dueDate: "2026-12-10" });
  assertEquals(rows.length, 4);
  assertEquals(rows[0]?.description, "IFD*IFOOD");
  assertEquals(rows[0]?.date, "2026-11-23");
  assertEquals(rows[0]?.time, "07:58");
  assertEquals(rows[2]?.description, "99FOOD *RESTAURANTE PONTO");
  assertEquals(rows[2]?.amount, 18.98);
  assertEquals(rows[3]?.amount, 28.98);
  assertEquals(rows[3]?.description, "99FOOD *BURGER KING - BIA");
});
