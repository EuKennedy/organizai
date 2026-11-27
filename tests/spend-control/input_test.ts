import { assertEquals } from "jsr:@std/assert@1";
import { errorMessage, parseMoney, parseMoneyOrNaN } from "../../src/lib/spend-control/input";

Deno.test("parseMoney: formatos brasileiros", () => {
  assertEquals(parseMoney("1500"), 1500);
  assertEquals(parseMoney("1.500"), 1500);
  assertEquals(parseMoney("1.500,50"), 1500.5);
  assertEquals(parseMoney("12.345.678"), 12345678);
  assertEquals(parseMoney("89,90"), 89.9);
  assertEquals(parseMoney("12.5"), 12.5);
  assertEquals(parseMoney("1500.50"), 1500.5);
  assertEquals(parseMoney("R$ 50"), 50);
  assertEquals(parseMoney("0"), 0);
  assertEquals(parseMoney("-20"), 20);
});

Deno.test("parseMoney: inválidos viram null / NaN", () => {
  assertEquals(parseMoney(""), null);
  assertEquals(parseMoney("abc"), null);
  assertEquals(parseMoney("1,2,3"), null);
  assertEquals(parseMoney("."), null);
  assertEquals(Number.isNaN(parseMoneyOrNaN("")), true);
  assertEquals(parseMoneyOrNaN("10,10"), 10.1);
});

Deno.test("errorMessage: usa a mensagem do Error ou o fallback", () => {
  assertEquals(errorMessage(new Error("x")), "x");
  assertEquals(errorMessage("x", "fallback"), "fallback");
  assertEquals(errorMessage(new Error("")), "Não deu certo. Tenta de novo?");
});
