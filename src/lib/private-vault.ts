/**
 * Cofre privado das finanças (cliente).
 *
 * O token da sessão privada fica só neste aparelho (localStorage) e vai no
 * header `x-private-token` de toda request ao Supabase (ver lib/supabase.ts).
 * As policies do banco (migration v19) só liberam as tabelas financeiras
 * com um token válido — quem não tem a passkey (Face ID no iCloud do dono)
 * não lê nem escreve nada de finanças, nem pela API.
 */
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { supabase } from "@/lib/supabase";
import { getPrivateToken, setPrivateToken } from "@/lib/private-token";

export { getPrivateToken } from "@/lib/private-token";

const listeners = new Set<() => void>();

/** Avisa quem está ouvindo (useSyncExternalStore) que o token mudou. */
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

async function call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("private-vault", {
    body: { action, ...payload },
  });
  if (error) {
    let message = error.message;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === "function") {
      try {
        const body = await ctx.json();
        if (body?.error) message = body.error;
      } catch {
        // ignore
      }
    }
    throw new Error(message);
  }
  if (data && typeof data === "object" && "error" in data && data.error) {
    throw new Error(String(data.error));
  }
  return data as T;
}

export interface VaultStatus {
  hasPasskeys: boolean;
  unlocked: boolean;
  expiresAt: string | null;
  devices: { label: string | null; createdAt: string; lastUsedAt: string | null }[];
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

/** O navegador sabe usar passkeys? */
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

export async function fetchVaultStatus(): Promise<VaultStatus> {
  const status = await call<VaultStatus>("status");
  // Token vencido/revogado no servidor → limpa o local.
  if (!status.unlocked && getPrivateToken()) saveToken(null);
  return status;
}

/** Face ID / Touch ID com a passkey existente → abre o cofre. */
export async function unlockWithPasskey(): Promise<void> {
  const optionsJSON = await call<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("auth_options");
  const response = await startAuthentication({ optionsJSON });
  const { token } = await call<{ token: string; expiresAt: string }>("auth_verify", {
    response,
    label: deviceLabel(),
  });
  saveToken(token);
}

/**
 * Cria uma passkey neste aparelho (vai pro iCloud Keychain no iPhone/Mac).
 * Primeira vez: exige o código de configuração. Depois: exige o cofre aberto.
 */
export async function registerPasskey(code?: string): Promise<{ backedUp: boolean }> {
  const payload = code ? { code } : {};
  const optionsJSON = await call<Parameters<typeof startRegistration>[0]["optionsJSON"]>(
    "register_options",
    payload
  );
  const response = await startRegistration({ optionsJSON });
  const { token, backedUp } = await call<{ token: string; expiresAt: string; backedUp: boolean }>(
    "register_verify",
    { ...payload, response, label: deviceLabel() }
  );
  saveToken(token);
  return { backedUp };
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

/** Mensagem amigável pros erros do WebAuthn / função. */
export function vaultErrorMessage(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  const message = err instanceof Error ? err.message : String(err);
  if (name === "NotAllowedError" || /NotAllowedError|cancel|timed out/i.test(message)) {
    return "Cancelado ou sem resposta. Tenta de novo.";
  }
  if (name === "InvalidStateError") return "Esse aparelho já tem uma passkey do cofre.";
  if (message === "NO_PASSKEY") return "O cofre ainda não foi configurado.";
  if (message === "CODE_REQUIRED") return "Digite o código de configuração.";
  return message || "Não deu certo. Tenta de novo.";
}
