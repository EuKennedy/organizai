import { createContext, useContext } from "react";

export interface PrivateVaultApi {
  lock: () => Promise<void>;
  lockEverywhere: () => Promise<void>;
  /** Troca o PIN (cofre aberto). Derruba as sessões dos outros aparelhos. */
  changePin: (pin: string) => Promise<void>;
  /** PIN ligado? (false = quem está logado entra direto) */
  pinEnabled: boolean;
  /** Liga/desliga o PIN. Religar fecha o cofre nos outros aparelhos. */
  setPinEnabled: (enabled: boolean) => Promise<void>;
}

export const PrivateVaultContext = createContext<PrivateVaultApi | null>(null);

/** Controles do cofre (bloquear, trocar PIN). Null fora do PrivateGate. */
export function usePrivateVaultControls(): PrivateVaultApi | null {
  return useContext(PrivateVaultContext);
}
