/**
 * "Dados até": mostra até quando cada conta tem lançamento no painel e avisa
 * quando uma conta parou de mandar (banco atrasado, PicPay travado no
 * MeuPluggy, cartão importado que precisa de fatura nova). Sem isso o painel
 * parece parado e ninguém confia nele.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock, FileUp } from "lucide-react";
import { buildFreshness, type AccountFreshness } from "@/lib/spend-control/freshness";
import type { SpendControlApi } from "@/lib/spend-control/types";
import { shortName } from "@/lib/spend-control/account-name";
import { cn } from "@/lib/utils";

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

function dayLabel(date: string, today: string): string {
  const diff = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000);
  if (diff === 0) return "hoje";
  if (diff === 1) return "ontem";
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}

function syncTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(d);
}

function lastText(a: AccountFreshness, today: string): string {
  if (!a.lastDate) return "nenhum lançamento ainda";
  return `${dayLabel(a.lastDate, today)}${a.lastTime ? ` às ${a.lastTime}` : ""}`;
}

function warning(a: AccountFreshness): string | null {
  if (a.status === "ok") return null;
  if (a.manual) return "Cartão fora do Open Finance: importe a fatura nova pra entrar o que você gastou.";
  if (a.status === "empty") return "Ainda não chegou nada dessa conta.";
  return "Nada novo do banco há dias. Se você usou, abra o app MeuPluggy e atualize essa conta.";
}

export function FreshnessBar({ api, onImport }: { api: SpendControlApi; onImport: () => void }) {
  const [open, setOpen] = useState(false);
  const today = api.input.today;
  const list = useMemo(
    () => buildFreshness({ accounts: api.input.accounts, transactions: api.input.transactions, today }),
    [api.input.accounts, api.input.transactions, today],
  );
  if (list.length === 0) return null;

  const warnings = list.filter((a) => a.status !== "ok").length;
  const newest = list
    .filter((a) => !a.manual && a.lastDate)
    .sort((a, b) => `${b.lastDate}${b.lastTime ?? ""}`.localeCompare(`${a.lastDate}${a.lastTime ?? ""}`))[0];
  const synced = syncTime(api.lastBankSync);
  const names = new Map(api.input.accounts.map((acc) => [acc.id, shortName(acc)]));

  return (
    <section className="sc-glass-lite mt-3 rounded-2xl" aria-label="Até quando os dados vão">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--sc-neon)]"
      >
        <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="text-muted-foreground">Gastos até </span>
          <span className="font-semibold">{newest ? lastText(newest, today) : "—"}</span>
          {warnings > 0 && (
            <span className="ml-1.5 inline-flex items-center gap-1 font-semibold text-[var(--sc-warn)]">
              <AlertTriangle className="size-3" aria-hidden />
              {warnings} {warnings === 1 ? "aviso" : "avisos"}
            </span>
          )}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div className="space-y-2 px-3 pb-3">
          <ul className="space-y-1.5">
            {list.map((a) => {
              const warn = warning(a);
              return (
                <li key={a.id} className="flex items-start gap-2 text-xs">
                  {warn ? (
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-[var(--sc-warn)]" aria-hidden />
                  ) : (
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[var(--sc-ok)]" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{names.get(a.id) ?? a.name}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {a.type === "CREDIT" ? "cartão" : "conta"} · {a.manual ? "importado até " : "último gasto "}
                      {lastText(a, today)}
                    </span>
                    {warn && <span className="mt-0.5 block text-[var(--sc-warn)]">{warn}</span>}
                    {warn && a.manual && (
                      <button
                        type="button"
                        onClick={onImport}
                        className="mt-1 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[var(--sc-neon-soft)] px-3 text-xs font-semibold text-[var(--sc-neon-ink)]"
                      >
                        <FileUp className="size-3.5" aria-hidden /> Importar fatura
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Os bancos mandam os gastos com 1 a 2 dias de atraso. O painel busca no banco a cada 2 horas
            {synced ? ` (última busca: ${synced})` : ""}.
          </p>
        </div>
      )}
    </section>
  );
}
