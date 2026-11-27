import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useCouple } from "@/hooks/use-couple";
import { useRealtimeRefetch } from "@/hooks/use-realtime";
import { openFinance } from "@/lib/open-finance";
import type { BankAccount, BankConnection } from "@/types";

const SYNC_STALE_MS = 5 * 60 * 1000;

export function useOpenFinance() {
  const { couple } = useCouple();
  const [connections, setConnections] = useState<BankConnection[]>([]);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const fetchAll = useCallback(async () => {
    if (!couple) {
      setLoading(false);
      return;
    }
    try {
      const [conns, accs] = await Promise.all([
        supabase.from("bank_connections").select("*").order("created_at", { ascending: true }),
        supabase.from("bank_accounts").select("*").order("type", { ascending: true }),
      ]);
      // Tabelas ainda não existem (migration v17 não rodada) → só esconde a feature.
      setConnections((conns.data as BankConnection[] | null) ?? []);
      setAccounts((accs.data as BankAccount[] | null) ?? []);
    } catch (err) {
      console.error("[open-finance] fetch failed", err);
    } finally {
      setLoading(false);
    }
  }, [couple]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useRealtimeRefetch(couple?.id ?? null, ["bank_connections", "bank_accounts"], fetchAll);

  const syncAll = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await openFinance.sync();
      await fetchAll();
      return res.results;
    } finally {
      setSyncing(false);
    }
  }, [fetchAll]);

  const setAccountHidden = useCallback(
    async (id: string, hidden: boolean) => {
      setAccounts((prev) => prev.map((a) => (a.id === id ? { ...a, hidden } : a)));
      const { error } = await supabase.from("bank_accounts").update({ hidden }).eq("id", id);
      if (error) {
        await fetchAll();
        throw new Error(error.message);
      }
    },
    [fetchAll]
  );

  const accountsById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const connectionsById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);

  const anySyncing =
    syncing ||
    connections.some(
      (c) =>
        c.sync_status === "syncing" &&
        Date.now() - new Date(c.updated_at).getTime() < SYNC_STALE_MS
    );

  return {
    connections,
    accounts,
    accountsById,
    connectionsById,
    loading,
    syncing: anySyncing,
    syncAll,
    setAccountHidden,
    refetch: fetchAll,
  };
}
