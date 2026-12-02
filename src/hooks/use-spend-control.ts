/**
 * Controle de Gastos — hook de dados.
 *
 * Junta as fontes que já existem (transações, metas, Open Finance, dates) com
 * as tabelas novas da migration v18 (spend_settings, spend_months, day_reviews,
 * leisure_plans, card_bills) e expõe o contrato `SpendControlApi`.
 *
 * Não importa o engine: só entrega o `input` memoizado; quem calcula é a página.
 * Se a migration v18 ainda não rodou, as tabelas novas falham "macio": loga uma
 * vez e o painel segue com config padrão e listas vazias.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useCouple } from "@/hooks/use-couple";
import { useDates } from "@/hooks/use-dates";
import { useGoals, useTransactions } from "@/hooks/use-finance";
import { useOpenFinance } from "@/hooks/use-open-finance";
import { useRealtimeRefetch } from "@/hooks/use-realtime";
import {
  DEFAULT_SPEND_SETTINGS,
  type CardBill,
  type DayReview,
  type LeisurePlan,
  type SpendControlApi,
  type SpendInput,
  type SpendMonth,
  type SpendSettings,
  type WishlistCategoryOption,
} from "@/lib/spend-control/types";

const SPEND_TABLES = ["spend_settings", "spend_months", "day_reviews", "leisure_plans", "card_bills"];

type Row = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Helpers puros
// ---------------------------------------------------------------------------

/** "Hoje" em America/Sao_Paulo, yyyy-mm-dd (en-CA formata nesse padrão). */
function todayInSaoPaulo(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${d.getFullYear()}-${mm}-${dd}`;
  }
}

const warnedTables = new Set<string>();
function warnOnce(table: string, message: string) {
  if (warnedTables.has(table)) return;
  warnedTables.add(table);
  console.warn(
    `[spend-control] não consegui ler "${table}" (${message}). A migration v18 já foi aplicada? Seguindo com o padrão.`
  );
}

function num(v: unknown, fallback = 0): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}
function strOrNull(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
/** Colunas `date` chegam yyyy-mm-dd; corta por segurança se vier timestamp. */
function day(v: unknown): string {
  return str(v).slice(0, 10);
}
function dayOrNull(v: unknown): string | null {
  return typeof v === "string" && v ? v.slice(0, 10) : null;
}
function cleanText(v: string | null | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}
/** Aceita "yyyy-mm" ou "yyyy-mm-dd" e devolve o 1º dia do mês. */
function monthKey(month: string): string {
  return `${month.slice(0, 7)}-01`;
}

function defaultSettings(coupleId: string): SpendSettings {
  return { couple_id: coupleId, ...DEFAULT_SPEND_SETTINGS };
}

function normalizeSettings(r: Row, coupleId: string): SpendSettings {
  const weekdays = Array.isArray(r.limit_weekdays)
    ? r.limit_weekdays.map((w) => Number(w)).filter((w) => Number.isInteger(w) && w >= 0 && w <= 6)
    : DEFAULT_SPEND_SETTINGS.limit_weekdays;
  const excluded = Array.isArray(r.daily_limit_excluded_categories)
    ? r.daily_limit_excluded_categories.map((c) => String(c))
    : DEFAULT_SPEND_SETTINGS.daily_limit_excluded_categories;
  return {
    couple_id: coupleId,
    weekday_daily_limit: num(r.weekday_daily_limit, DEFAULT_SPEND_SETTINGS.weekday_daily_limit),
    limit_weekdays: weekdays,
    relationship_monthly_budget: num(
      r.relationship_monthly_budget,
      DEFAULT_SPEND_SETTINGS.relationship_monthly_budget
    ),
    leisure_monthly_budget: num(r.leisure_monthly_budget, DEFAULT_SPEND_SETTINGS.leisure_monthly_budget),
    daily_limit_excluded_categories: excluded,
    // coluna nova (v27): sem ela, vale o padrão (sábado e domingo); null = regra desligada
    delivery_allowed_weekdays: !("delivery_allowed_weekdays" in r)
      ? DEFAULT_SPEND_SETTINGS.delivery_allowed_weekdays
      : Array.isArray(r.delivery_allowed_weekdays)
        ? r.delivery_allowed_weekdays.map((w) => Number(w)).filter((w) => Number.isInteger(w) && w >= 0 && w <= 6)
        : null,
    updated_at: strOrNull(r.updated_at) ?? undefined,
  };
}

function normalizeMonth(r: Row): SpendMonth {
  return {
    id: str(r.id),
    couple_id: str(r.couple_id),
    month: day(r.month),
    leisure_budget: numOrNull(r.leisure_budget),
    relationship_budget: numOrNull(r.relationship_budget),
    saved_override: numOrNull(r.saved_override),
    note: strOrNull(r.note),
  };
}

function normalizeReview(r: Row): DayReview {
  return {
    id: str(r.id),
    couple_id: str(r.couple_id),
    date: day(r.date),
    justification: strOrNull(r.justification),
    relationship: r.relationship === true,
    relationship_note: strOrNull(r.relationship_note),
  };
}

function normalizePlan(r: Row): LeisurePlan {
  return {
    id: str(r.id),
    couple_id: str(r.couple_id),
    month: day(r.month),
    name: str(r.name),
    emoji: strOrNull(r.emoji),
    amount: num(r.amount),
    planned_date: dayOrNull(r.planned_date),
    done: r.done === true,
    created_at: str(r.created_at),
  };
}

function normalizeBill(r: Row): CardBill {
  return {
    id: str(r.id),
    couple_id: str(r.couple_id),
    bank_account_id: str(r.bank_account_id),
    external_id: str(r.external_id),
    due_date: day(r.due_date),
    total_amount: num(r.total_amount),
    minimum_payment: numOrNull(r.minimum_payment),
  };
}

/** Linhas de uma resposta do PostgREST, ou null (com aviso único) se a tabela falhou. */
function rowsOf(table: string, res: { data: unknown; error: { message: string } | null }): Row[] | null {
  if (res.error) {
    warnOnce(table, res.error.message);
    return null;
  }
  return Array.isArray(res.data) ? (res.data as Row[]) : [];
}

/**
 * Data do depósito em meta: mês que já passou → último dia dele, meio-dia em
 * São Paulo (o engine conta o depósito naquele mês). Mês atual/futuro → agora.
 */
function depositDateFor(month: string | undefined, today: string): string | undefined {
  if (!month || !/^\d{4}-\d{2}/.test(month)) return undefined;
  const key = month.slice(0, 7);
  if (key >= today.slice(0, 7)) return undefined;
  const [y, m] = key.split("-").map(Number);
  if (!y || !m) return undefined;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${key}-${String(lastDay).padStart(2, "0")}T12:00:00-03:00`;
}

