import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useCouple } from "@/hooks/use-couple";
import { useRealtimeRefetch } from "@/hooks/use-realtime";
import type { Transaction, FinancialGoal, GoalDeposit, GoalItem } from "@/types";

export function useTransactions() {
  const { user } = useAuth();
  const { couple } = useCouple();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchTransactions = useCallback(async () => {
    if (!couple) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // PostgREST corta em 1000 linhas por request; com o Open Finance
      // importando 12 meses de extrato, paginamos.
      const PAGE = 1000;
      const all: Transaction[] = [];
      for (let from = 0; from < 50_000; from += PAGE) {
        const { data, error } = await supabase
          .from("transactions")
          .select("*")
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .range(from, from + PAGE - 1);
        if (error) throw error;
        const rows = (data as Transaction[] | null) ?? [];
        all.push(...rows);
        if (rows.length < PAGE) break;
      }
      setTransactions(all);
    } catch (err) {
      console.error("[transactions] fetch failed", err);
    } finally {
      setLoading(false);
    }
  }, [couple]);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  useRealtimeRefetch(couple?.id ?? null, ["transactions"], fetchTransactions);

  const addTransaction = async (
    t: Pick<Transaction, "amount" | "category" | "description" | "date" | "type"> &
      Partial<Pick<Transaction, "relationship" | "silly" | "note">>
  ) => {
    if (!user || !couple) return;
    const { error } = await supabase
      .from("transactions")
      .insert({ ...t, user_id: user.id, couple_id: couple.id, created_by: user.id });
    if (error) throw new Error(error.message);
    await fetchTransactions();
  };

  const updateTransaction = async (
    id: string,
    updates: Partial<
      Pick<
        Transaction,
        "category" | "description" | "ignored" | "amount" | "date" | "type" | "relationship" | "silly" | "note"
      >
    >
  ) => {
    const current = transactions.find((t) => t.id === id);
    // Edição em transação importada trava category/ignored contra a sync.
    const payload =
      current?.source === "open_finance" && ("category" in updates || "ignored" in updates)
        ? { ...updates, user_edited: true }
        : updates;
    setTransactions((prev) => prev.map((t) => (t.id === id ? { ...t, ...payload } : t)));
    const { error } = await supabase.from("transactions").update(payload).eq("id", id);
    if (error) {
      await fetchTransactions();
      throw new Error(error.message);
    }
  };

  const deleteTransaction = async (id: string) => {
    const { error } = await supabase.from("transactions").delete().eq("id", id);
    if (error) throw new Error(error.message);
    await fetchTransactions();
  };

  return {
    transactions,
    loading,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    refetch: fetchTransactions,
  };
}

