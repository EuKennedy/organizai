/**
 * Regra do delivery: pedir só nos dias liberados (padrão sábado e domingo).
 * Mostra os furos do período com quanto saiu, o que foi no fim de semana e
 * quantos dias úteis seguidos sem delivery.
 */
import { Bike, Flame, PartyPopper } from "lucide-react";
import { GlassBadge, GlassCard, SectionTitle } from "@/components/spend-control/glass";
import { dayOfMonth, formatBRL, weekdayShort } from "@/lib/spend-control/engine";
import type { MonthSummary } from "@/lib/spend-control/types";
import { cn } from "@/lib/utils";

const DAY_NAMES = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function allowedText(days: number[]): string {
  const set = [...days].sort((a, b) => a - b);
  if (set.length === 2 && set[0] === 0 && set[1] === 6) return "no fim de semana";
  // sábado e domingo no fim da lista
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.includes(d));
  return `só ${order.map((d) => DAY_NAMES[d]).join(", ")}`;
}

function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function DeliveryRuleCard({
  summary,
  onOpenDay,
}: {
  summary: MonthSummary;
  onOpenDay: (date: string) => void;
}) {
  const rule = summary.deliveryRule;
  if (!rule.active) return null;
  const clean = rule.breaks.length === 0;
  const when = allowedText(rule.allowedWeekdays);
  const shown = rule.breaks.slice(0, 8);

  return (
    <GlassCard glow={clean ? undefined : "warn"} className="p-4 sm:p-5" role="region" aria-label="Regra do delivery">
      <SectionTitle
        as="h3"
        title="Delivery"
        accent={when}
        action={
          <GlassBadge tone={rule.cleanStreak > 0 ? "accent" : "neutral"} icon={<Flame />}>
            {rule.cleanStreak} {rule.cleanStreak === 1 ? "dia útil" : "dias úteis"} sem pedir
          </GlassBadge>
        }
      />

      {clean ? (
        <p className="mt-3 flex items-start gap-2 text-sm">
          <PartyPopper className="mt-0.5 size-4 shrink-0 text-[var(--sc-ok)]" aria-hidden />
          <span>
            Nenhum delivery fora do combinado em <span className="font-semibold">{summary.label}</span>.
            {rule.allowedCount > 0 && (
              <span className="text-muted-foreground">
                {" "}
                No fim de semana: {rule.allowedCount} {rule.allowedCount === 1 ? "pedido" : "pedidos"}, {formatBRL(rule.allowedTotal)}.
              </span>
            )}
          </span>
        </p>
      ) : (
        <>
          <p className="mt-3 text-sm">
            <span className="font-semibold text-[var(--sc-warn)]">
              Furou {rule.breaks.length} {rule.breaks.length === 1 ? "vez" : "vezes"}
            </span>
            <span className="text-muted-foreground"> · </span>
            <span className="sc-num font-semibold">{formatBRL(rule.breakTotal)}</span>
            <span className="text-muted-foreground"> que podiam ter ficado no bolso.</span>
          </p>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {shown.map((tx) => (
              <li key={tx.id}>
                <button
                  type="button"
                  onClick={() => onOpenDay(tx.date)}
                  className={cn(
                    "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold",
                    "bg-[color-mix(in_oklab,var(--sc-warn)_14%,transparent)] text-[var(--sc-warn)]",
                  )}
                  aria-label={`Abrir ${weekdayShort(weekdayOf(tx.date))} ${dayOfMonth(tx.date)}: ${tx.label}, ${formatBRL(tx.amount)}`}
                >
                  <Bike className="size-3.5" aria-hidden />
                  {weekdayShort(weekdayOf(tx.date))} {dayOfMonth(tx.date)}
                  <span className="sc-num">{formatBRL(tx.amount)}</span>
                </button>
              </li>
            ))}
            {rule.breaks.length > shown.length && (
              <li className="self-center text-xs text-muted-foreground">+ {rule.breaks.length - shown.length}</li>
            )}
          </ul>
          {rule.allowedCount > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              No fim de semana: {rule.allowedCount} {rule.allowedCount === 1 ? "pedido" : "pedidos"}, {formatBRL(rule.allowedTotal)} (tá liberado).
            </p>
          )}
        </>
      )}
    </GlassCard>
  );
}