let tmpSeq = 0;
function tmpId(prefix: string): string {
  tmpSeq += 1;
  return `tmp-${prefix}-${tmpSeq}`;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------
export function useSpendControl(): SpendControlApi {
  const { user } = useAuth();
  const { couple, loading: coupleLoading } = useCouple();
  const coupleId = couple?.id ?? null;
  const userId = user?.id ?? null;

  const tx = useTransactions();
  const goalsApi = useGoals();
  const bank = useOpenFinance();
  const datesApi = useDates();

  // --- "hoje": calculado uma vez por mount, atualizado quando a aba volta ---
  const [today, setToday] = useState<string>(todayInSaoPaulo);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      setToday(todayInSaoPaulo());
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  // --- tabelas da v18 ---
  const [settingsRow, setSettingsRow] = useState<SpendSettings | null>(null);
  const [months, setMonths] = useState<SpendMonth[]>([]);
  const [reviews, setReviews] = useState<DayReview[]>([]);
  const [plans, setPlans] = useState<LeisurePlan[]>([]);
  const [bills, setBills] = useState<CardBill[]>([]);
  /** id do casal cujas tabelas v18 já carregaram ao menos uma vez */
  const [spendLoadedFor, setSpendLoadedFor] = useState<string | null>(null);

  const fetchSpend = useCallback(async () => {
    if (!coupleId) return;
    try {
      const [sRes, mRes, rRes, pRes, bRes] = await Promise.all([
        supabase.from("spend_settings").select("*").eq("couple_id", coupleId).maybeSingle(),
        supabase.from("spend_months").select("*").eq("couple_id", coupleId).order("month", { ascending: false }),
        supabase.from("day_reviews").select("*").eq("couple_id", coupleId).order("date", { ascending: false }),
        supabase
          .from("leisure_plans")
          .select("*")
          .eq("couple_id", coupleId)
          .order("created_at", { ascending: true }),
        supabase.from("card_bills").select("*").eq("couple_id", coupleId).order("due_date", { ascending: false }),
      ]);

      // Leitura que falhou mantém o que já estava carregado: zerar aqui faria
      // o próximo "salvar" sobrescrever a configuração real com o padrão.
      if (sRes.error) {
        warnOnce("spend_settings", sRes.error.message);
      } else {
        setSettingsRow(sRes.data ? normalizeSettings(sRes.data as Row, coupleId) : null);
      }
      const monthsRows = rowsOf("spend_months", mRes);
      if (monthsRows) setMonths(monthsRows.map(normalizeMonth));
      const reviewRows = rowsOf("day_reviews", rRes);
      if (reviewRows) setReviews(reviewRows.map(normalizeReview));
      const planRows = rowsOf("leisure_plans", pRes);
      if (planRows) setPlans(planRows.map(normalizePlan));
      const billRows = rowsOf("card_bills", bRes);
      if (billRows) setBills(billRows.map(normalizeBill));
    } catch (err) {
      console.error("[spend-control] fetch failed", err);
    } finally {
      setSpendLoadedFor(coupleId);
    }
  }, [coupleId]);

  useEffect(() => {
    void fetchSpend();
  }, [fetchSpend]);

  useRealtimeRefetch(coupleId, SPEND_TABLES, fetchSpend);

  // --- loading só na PRIMEIRA carga (refetch de realtime/sync não pisca a tela) ---
  const sourcesLoading = tx.loading || goalsApi.loading || bank.loading || datesApi.loading;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  if (coupleId && readyFor !== coupleId && spendLoadedFor === coupleId && !sourcesLoading) {
    setReadyFor(coupleId);
  }
  const loading = coupleLoading || (coupleId !== null && readyFor !== coupleId);

  // --- input memoizado pro engine ---
  const settings = useMemo<SpendSettings>(
    () => settingsRow ?? defaultSettings(coupleId ?? ""),
    [settingsRow, coupleId]
  );

  const { transactions } = tx;
  const { accounts } = bank;
  const { dates } = datesApi;
  const { deposits, goals, depositsByGoal, itemsByGoal } = goalsApi;

  const input = useMemo<SpendInput>(
    () => ({
      transactions,
      accounts,
      dates,
      settings,
      months,
      reviews,
      leisurePlans: plans,
      bills,
      goalDeposits: deposits,
      today,
    }),
    [transactions, accounts, dates, settings, months, reviews, plans, bills, deposits, today]
  );

  // --- valores mais recentes pras mutations (callbacks estáveis) ---
  const latest = useRef({ tx, goalsApi, bank, datesApi, settings, months, reviews, plans });
  useEffect(() => {
    latest.current = { tx, goalsApi, bank, datesApi, settings, months, reviews, plans };
  });

  const requireSession = useCallback((): { coupleId: string; userId: string } => {
    if (!coupleId || !userId) throw new Error("Você precisa estar logado pra fazer isso.");
    return { coupleId, userId };
  }, [coupleId, userId]);

  // ------------------------------------------------------------------ settings
  const updateSettings = useCallback<SpendControlApi["updateSettings"]>(
    async (patch) => {
      const s = requireSession();
      const prev = latest.current.settings;
      const next: SpendSettings = { ...prev, ...patch, couple_id: s.coupleId };
      latest.current.settings = next;
      setSettingsRow(next);
      // Upsert só das colunas do patch: se a linha não existe, o banco completa
      // o resto com os defaults; se existe, só o que mudou é sobrescrito.
      const { error } = await supabase
        .from("spend_settings")
        .upsert({ couple_id: s.coupleId, ...patch }, { onConflict: "couple_id" });
      if (error) {
        await fetchSpend();
        throw new Error(error.message);
      }
    },
    [requireSession, fetchSpend]
  );

  // -------------------------------------------------------------------- months
  const upsertMonth = useCallback<SpendControlApi["upsertMonth"]>(
    async (month, patch) => {
      const s = requireSession();
      const key = monthKey(month);
      const existing = latest.current.months.find((m) => m.month === key);
      const optimistic: SpendMonth = {
        id: existing?.id ?? tmpId("month"),
        couple_id: s.coupleId,
        month: key,
        leisure_budget: existing?.leisure_budget ?? null,
        relationship_budget: existing?.relationship_budget ?? null,
        saved_override: existing?.saved_override ?? null,
        note: existing?.note ?? null,
        ...patch,
      };
      const apply = (row: SpendMonth) => (list: SpendMonth[]) =>
        list.some((m) => m.month === key) ? list.map((m) => (m.month === key ? row : m)) : [row, ...list];
      latest.current.months = apply(optimistic)(latest.current.months);
      setMonths(apply(optimistic));

      const { data, error } = await supabase
        .from("spend_months")
        .upsert({ couple_id: s.coupleId, month: key, ...patch }, { onConflict: "couple_id,month" })
        .select("*")
        .maybeSingle();
      if (error) {
        await fetchSpend();
        throw new Error(error.message);
      }
      if (data) {
        const saved = normalizeMonth(data as Row);
        setMonths(apply(saved));
      }
    },
    [requireSession, fetchSpend]
  );

  // --------------------------------------------------------------- day reviews
  const saveDayReview = useCallback<SpendControlApi["saveDayReview"]>(
    async (date, patch) => {
      const s = requireSession();
      const existing = latest.current.reviews.find((r) => r.date === date);
      const merged: DayReview = {
        id: existing?.id ?? tmpId("review"),
        couple_id: s.coupleId,
        date,
        justification: cleanText("justification" in patch ? patch.justification : existing?.justification),
        relationship: patch.relationship ?? existing?.relationship ?? false,
        relationship_note: cleanText(
          "relationship_note" in patch ? patch.relationship_note : existing?.relationship_note
        ),
      };
      const isEmpty = !merged.justification && !merged.relationship && !merged.relationship_note;

      const apply = (row: DayReview | null) => (list: DayReview[]) => {
        const rest = list.filter((r) => r.date !== date);
        return row ? [row, ...rest] : rest;
      };
      latest.current.reviews = apply(isEmpty ? null : merged)(latest.current.reviews);
      setReviews(apply(isEmpty ? null : merged));

      if (isEmpty) {
        if (!existing) return;
        const { error } = await supabase
          .from("day_reviews")
          .delete()
          .eq("couple_id", s.coupleId)
          .eq("date", date);
        if (error) {
          await fetchSpend();
          throw new Error(error.message);
        }
        return;
      }

      const payload: Row = {
        couple_id: s.coupleId,
        date,
        justification: merged.justification,
        relationship: merged.relationship,
        relationship_note: merged.relationship_note,
      };
      // created_by só na criação, pra não trocar o autor em cada edição.
      if (!existing) payload.created_by = s.userId;

      const { data, error } = await supabase
        .from("day_reviews")
        .upsert(payload, { onConflict: "couple_id,date" })
        .select("*")
        .maybeSingle();
      if (error) {
        await fetchSpend();
        throw new Error(error.message);
      }
      if (data) setReviews(apply(normalizeReview(data as Row)));
    },
    [requireSession, fetchSpend]
  );

  const setRelationshipForDay = useCallback<SpendControlApi["setRelationshipForDay"]>(
    async (date, txIds, note) => {
      requireSession();
      const { tx: txApi } = latest.current;
      const selected = new Set(txIds);
      const dayExpenses = txApi.transactions.filter((t) => t.date === date && t.type === "expense");
      const toMark = dayExpenses.filter((t) => selected.has(t.id) && t.relationship !== true);
      const toUnmark = dayExpenses.filter((t) => !selected.has(t.id) && t.relationship === true);

      const results = await Promise.allSettled([
        ...toMark.map((t) => txApi.updateTransaction(t.id, { relationship: true })),
        ...toUnmark.map((t) => txApi.updateTransaction(t.id, { relationship: false })),
      ]);
      const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) {
        await txApi.refetch();
        throw new Error(
          failed.reason instanceof Error ? failed.reason.message : "Não deu pra marcar os gastos do dia."
        );
      }
      await saveDayReview(date, { relationship: txIds.length > 0, relationship_note: note });
    },
    [requireSession, saveDayReview]
  );

  // -------------------------------------------------------------- transactions
  const updateTransaction = useCallback<SpendControlApi["updateTransaction"]>(async (id, patch) => {
    await latest.current.tx.updateTransaction(id, patch);
  }, []);

  const addTransaction = useCallback<SpendControlApi["addTransaction"]>(
    async (t) => {
      requireSession();
      if (!Number.isFinite(t.amount) || t.amount <= 0) throw new Error("Valor inválido");
      await latest.current.tx.addTransaction({
        amount: t.amount,
        category: t.category,
        description: t.description.trim(),
        date: t.date,
        type: t.type,
        relationship: t.relationship ?? false,
        silly: t.silly ?? null,
        note: cleanText(t.note),
      });
    },
    [requireSession]
  );

  const deleteTransaction = useCallback<SpendControlApi["deleteTransaction"]>(async (id) => {
    const { tx: txApi } = latest.current;
    const current = txApi.transactions.find((t) => t.id === id);
    if (current?.source === "open_finance") {
      throw new Error("Lançamento importado do banco não pode ser apagado. Marque como ignorado.");
    }
    await txApi.deleteTransaction(id);
  }, []);

  // ------------------------------------------------------------------- leisure
  const addLeisurePlan = useCallback<SpendControlApi["addLeisurePlan"]>(
    async (plan) => {
      const s = requireSession();
      const name = plan.name.trim();
      if (!name) throw new Error("Dá um nome pro lazer");
      if (!Number.isFinite(plan.amount) || plan.amount < 0) throw new Error("Valor inválido");
      const { data, error } = await supabase
        .from("leisure_plans")
        .insert({
          couple_id: s.coupleId,
          created_by: s.userId,
          month: monthKey(plan.month),
          name,
          amount: plan.amount,
          emoji: plan.emoji ?? null,
          planned_date: plan.planned_date ?? null,
        })
        .select("*")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (data) {
        const row = normalizePlan(data as Row);
        setPlans((prev) => (prev.some((p) => p.id === row.id) ? prev : [...prev, row]));
      } else {
        await fetchSpend();
      }
    },
    [requireSession, fetchSpend]
  );

  const updateLeisurePlan = useCallback<SpendControlApi["updateLeisurePlan"]>(
    async (id, patch) => {
      requireSession();
      setPlans((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
      const { error } = await supabase.from("leisure_plans").update(patch).eq("id", id);
      if (error) {
        await fetchSpend();
        throw new Error(error.message);
      }
    },
    [requireSession, fetchSpend]
  );

  const deleteLeisurePlan = useCallback<SpendControlApi["deleteLeisurePlan"]>(
    async (id) => {
      requireSession();
      setPlans((prev) => prev.filter((p) => p.id !== id));
      const { error } = await supabase.from("leisure_plans").delete().eq("id", id);
      if (error) {
        await fetchSpend();
        throw new Error(error.message);
      }
    },
    [requireSession, fetchSpend]
  );

  // --------------------------------------------------------------------- dates
  const updateDateCost = useCallback<SpendControlApi["updateDateCost"]>(async (dateId, actualCost) => {
    if (actualCost !== null && (!Number.isFinite(actualCost) || actualCost < 0)) {
      throw new Error("Valor inválido");
    }
    await latest.current.datesApi.updateDate(dateId, { actual_cost: actualCost });
  }, []);

  // --------------------------------------------------------------------- goals
  const addGoal = useCallback<SpendControlApi["addGoal"]>(
    async (goal) => {
      requireSession();
      const name = goal.name.trim();
      if (!name) throw new Error("Dá um nome pra meta");
      const items = (goal.items ?? []).filter((i) => i.name.trim() && Number.isFinite(i.target_amount) && i.target_amount >= 0);
      const mode = goal.target_mode ?? (items.length > 0 && !(goal.target_amount > 0) ? "sum" : "manual");
      const target =
        mode === "sum" ? Math.round(items.reduce((s, i) => s + i.target_amount, 0) * 100) / 100 : goal.target_amount;
      if (mode === "manual" && (!Number.isFinite(target) || target <= 0)) throw new Error("Valor inválido");
      const id = await latest.current.goalsApi.addGoal({
        name,
        target_amount: target,
        current_amount: 0,
        deadline: goal.deadline ?? null,
        emoji: goal.emoji ?? null,
        priority: 2,
        target_mode: mode,
      });
      if (id) {
        for (const item of items) {
          await latest.current.goalsApi.addGoalItem(id, {
            name: item.name.trim(),
            emoji: item.emoji ?? null,
            target_amount: item.target_amount,
          });
        }
      }
    },
    [requireSession]
  );

  const updateGoal = useCallback<SpendControlApi["updateGoal"]>(async (id, patch) => {
    const goalsApi = latest.current.goalsApi;
    const next = { ...patch };
    // Mudou pra "soma": o total vira a soma das submetas na hora.
    if (patch.target_mode === "sum") {
      const items = goalsApi.itemsByGoal[id] ?? [];
      next.target_amount = Math.round(items.reduce((s, i) => s + Number(i.target_amount), 0) * 100) / 100;
    }
    await goalsApi.updateGoal(id, next);
  }, []);

  const deleteGoal = useCallback<SpendControlApi["deleteGoal"]>(async (id) => {
    await latest.current.goalsApi.deleteGoal(id);
  }, []);

  const addGoalItem = useCallback<SpendControlApi["addGoalItem"]>(async (goalId, item) => {
    if (!item.name.trim()) throw new Error("Dá um nome pra submeta");
    if (!Number.isFinite(item.target_amount) || item.target_amount < 0) throw new Error("Valor inválido");
    await latest.current.goalsApi.addGoalItem(goalId, item);
  }, []);

  const updateGoalItem = useCallback<SpendControlApi["updateGoalItem"]>(async (id, patch) => {
    await latest.current.goalsApi.updateGoalItem(id, patch);
  }, []);

  const deleteGoalItem = useCallback<SpendControlApi["deleteGoalItem"]>(async (id) => {
    await latest.current.goalsApi.deleteGoalItem(id);
  }, []);

  const listWishlistCategories = useCallback<SpendControlApi["listWishlistCategories"]>(async () => {
    const [cats, items] = await Promise.all([
      supabase.from("wishlist_categories").select("value,label,emoji").order("label"),
      supabase.from("wishlist_items").select("category").neq("status", "desistido"),
    ]);
    if (cats.error) throw new Error(cats.error.message);
    const counts = new Map<string, number>();
    for (const r of (items.data ?? []) as { category: string }[]) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    const seen = new Set<string>();
    const out: WishlistCategoryOption[] = [];
    for (const c of (cats.data ?? []) as { value: string; label: string; emoji: string }[]) {
      if (seen.has(c.value)) continue;
      seen.add(c.value);
      out.push({ ...c, count: counts.get(c.value) ?? 0 });
    }
    return out;
  }, []);

  const linkGoalToWishlist = useCallback<SpendControlApi["linkGoalToWishlist"]>(async (goalId, categories) => {
    const { data, error } = await supabase.rpc("link_goal_to_wishlist", { p_goal: goalId, p_categories: categories });
    if (error) throw new Error(error.message);
    await latest.current.goalsApi.refetch();
    return Number(data ?? 0);
  }, []);

  const addDeposit = useCallback<SpendControlApi["addDeposit"]>(async (goalId, amount, note, month, itemId) => {
    await latest.current.goalsApi.addDeposit(goalId, amount, note, depositDateFor(month, todayInSaoPaulo()), itemId);
  }, []);

  const deleteDeposit = useCallback<SpendControlApi["deleteDeposit"]>(async (depositId) => {
    await latest.current.goalsApi.deleteDeposit(depositId);
  }, []);

  // ---------------------------------------------------------------------- bank
  const syncBank = useCallback<SpendControlApi["syncBank"]>(async () => {
    try {
      await latest.current.bank.syncAll();
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : "Não deu pra sincronizar com o banco.");
    } finally {
      await Promise.all([latest.current.tx.refetch(), fetchSpend()]);
    }
  }, [fetchSpend]);

  const refresh = useCallback<SpendControlApi["refresh"]>(async () => {
    const cur = latest.current;
    await Promise.all([cur.tx.refetch(), cur.bank.refetch(), cur.goalsApi.refetch(), fetchSpend()]);
  }, [fetchSpend]);

  return {
    refresh,
    loading,
    input,
    goals,
    depositsByGoal,
    itemsByGoal,
    hasBankConnection: bank.connections.length > 0,
    lastBankSync:
      bank.connections.reduce<string | null>(
        (max, c) => (c.last_synced_at && (max === null || c.last_synced_at > max) ? c.last_synced_at : max),
        null,
      ),
    syncing: bank.syncing,
    updateSettings,
    upsertMonth,
    saveDayReview,
    setRelationshipForDay,
    updateTransaction,
    addTransaction,
    deleteTransaction,
    addLeisurePlan,
    updateLeisurePlan,
    deleteLeisurePlan,
    updateDateCost,
    addGoal,
    updateGoal,
    deleteGoal,
    addGoalItem,
    updateGoalItem,
    deleteGoalItem,
    listWishlistCategories,
    linkGoalToWishlist,
    addDeposit,
    deleteDeposit,
    syncBank,
  };
}
