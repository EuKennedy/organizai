import { useState, type FormEvent } from "react";
import { KeyRound, Lock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useSpendControl } from "@/hooks/use-spend-control";
import { useOpenFinance } from "@/hooks/use-open-finance";
import { SpendControlView } from "@/components/spend-control/view";
import { BankConnections } from "@/components/finance/bank-connections";
import { ManualCardsPanel } from "@/components/finance/invoice-import";
import type { Transaction } from "@/types";
import { usePrivateVaultControls } from "@/components/private/vault-context";
import { PinInput } from "@/components/private/pin-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { vaultErrorMessage } from "@/lib/private-vault";
import { btnPrimary } from "@/lib/ui";
import { cn } from "@/lib/utils";

const headerBtn =
  "sc-glass-lite inline-flex size-10 shrink-0 items-center justify-center rounded-full text-foreground/80 outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--sc-neon-glow)] disabled:opacity-40";

/** Bancos conectados (Itaú, PicPay…) dentro de "Contas e faturas". */
function BankAccountsPanel({
  onChanged,
  transactions,
}: {
  onChanged: () => Promise<void>;
  transactions: Transaction[];
}) {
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
      <ManualCardsPanel
        accounts={bank.accounts}
        transactions={transactions}
        onChanged={async () => {
          await Promise.all([bank.refetch(), onChanged()]);
        }}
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
      className={headerBtn}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Lock className="size-4" aria-hidden />}
    </button>
  );
}

function ChangePinButton() {
  const vault = usePrivateVaultControls();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  if (!vault) return null;
  const ready = pin.length >= 4 && confirm === pin;

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPin("");
      setConfirm("");
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      await vault.changePin(pin);
      toast.success("PIN trocado. Os outros aparelhos vão pedir o PIN novo.");
      close(false);
    } catch (err) {
      toast.error(vaultErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Trocar PIN" title="Trocar PIN" className={headerBtn}>
        <KeyRound className="size-4" aria-hidden />
      </button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Trocar PIN</DialogTitle>
            <DialogDescription>
              De 4 a 8 números. Quem estiver com o Controle aberto em outro aparelho vai precisar do PIN novo.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit}>
            <p className="text-xs font-medium text-muted-foreground">Novo PIN</p>
            <PinInput value={pin} onChange={setPin} label="Novo PIN" autoFocus className="mt-1.5" />
            <p className="mt-4 text-xs font-medium text-muted-foreground">Repita o PIN</p>
            <PinInput value={confirm} onChange={setConfirm} label="Repita o PIN" className="mt-1.5" />
            {confirm.length >= pin.length && pin.length >= 4 && confirm !== pin && (
              <p className="mt-2 text-center text-xs text-rose-500">Os PINs não batem.</p>
            )}
            <button type="submit" disabled={!ready || busy} className={cn(btnPrimary, "mt-5 h-11 w-full")}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
              {busy ? "Salvando…" : "Salvar PIN novo"}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function SpendControlPage() {
  const api = useSpendControl();
  return (
    <SpendControlView
      api={api}
      bankSlot={<BankAccountsPanel onChanged={api.refresh} transactions={api.input.transactions} />}
      headerExtra={
        <>
          <ChangePinButton />
          <LockButton />
        </>
      }
    />
  );
}
