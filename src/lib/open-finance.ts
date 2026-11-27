import { supabase } from "@/lib/supabase";

/**
 * Cliente da Edge Function `open-finance`. Todas as chamadas à Pluggy passam
 * por ela — o browser nunca vê o client_secret.
 */
async function call<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("open-finance", {
    body: { action, ...payload },
  });
  if (error) {
    // FunctionsHttpError carrega a Response; tenta extrair a mensagem do JSON.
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

export interface SyncResult {
  connectionId: string;
  accounts: number;
  fetched: number;
  changed: number;
  removed: number;
  error?: string;
}

/** Erro devolvido pela função quando as credenciais da Pluggy ainda não foram cadastradas. */
export const PLUGGY_NOT_CONFIGURED = "PLUGGY_NOT_CONFIGURED";

export const openFinance = {
  status: () => call<{ configured: boolean }>("status"),
  /** Valida as credenciais na Pluggy e guarda no Vault do Supabase (nunca no browser). */
  configure: (clientId: string, clientSecret: string) =>
    call<{ configured: boolean }>("configure", { clientId, clientSecret }),
  connectToken: (itemId?: string) =>
    call<{ accessToken: string }>("connect_token", itemId ? { itemId } : {}),
  registerItem: (itemId: string) =>
    call<{ connectionId: string; result: SyncResult }>("register_item", { itemId }),
  sync: (connectionId?: string) =>
    call<{ results: SyncResult[] }>("sync", connectionId ? { connectionId } : {}),
  disconnect: (connectionId: string, purge: boolean) =>
    call<{ ok: true }>("disconnect", { connectionId, purge }),
};

/**
 * Abre o widget Pluggy Connect. O SDK é carregado sob demanda (só quem
 * conecta banco baixa os ~100kb).
 */
export async function openPluggyConnect(opts: {
  connectToken: string;
  updateItem?: string;
  theme?: "light" | "dark";
  onSuccess: (itemId: string) => void | Promise<void>;
  /** itemId vem quando o item foi criado mas ficou pendente (ex.: autorização no app do banco). */
  onError?: (message: string, code?: string, itemId?: string) => void;
  onClose?: () => void;
}): Promise<void> {
  const { PluggyConnect } = await import("pluggy-connect-sdk");
  const includeSandbox = import.meta.env.VITE_PLUGGY_INCLUDE_SANDBOX === "true";
  const widget = new PluggyConnect({
    connectToken: opts.connectToken,
    includeSandbox,
    updateItem: opts.updateItem,
    language: "pt",
    theme: opts.theme,
    countries: ["BR"],
    onSuccess: async ({ item }) => {
      await opts.onSuccess(item.id);
    },
    onError: ({ message, code, data }) => opts.onError?.(message, code, data?.item?.id),
    onClose: () => opts.onClose?.(),
  });
  await widget.init();
}

/** Mensagem amigável pro status do item na Pluggy. */
export function describeConnectionStatus(status: string | null, executionStatus: string | null): {
  tone: "ok" | "warn" | "error";
  label: string;
} {
  switch (status) {
    case "UPDATED":
      return { tone: "ok", label: "Conectado" };
    case "UPDATING":
      return { tone: "warn", label: "Atualizando no banco…" };
    case "LOGIN_ERROR":
      return { tone: "error", label: "Reconexão necessária" };
    case "WAITING_USER_INPUT":
      return { tone: "warn", label: "Aguardando sua ação" };
    case "OUTDATED":
      return executionStatus === "USER_AUTHORIZATION_REVOKED"
        ? { tone: "error", label: "Consentimento revogado" }
        : { tone: "warn", label: "Desatualizado" };
    case "DELETED":
      return { tone: "error", label: "Removido no MeuPluggy" };
    default:
      return { tone: "warn", label: "Conectando…" };
  }
}
