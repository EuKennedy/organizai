import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/use-auth";
import { useCouple } from "@/hooks/use-couple";
import { useRealtimeRefetch } from "@/hooks/use-realtime";
import type { Transaction, FinancialGoal, GoalDeposit } from "@/types";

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
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(async () => {
    if (!couple) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [goalsRes, depositsRes] = await Promise.all([
        supabase
          .from("financial_goals")
          .select("*")
          .order("created_at", { ascending: false }),
        supabase
          .from("goal_deposits")
          .select("*")
          .order("created_at", { ascending: false }),
      ]);
      setGoals((goalsRes.data as FinancialGoal[] | null) ?? []);
      setDeposits((depositsRes.data as GoalDeposit[] | null) ?? []);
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
    ["financial_goals", "goal_deposits"],
    fetchAll
  );

  const addGoal = async (
    g: Omit<FinancialGoal, "id" | "user_id" | "created_at" | "updated_at">
  ) => {
    if (!user || !couple) return;
    const { error } = await supabase
      .from("financial_goals")
      .insert({ ...g, user_id: user.id, couple_id: couple.id, created_by: user.id });
    if (error) throw new Error(error.message);
    await fetchAll();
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

  const addDeposit = async (goalId: string, amount: number, note?: string, createdAt?: string) => {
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
    });
    if (insertError) throw new Error(insertError.message);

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

    const newAmount = Math.max(Number(goal.current_amount) - Number(deposit.amount), 0);
    const { error: updateError } = await supabase
      .from("financial_goals")
      .update({ current_amount: newAmount })
      .eq("id", goal.id);
    if (updateError) throw new Error(updateError.message);

    await fetchAll();
  };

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
    loading,
    addGoal,
    updateGoal,
    deleteGoal,
    addDeposit,
    deleteDeposit,
    refetch: fetchAll,
  };
}
