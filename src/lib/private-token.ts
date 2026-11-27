/**
 * Token da sessão privada (cofre das finanças) guardado neste aparelho.
 * Módulo sem dependências pra poder ser usado pelo próprio cliente Supabase
 * (lib/supabase.ts) sem import circular.
 */
const KEY = "organizai-private-session";

export function getPrivateToken(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && v.length >= 32 ? v : null;
  } catch {
    return null;
  }
}

export function setPrivateToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  } catch {
    // modo privado / storage bloqueado: o cofre fecha ao recarregar
  }
}
