import { createContext, useContext } from "react";

export interface PrivateVaultApi {
  lock: () => Promise<void>;
  lockEverywhere: () => Promise<void>;
  addDevice: () => Promise<{ backedUp: boolean }>;
  devices: { label: string | null; createdAt: string; lastUsedAt: string | null }[];
}

export const PrivateVaultContext = createContext<PrivateVaultApi | null>(null);

/** Controles do cofre (bloquear etc.). Null fora do PrivateGate. */
export function usePrivateVaultControls(): PrivateVaultApi | null {
  return useContext(PrivateVaultContext);
}