export function useGoals() {
  const { user } = useAuth();
  const { couple } = useCouple();
  const [goals, setGoals] = useState<FinancialGoal[]>([]);
  const [deposits, setDeposits] = useState<GoalDeposit[]>([]);
  const [items, setItems] = useState<GoalItem[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    if (!couple) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [goalsRes, depositsRes, itemsRes] = await Promise.all([
        supabase
          .from("financial_goals")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase
          .from("goal_deposits")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase.from("goal_items").select("*").order("sort_order", { ascending: true }),
      ]);
      // numeric chega como string do PostgREST
      setGoals(
        ((goalsRes.data as FinancialGoal[] | null) ?? []).map((g) => ({
          ...g,
          target_amount: Number(g.target_amount),
          current_amount: Number(g.current_amount),
        }))
      );
      setDeposits(((depositsRes.data as GoalDeposit[] | null) ?? []).map((d) => ({ ...d, amount: Number(d.amount) })));
      // tabela nova (v21): se ainda não existir, segue sem submetas
      if (!itemsRes.error) {
        setItems(
          ((itemsRes.data as GoalItem[] | null) ?? []).map((i) => ({
            ...i,
            target_amount: Number(i.target_amount),
            current_amount: Number(i.current_amount),
          }))
        );
      }
    } catch (err) {
      console.error("[goals] fetch failed", err);
    } finally {
      setLoading(false);
    }
  }, [couple]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useRealtimeRefetch(
    couple?.id ?? null,
    ["financial_goals", "goal_deposits", "goal_items"],
    fetchAll
  );

  /** Cria a meta e devolve o id (pra já criar as submetas em seguida). */
  const addGoal = async (
    g: Omit<FinancialGoal, "id" | "user_id" | "created_at" | "updated_at">
  ): Promise<string | null> => {
    if (!user || !couple) return null;
    const { data, error } = await supabase
      .from("financial_goals")
      .insert({ ...g, user_id: user.id, couple_id: couple.id, created_by: user.id })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await fetchAll();
    return (data as { id: string } | null)?.id ?? null;
  };

  const updateGoal = async (id: string, updates: Partial<FinancialGoal>) => {
    const { error } = await supabase.from("financial_goals").update(updates).eq("id", id);
    if (error) throw new Error(error.message);
    await fetchAll();
  };

  const deleteGoal = async (id: string) => {
    const { error } = await supabase.from("financial_goals").delete().eq("id", id);
    if (error) throw new Error(error.message);
    await fetchAll();
  };

  const addDeposit = async (
    goalId: string,
    amount: number,
    note?: string,
    createdAt?: string,
    itemId?: string | null
  ) => {
    if (!user || !couple) throw new Error("Não autenticado");
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Valor inválido");
    }
    const goal = goals.find((g) => g.id === goalId);
    if (!goal) throw new Error("Meta não encontrada");

    const { error: insertError } = await supabase.from("goal_deposits").insert({
      user_id: user.id,
      couple_id: couple.id,
      created_by: user.id,
      goal_id: goalId,
      amount,
      note: note?.trim() || null,
      ...(createdAt ? { created_at: createdAt } : {}),
      ...(itemId ? { item_id: itemId } : {}),
    });
    if (insertError) throw new Error(insertError.message);

    if (itemId) {
      const item = items.find((i) => i.id === itemId);
      if (item) {
        const { error: itemError } = await supabase
          .from("goal_items")
          .update({ current_amount: Number(item.current_amount) + amount })
          .eq("id", itemId);
        if (itemError) throw new Error(itemError.message);
      }
    }

    const newAmount = Number(goal.current_amount) + amount;
    const { error: updateError } = await supabase
      .from("financial_goals")
      .update({ current_amount: newAmount })
      .eq("id", goalId);
    if (updateError) throw new Error(updateError.message);

    await fetchAll();
  };

  const deleteDeposit = async (depositId: string) => {
    const deposit = deposits.find((d) => d.id === depositId);
    if (!deposit) throw new Error("Depósito não encontrado");
    const goal = goals.find((g) => g.id === deposit.goal_id);
    if (!goal) throw new Error("Meta não encontrada");

    const { error: deleteError } = await supabase
      .from("goal_deposits")
      .delete()
      .eq("id", depositId);
    if (deleteError) throw new Error(deleteError.message);

    if (deposit.item_id) {
      const item = items.find((i) => i.id === deposit.item_id);
      if (item) {
        await supabase
          .from("goal_items")
          .update({ current_amount: Math.max(Number(item.current_amount) - Number(deposit.amount), 0) })
          .eq("id", item.id);
      }
    }

    const newAmount = Math.max(Number(goal.current_amount) - Number(deposit.amount), 0);
    const { error: updateError } = await supabase
      .from("financial_goals")
      .update({ current_amount: newAmount })
      .eq("id", goal.id);
    if (updateError) throw new Error(updateError.message);

    await fetchAll();
  };

  /** Meta em modo "soma": o valor total acompanha a soma das submetas. */
  const syncSumTarget = async (goalId: string, nextItems: GoalItem[]) => {
    const goal = goals.find((g) => g.id === goalId);
    if (!goal || goal.target_mode !== "sum") return;
    const total = nextItems.filter((i) => i.goal_id === goalId).reduce((s, i) => s + Number(i.target_amount), 0);
    await supabase.from("financial_goals").update({ target_amount: Math.round(total * 100) / 100 }).eq("id", goalId);
  };

  const addGoalItem = async (
    goalId: string,
    item: { name: string; emoji?: string | null; target_amount: number }
  ) => {
    if (!user || !couple) throw new Error("Não autenticado");
    const siblings = items.filter((i) => i.goal_id === goalId);
    const { data, error } = await supabase
      .from("goal_items")
      .insert({
        couple_id: couple.id,
        goal_id: goalId,
        name: item.name.trim(),
        emoji: item.emoji ?? null,
        target_amount: item.target_amount,
        sort_order: siblings.length,
        created_by: user.id,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    await syncSumTarget(goalId, [...items, { ...(data as GoalItem), target_amount: item.target_amount }]);
    await fetchAll();
  };

  const updateGoalItem = async (
    id: string,
    patch: Partial<Pick<GoalItem, "name" | "emoji" | "target_amount" | "done" | "current_amount">>
  ) => {
    const item = items.find((i) => i.id === id);
    const { error } = await supabase.from("goal_items").update(patch).eq("id", id);
    if (error) throw new Error(error.message);
    if (item && patch.target_amount !== undefined) {
      await syncSumTarget(
        item.goal_id,
        items.map((i) => (i.id === id ? { ...i, target_amount: patch.target_amount as number } : i))
      );
    }
    await fetchAll();
  };

  const deleteGoalItem = async (id: string) => {
    const item = items.find((i) => i.id === id);
    const { error } = await supabase.from("goal_items").delete().eq("id", id);
    if (error) throw new Error(error.message);
    if (item) await syncSumTarget(item.goal_id, items.filter((i) => i.id !== id));
    await fetchAll();
  };

  const itemsByGoal: Record<string, GoalItem[]> = useMemo(() => {
    const map: Record<string, GoalItem[]> = {};
    for (const i of items) (map[i.goal_id] ??= []).push(i);
    return map;
  }, [items]);

  const depositsByGoal: Record<string, GoalDeposit[]> = useMemo(() => {
    const map: Record<string, GoalDeposit[]> = {};
    for (const d of deposits) {
      (map[d.goal_id] ??= []).push(d);
    }
    return map;
  }, [deposits]);

  return {
    goals,
    deposits,
    depositsByGoal,
    items,
    itemsByGoal,
    loading,
    addGoal,
    updateGoal,
    deleteGoal,
    addDeposit,
    deleteDeposit,
    addGoalItem,
    updateGoalItem,
    deleteGoalItem,
    refetch: fetchAll,
  };
}
