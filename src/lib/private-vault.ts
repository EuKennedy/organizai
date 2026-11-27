/**
 * Cofre privado das finanças (cliente) — desbloqueio por PIN.
 *
 * O token da sessão privada fica só neste aparelho (localStorage) e vai no
 * header `x-private-token` de toda request ao Supabase (ver lib/supabase.ts).
 * As policies do banco (migrations v19/v20) só liberam as tabelas financeiras
 * com um token válido — sem o PIN, nada de finanças sai do banco.
 */
import { supabase } from "@/lib/supabase";
import { getPrivateToken, setPrivateToken } from "@/lib/private-token";

export { getPrivateToken } from "@/lib/private-token";

const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function subscribePrivateToken(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.includes("private")) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function saveToken(token: string | null) {
  setPrivateToken(token);
  emit();
}

/** Erro da função com os campos extras (tentativas restantes, bloqueio…). */
export class VaultError extends Error {
  attemptsLeft?: number;
  lockedUntil?: string;
  constructor(message: string, attemptsLeft?: number, lockedUntil?: string) {
    super(message);
    this.attemptsLeft = attemptsLeft;
    this.lockedUntil = lockedUntil;
  }
}

async function call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("private-vault", {
    body: { action, ...payload },
  });
  if (error) {
    let message = error.message;
    let attemptsLeft: number | undefined;
    let lockedUntil: string | undefined;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const body = await ctx.json();
        if (body?.error) message = body.error;
        if (typeof body?.attemptsLeft === "number") attemptsLeft = body.attemptsLeft;
        if (typeof body?.lockedUntil === "string") lockedUntil = body.lockedUntil;
      } catch {
        // ignore
      }
    }
    throw new VaultError(message, attemptsLeft, lockedUntil);
  }
  if (data && typeof data === "object" && "error" in data && data.error) {
    throw new VaultError(String(data.error));
  }
  return data as T;
}

export interface VaultStatus {
  hasPin: boolean;
  /** false = o dono desligou o PIN: quem está logado entra direto */
  pinEnabled: boolean;
  unlocked: boolean;
  expiresAt: string | null;
  lockedUntil: string | null;
}

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac";
  if (/Android/i.test(ua)) return "Android";
  if (/Windows/i.test(ua)) return "Windows";
  return "Navegador";
}

export async function fetchVaultStatus(): Promise<VaultStatus> {
  const status = await call<VaultStatus>("status");
  // Token vencido/revogado no servidor → limpa o local.
  if (!status.unlocked && getPrivateToken()) saveToken(null);
  // função antiga não manda o campo: PIN ligado
  return { ...status, pinEnabled: status.pinEnabled !== false };
}

/** Abre o cofre com o PIN. */
export async function unlockWithPin(pin: string): Promise<void> {
  const { token } = await call<{ token: string; expiresAt: string }>("unlock", {
    pin,
    label: deviceLabel(),
  });
  saveToken(token);
}

/** PIN desligado: abre o cofre neste aparelho sem PIN. */
export async function openWithoutPin(): Promise<void> {
  const { token } = await call<{ token: string; expiresAt: string }>("unlock", { label: deviceLabel() });
  saveToken(token);
}

/** Liga/desliga o PIN (exige o cofre aberto). Religar fecha os outros aparelhos. */
export async function setPinEnabled(enabled: boolean): Promise<void> {
  await call("set_pin_enabled", { enabled });
}

/**
 * Cria ou troca o PIN. Com o cofre aberto, troca direto. Sem PIN ainda (ou
 * esqueceu), precisa do código de recuperação. Já deixa o cofre aberto.
 */
export async function setPin(pin: string, code?: string): Promise<void> {
  const { token } = await call<{ token: string; expiresAt: string }>("set_pin", {
    pin,
    ...(code ? { code } : {}),
    label: deviceLabel(),
  });
  saveToken(token);
}

/** Fecha o cofre neste aparelho. */
export async function lockVault(): Promise<void> {
  try {
    await call("lock");
  } finally {
    saveToken(null);
  }
}

/** Fecha o cofre em todos os aparelhos (exige estar aberto). */
export async function lockVaultEverywhere(): Promise<void> {
  try {
    await call("lock_all");
  } finally {
    saveToken(null);
  }
}

function formatTime(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** Mensagem amigável pros erros do cofre. */
export function vaultErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof VaultError) {
    if (message === "WRONG_PIN") {
      return err.attemptsLeft !== undefined && err.attemptsLeft <= 2
        ? `PIN errado. Mais ${err.attemptsLeft} tentativa${err.attemptsLeft === 1 ? "" : "s"} antes de bloquear.`
        : "PIN errado.";
    }
    if (message === "LOCKED") {
      return err.lockedUntil
        ? `Muitas tentativas erradas. Bloqueado até ${formatTime(err.lockedUntil)}.`
        : "Muitas tentativas erradas. Tenta mais tarde.";
    }
  }
  if (message === "WRONG_CODE") return "Código de recuperação incorreto.";
  if (message === "CODE_REQUIRED") return "Digite o código de recuperação.";
  if (message === "NO_PIN") return "Ainda não tem PIN. Crie um primeiro.";
  return message || "Não deu certo. Tenta de novo.";
}
