import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  fetchVaultStatus,
  getPrivateToken,
  lockVault,
  lockVaultEverywhere,
  registerPasskey,
  subscribePrivateToken,
  unlockWithPasskey,
  type VaultStatus,
} from "@/lib/private-vault";

export type VaultPhase = "checking" | "locked" | "setup" | "unlocked" | "error";

/**
 * Estado do cofre privado das finanças neste aparelho.
 * A fonte da verdade é o servidor (`status`); o token local só diz se vale
 * a pena perguntar.
 */
export function usePrivateVault() {
  const token = useSyncExternalStore(subscribePrivateToken, getPrivateToken, () => null);
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkedToken, setCheckedToken] = useState<string | null | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      const s = await fetchVaultStatus();
      setStatus(s);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu pra falar com o cofre");
    } finally {
      setCheckedToken(getPrivateToken());
    }
  }, []);

  // Reconfere sempre que o token deste aparelho muda (abriu, fechou, venceu).
  useEffect(() => {
    let cancelled = false;
    fetchVaultStatus()
      .then((s) => {
        if (cancelled) return;
        setStatus(s);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Não deu pra falar com o cofre");
      })
      .finally(() => {
        if (!cancelled) setCheckedToken(getPrivateToken());
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const settled = checkedToken === token;
  let phase: VaultPhase;
  if (!settled) phase = "checking";
  else if (error && !status) phase = "error";
  else if (status?.unlocked && token) phase = "unlocked";
  else if (status && !status.hasPasskeys) phase = "setup";
  else phase = "locked";

  const unlock = useCallback(async () => {
    await unlockWithPasskey();
  }, []);

  const setup = useCallback(async (code: string) => {
    return registerPasskey(code);
  }, []);

  /** Adiciona outro aparelho (com o cofre aberto, sem código). */
  const addDevice = useCallback(async () => {
    const res = await registerPasskey();
    await refresh();
    return res;
  }, [refresh]);

  const lock = useCallback(async () => {
    await lockVault();
  }, []);

  const lockEverywhere = useCallback(async () => {
    await lockVaultEverywhere();
  }, []);

  return { phase, status, error, refresh, unlock, setup, addDevice, lock, lockEverywhere };
}
