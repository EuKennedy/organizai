/**
 * DEV-ONLY demo data for visual preview. Never imported by production routes.
 *
 * Hook que devolve um SpendControlApi em memória (useState), pra rota de
 * prévia do Controle de Gastos ser totalmente interativa sem Supabase.
 */
import { useMemo, useState } from "react";
import type { FinancialGoal, GoalItem } from "../../types";
import { buildDemoGoals, buildDemoInput, buildDemoItems, createDemoApi } from "./fixtures";
import type { SpendControlApi, SpendInput } from "./types";

/** `today` no formato yyyy-mm-dd; o cenário cobre 2026-10-01 → today (ex.: "2026-11-27"). */
export function useDemoSpendControl(today: string): SpendControlApi {
  const [input, setInput] = useState<SpendInput>(() => buildDemoInput(today));
  const [goals, setGoals] = useState<FinancialGoal[]>(() => buildDemoGoals(today));
  const [items, setItems] = useState<GoalItem[]>(() => buildDemoItems());
  return useMemo(() => createDemoApi(input, setInput, { goals, setGoals, items, setItems }), [input, goals, items]);
}
