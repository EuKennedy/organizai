import { useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Fingerprint, KeyRound, Loader2, Lock, ShieldCheck, ScanFace } from "lucide-react";
import { toast } from "sonner";
import { usePrivateVault } from "@/hooks/use-private-vault";
import { passkeysSupported, vaultErrorMessage } from "@/lib/private-vault";
import { PrivateVaultContext } from "@/components/private/vault-context";
import { Input } from "@/components/ui/input";
import { btnPrimary, btnGhost } from "@/lib/ui";
import { cn } from "@/lib/utils";

/**
 * Tranca as telas de finanças atrás de uma passkey (Face ID / Touch ID).
 * Os filhos só montam com o cofre aberto, então nenhum hook de finanças
 * dispara request sem o token.
 */
export function PrivateGate({ children }: { children: ReactNode }) {
  const vault = usePrivateVault();

  if (vault.phase === "unlocked") {
    return (
      <PrivateVaultContext.Provider
        value={{
          lock: vault.lock,
          lockEverywhere: vault.lockEverywhere,
          addDevice: vault.addDevice,
          devices: vault.status?.devices ?? [],
        }}
      >
        {children}
      </PrivateVaultContext.Provider>
    );
  }

  return <LockScreen vault={vault} />;
}

function LockScreen({ vault }: { vault: ReturnType<typeof usePrivateVault> }) {
  const [busy, setBusy] = useState(false);
  const [useCode, setUseCode] = useState(false);
  const [code, setCode] = useState("");
  const supported = passkeysSupported();
  const isApple = /iPhone|iPad|Macintosh|Mac OS X/i.test(navigator.userAgent);
  const settingUp = vault.phase === "setup" || useCode;

  const unlock = async () => {
    setBusy(true);
    try {
      await vault.unlock();
    } catch (err) {
      toast.error(vaultErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const setup = async () => {
    setBusy(true);
    try {
      const { backedUp } = await vault.setup(code);
      toast.success(
        backedUp
          ? "Cofre criado. A passkey foi pro seu iCloud e já vale no Mac também."
          : "Cofre criado neste aparelho."
      );
    } catch (err) {
      toast.error(vaultErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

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
          ) : settingUp ? (
            <KeyRound className="h-7 w-7" />
          ) : (
            <Lock className="h-7 w-7" />
          )}
        </div>

        <p className="mt-5 text-[10px] font-semibold uppercase tracking-[0.22em] text-primary/80">
          Área privada
        </p>
        <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight">
          {settingUp ? (
            <>
              Criar seu <span className="font-serif italic text-primary">cofre</span>
            </>
          ) : (
            <>
              Controle de <span className="font-serif italic text-primary">Gastos</span>
            </>
          )}
        </h1>

        {vault.phase === "checking" && (
          <p className="mt-2 text-sm text-muted-foreground">Conferindo o cofre…</p>
        )}

        {vault.phase === "error" && (
          <>
            <p className="mt-2 text-sm text-muted-foreground">{vault.error}</p>
            <button onClick={() => void vault.refresh()} className={cn(btnPrimary, "mt-6 w-full")}>
              Tentar de novo
            </button>
          </>
        )}

        {!supported && vault.phase !== "checking" && vault.phase !== "error" && (
          <p className="mt-3 text-sm text-muted-foreground">
            Este navegador não suporta passkeys. Abra no iPhone ou no Mac (Safari ou Chrome).
          </p>
        )}

        {supported && vault.phase === "locked" && !useCode && (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              Só abre com a passkey do seu Apple ID{isApple ? "." : " — use seu iPhone ou Mac."}
            </p>
            <button
              onClick={unlock}
              disabled={busy}
              className={cn(btnPrimary, "mt-6 h-12 w-full text-[15px]")}
            >
              {busy ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <ScanFace className="h-5 w-5" />
              )}
              {busy ? "Confirmando…" : "Abrir com Face ID"}
            </button>
            <button onClick={() => setUseCode(true)} className={cn(btnGhost, "mt-3 text-xs")}>
              Perdi o acesso · usar código de recuperação
            </button>
          </>
        )}

        {supported && settingUp && (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {vault.phase === "setup"
                ? "Digite o código de configuração. Depois o Face ID cria uma passkey que fica no seu iCloud e passa a valer no iPhone e no Mac."
                : "Digite o código de recuperação para criar uma passkey nova neste aparelho."}
            </p>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              className="mt-5 h-12 text-center font-mono text-base tracking-[0.18em]"
            />
            <button
              onClick={setup}
              disabled={busy || code.replace(/[^A-Za-z0-9]/g, "").length < 8}
              className={cn(btnPrimary, "mt-3 h-12 w-full text-[15px]")}
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Fingerprint className="h-5 w-5" />}
              {busy ? "Criando…" : "Criar passkey"}
            </button>
            {useCode && (
              <button onClick={() => setUseCode(false)} className={cn(btnGhost, "mt-3 text-xs")}>
                Voltar
              </button>
            )}
          </>
        )}

        <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground/70">
          <ShieldCheck className="h-3.5 w-3.5" />
          Protegido no servidor: sem a passkey, os dados não saem do banco.
        </p>
      </motion.div>
    </div>
  );
}
