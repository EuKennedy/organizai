import { useState } from "react";
import { Lock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useSpendControl } from "@/hooks/use-spend-control";
import { useOpenFinance } from "@/hooks/use-open-finance";
import { SpendControlView } from "@/components/spend-control/view";
import { BankConnections } from "@/components/finance/bank-connections";
import { usePrivateVaultControls } from "@/components/private/vault-context";

/** Bancos conectados (Itaú, PicPay…) dentro de "Contas e faturas". */
function BankAccountsPanel({ onChanged }: { onChanged: () => Promise<void> }) {
  const bank = useOpenFinance();
  return (
    <div className="-mt-6">
      <BankConnections
        connections={bank.connections}
        accounts={bank.accounts}
        syncing={bank.syncing}
        onSyncAll={bank.syncAll}
        onChanged={async () => {
          await Promise.all([bank.refetch(), onChanged()]);
        }}
        onToggleHidden={bank.setAccountHidden}
      />
    </div>
  );
}

function LockButton() {
  const vault = usePrivateVaultControls();
  const [busy, setBusy] = useState(false);
  if (!vault) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        setBusy(true);
        try {
          await vault.lock();
          toast.success("Controle de Gastos bloqueado neste aparelho");
        } catch {
          toast.error("Não deu pra bloquear agora");
        } finally {
          setBusy(false);
        }
      }}
      disabled={busy}
      aria-label="Bloquear Controle de Gastos"
      title="Bloquear"
      className="sc-glass-lite inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] disabled:opacity-40"
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
    </button>
  );
}

export function SpendControlPage() {
  const api = useSpendControl();
  return (
    <SpendControlView
      api={api}
      bankSlot={<BankAccountsPanel onChanged={api.refresh} />}
      headerExtra={<LockButton />}
    />
  );
}
