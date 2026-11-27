import { useState, type FormEvent, type ReactNode } from "react";
import { motion } from "framer-motion";
import { KeyRound, Loader2, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { usePrivateVault } from "@/hooks/use-private-vault";
import { vaultErrorMessage } from "@/lib/private-vault";
import { PrivateVaultContext } from "@/components/private/vault-context";
import { PinInput } from "@/components/private/pin-input";
import { Input } from "@/components/ui/input";
import { btnPrimary, btnGhost } from "@/lib/ui";
import { cn } from "@/lib/utils";

/**
 * Tranca as telas de finanças atrás de um PIN. Os filhos só montam com o
 * cofre aberto, então nenhum hook de finanças dispara request sem o token.
 */
export function PrivateGate({ children }: { children: ReactNode }) {
  const vault = usePrivateVault();

  if (vault.phase === "unlocked") {
    return (
      <PrivateVaultContext.Provider
        value={{
          lock: vault.lock,
          lockEverywhere: vault.lockEverywhere,
          changePin: vault.changePin,
          pinEnabled: vault.status?.pinEnabled !== false,
          setPinEnabled: vault.setPinEnabled,
        }}
      >
        {children}
      </PrivateVaultContext.Provider>
    );
  }

  return <LockScreen vault={vault} />;
}

type Vault = ReturnType<typeof usePrivateVault>;

function LockScreen({ vault }: { vault: Vault }) {
  const [recovering, setRecovering] = useState(false);
  const creating = vault.phase === "setup";
  const showCodeForm = creating || recovering;

  return (
    <div className="relative flex min-h-[70dvh] items-center justify-center overflow-hidden py-10">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-1/3 h-[340px] w-[340px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/25 blur-3xl" />
        <div className="absolute left-[30%] top-[60%] h-[220px] w-[220px] rounded-full bg-primary/10 blur-3xl" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="relative w-full max-w-sm overflow-hidden rounded-[28px] border border-white/10 bg-card/60 p-7 text-center shadow-2xl backdrop-blur-2xl"
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent" />

        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/15 text-primary shadow-[0_0_40px_-6px_var(--primary)]">
          {vault.phase === "checking" ? (
            <Loader2 className="h-7 w-7 animate-spin" />
          ) : showCodeForm ? (
            <KeyRound className="h-7 w-7" />
          ) : (
            <Lock className="h-7 w-7" />
          )}
        </div>

        <p className="mt-5 text-[10px] font-semibold uppercase tracking-[0.22em] text-primary/80">Área privada</p>
        <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight">
          {creating ? (
            <>
              Crie seu <span className="font-serif italic text-primary">PIN</span>
            </>
          ) : recovering ? (
            <>
              Novo <span className="font-serif italic text-primary">PIN</span>
            </>
          ) : (
            <>
              Controle de <span className="font-serif italic text-primary">Gastos</span>
            </>
          )}
        </h1>

        {vault.phase === "checking" && <p className="mt-2 text-sm text-muted-foreground">Conferindo o cofre…</p>}

        {vault.phase === "error" && (
          <>
            <p className="mt-2 text-sm text-muted-foreground">{vault.error}</p>
            <button onClick={() => void vault.refresh()} className={cn(btnPrimary, "mt-6 w-full")}>
              Tentar de novo
            </button>
          </>
        )}

        {vault.phase === "locked" && !recovering && (
          <UnlockForm vault={vault} onForgot={() => setRecovering(true)} />
        )}

        {(creating || (vault.phase === "locked" && recovering)) && (
          <CreatePinForm vault={vault} creating={creating} onCancel={() => setRecovering(false)} />
        )}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground/70">
          <ShieldCheck className="h-3.5 w-3.5" />
          Protegido no servidor: sem o PIN, os dados não saem do banco.
        </p>
      </motion.div>
    </div>
  );
}

function UnlockForm({ vault, onForgot }: { vault: Vault; onForgot: () => void }) {
  const [pin, setPinValue] = useState("");
  const [busy, setBusy] = useState(false);
  const lockedUntil = vault.status?.lockedUntil ?? null;

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (pin.length < 4 || busy) return;
    setBusy(true);
    try {
      await vault.unlock(pin);
    } catch (err) {
      toast.error(vaultErrorMessage(err));
      setPinValue("");
      void vault.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <p className="mt-2 text-sm text-muted-foreground">
        {lockedUntil
          ? `Bloqueado por tentativas erradas até ${new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(lockedUntil))}.`
          : "Digite seu PIN pra abrir."}
      </p>
      <PinInput
        value={pin}
        onChange={setPinValue}
        onComplete={() => void submit()}
        disabled={busy || !!lockedUntil}
        autoFocus
        label="PIN"
        className="mt-6"
      />
      <button type="submit" disabled={busy || pin.length < 4 || !!lockedUntil} className={cn(btnPrimary, "mt-5 h-12 w-full text-[15px]")}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Lock className="h-5 w-5" />}
        {busy ? "Abrindo…" : "Abrir"}
      </button>
      <button type="button" onClick={onForgot} className={cn(btnGhost, "mt-3 text-xs")}>
        Esqueci o PIN
      </button>
    </form>
  );
}

function CreatePinForm({ vault, creating, onCancel }: { vault: Vault; creating: boolean; onCancel: () => void }) {
  const [code, setCode] = useState("");
  const [pin, setPinValue] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length >= pin.length && pin.length >= 4 && confirm !== pin;
  const ready = code.replace(/[^A-Za-z0-9]/g, "").length >= 8 && pin.length >= 4 && confirm === pin;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      await vault.createPin(pin, code);
      toast.success(creating ? "PIN criado. Controle de Gastos protegido." : "PIN trocado.");
    } catch (err) {
      toast.error(vaultErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="text-left">
      <p className="mt-2 text-center text-sm text-muted-foreground">
        {creating
          ? "Use o código de recuperação que eu te passei e escolha um PIN de 4 a 8 números."
          : "Digite o código de recuperação e escolha um PIN novo."}
      </p>

      <label className="mt-5 block text-xs font-medium text-muted-foreground" htmlFor="vault-code">
        Código de recuperação
      </label>
      <Input
        id="vault-code"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        placeholder="XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className="mt-1.5 h-12 text-center font-mono tracking-[0.16em]"
      />

      <p className="mt-4 text-xs font-medium text-muted-foreground">Novo PIN</p>
      <PinInput value={pin} onChange={setPinValue} label="Novo PIN" className="mt-1.5" />

      <p className="mt-4 text-xs font-medium text-muted-foreground">Repita o PIN</p>
      <PinInput value={confirm} onChange={setConfirm} label="Repita o PIN" className="mt-1.5" />
      {mismatch && <p className="mt-2 text-center text-xs text-rose-500">Os PINs não batem.</p>}

      <button type="submit" disabled={!ready || busy} className={cn(btnPrimary, "mt-5 h-12 w-full text-[15px]")}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <KeyRound className="h-5 w-5" />}
        {busy ? "Salvando…" : creating ? "Criar PIN" : "Salvar PIN novo"}
      </button>
      {!creating && (
        <button type="button" onClick={onCancel} className={cn(btnGhost, "mt-3 w-full text-xs")}>
          Voltar
        </button>
      )}
    </form>
  );
}
