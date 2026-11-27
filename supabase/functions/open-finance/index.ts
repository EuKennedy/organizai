// Edge Function: open-finance
//
// Ponte entre o OrganizAI e a Pluggy (Open Finance / MeuPluggy).
// O client_secret da Pluggy vive SÓ aqui (secret da Edge Function).
//
// Ações (POST JSON { action, ... }):
//   connect_token  (usuário logado) → token de 30min pro widget Pluggy Connect
//   register_item  (usuário logado) → salva o item conectado e roda a 1ª sync
//   sync           (usuário logado) → re-sincroniza 1 ou todas as conexões do casal
//   disconnect     (usuário logado) → revoga o consentimento na Pluggy e apaga a conexão
//   cron           (header X-Cron-Secret) → sincroniza todas as conexões
//   (webhook)      POST ?webhook=1&token=... vindo da Pluggy
//
// Deploy: funciona com "Verify JWT" ligado ou desligado. O JWT do usuário é
// sempre validado aqui dentro. Com "Verify JWT" LIGADO o gateway barra o
// webhook da Pluggy (ela não manda JWT) — aí a atualização vem do cron diário
// e do botão "Sincronizar". Pra receber o webhook, desligue "Verify JWT".
//
// Config: variáveis de ambiente OU Supabase Vault (nomes `organizai_of_*`,
// ver migration v17). As credenciais da Pluggy são gravadas no Vault pelo
// próprio app (ação `configure`), então não precisa mexer em secrets à mão.
//   PLUGGY_CLIENT_ID / PLUGGY_CLIENT_SECRET      → organizai_of_pluggy_client_id / _secret
//   OPEN_FINANCE_WEBHOOK_TOKEN                   → organizai_of_webhook_token
//   OPEN_FINANCE_CRON_SECRET                     → organizai_of_cron_secret
//   PLUGGY_WEBHOOK_SIGNING_SECRET (opcional)     → organizai_of_webhook_signing_secret
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injetados)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  buildCategoryIndex,
  last4,
  mapTransaction,
  ownerPrefixes,
  type CategoryIndex,
  type PluggyAccount,
  type PluggyCategory,
  type PluggyTransaction,
  type TransactionRow,
} from "./mapping.ts";


declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const PLUGGY_API = "https://api.pluggy.ai";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const FIRST_SYNC_DAYS = 365; // Open Finance entrega até 12 meses
const RESYNC_OVERLAP_DAYS = 10; // pega pendentes que viraram postadas
const UPSERT_CHUNK = 500;

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const admin: any = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-type, x-private-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// -----------------------------------------------------------------------------
// Runtime config (env → Vault)
// -----------------------------------------------------------------------------
interface RuntimeConfig {
  clientId: string;
  clientSecret: string;
  webhookToken: string;
  cronSecret: string;
  signingSecret: string;
}

const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/open-finance`;
let cachedConfig: { value: RuntimeConfig; exp: number } | null = null;

async function runtimeConfig(force = false): Promise<RuntimeConfig> {
  if (!force && cachedConfig && cachedConfig.exp > Date.now()) return cachedConfig.value;
  let vault: Record<string, string> = {};
  try {
    const { data, error } = await admin.rpc("of_runtime_config");
    if (error) throw new Error(error.message);
    vault = (data ?? {}) as Record<string, string>;
    // Registra a própria URL pro pg_cron conseguir chamar a função.
    if (vault.organizai_of_function_url !== FUNCTION_URL) {
      await admin.rpc("of_set_secret", { p_name: "organizai_of_function_url", p_value: FUNCTION_URL });
    }
    // Chave pública (anon): o pg_cron manda no Authorization pra passar pelo
    // "Verify JWT" do gateway quando ele estiver ligado.
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    if (anonKey && vault.organizai_of_anon_key !== anonKey) {
      await admin.rpc("of_set_secret", { p_name: "organizai_of_anon_key", p_value: anonKey });
    }
  } catch (err) {
    console.warn("[open-finance] vault config unavailable", err);
  }
  const pick = (env: string, key: string) => Deno.env.get(env) || vault[key] || "";
  const value: RuntimeConfig = {
    clientId: pick("PLUGGY_CLIENT_ID", "organizai_of_pluggy_client_id"),
    clientSecret: pick("PLUGGY_CLIENT_SECRET", "organizai_of_pluggy_client_secret"),
    webhookToken: pick("OPEN_FINANCE_WEBHOOK_TOKEN", "organizai_of_webhook_token"),
    cronSecret: pick("OPEN_FINANCE_CRON_SECRET", "organizai_of_cron_secret"),
    signingSecret: pick("PLUGGY_WEBHOOK_SIGNING_SECRET", "organizai_of_webhook_signing_secret"),
  };
  cachedConfig = { value, exp: Date.now() + 60_000 };
  return value;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// -----------------------------------------------------------------------------
// Pluggy client
// -----------------------------------------------------------------------------
let cachedApiKey: { key: string; exp: number } | null = null;

async function pluggyAuth(clientId: string, clientSecret: string): Promise<string> {
  const res = await fetch(`${PLUGGY_API}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId, clientSecret }),
  });
  if (!res.ok) {
    const text = await res.text();
    const expired = text.includes("CLIENT_SECRET_EXPIRED");
    throw new HttpError(
      expired ? 409 : 502,
      expired
        ? "O Client Secret da Pluggy expirou. Gere um novo no painel da Pluggy e cadastre de novo."
        : `A Pluggy recusou as credenciais (${res.status}). Confira o Client ID e o Client Secret.`
    );
  }
  const { apiKey } = await res.json();
  return apiKey as string;
}

async function pluggyApiKey(): Promise<string> {
  if (cachedApiKey && cachedApiKey.exp > Date.now()) return cachedApiKey.key;
  const cfg = await runtimeConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new HttpError(412, "PLUGGY_NOT_CONFIGURED");
  }
  const apiKey = await pluggyAuth(cfg.clientId, cfg.clientSecret);
  // Vale 2h; renovamos com folga.
  cachedApiKey = { key: apiKey, exp: Date.now() + 100 * 60 * 1000 };
  return apiKey;
}

async function pluggy<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const key = await pluggyApiKey();
  const url = path.startsWith("http") ? path : `${PLUGGY_API}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", "X-API-KEY": key, ...(init.headers ?? {}) },
  });
  if (res.status === 401) cachedApiKey = null;
  if (!res.ok) {
    const text = await res.text();
    throw new HttpError(res.status === 404 ? 404 : 502, `Pluggy ${init.method ?? "GET"} ${path.split("?")[0]} → ${res.status}: ${text.slice(0, 300)}`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

interface PluggyItem {
  id: string;
  status?: string;
  executionStatus?: string;
  clientUserId?: string | null;
  createdAt?: string;
  consentExpiresAt?: string | null;
  error?: { code?: string; message?: string } | null;
  connector?: { id?: number; name?: string; imageUrl?: string; primaryColor?: string } | null;
}

let categoryCache: { index: CategoryIndex; exp: number } | null = null;

async function categoryIndex(): Promise<CategoryIndex> {
  if (categoryCache && categoryCache.exp > Date.now()) return categoryCache.index;
  const all: PluggyCategory[] = [];
  try {
    for (let page = 1; page <= 10; page++) {
      const res = await pluggy<{ results: PluggyCategory[]; totalPages?: number }>(
        `/categories?pageSize=500&page=${page}`
      );
      all.push(...res.results);
      if (!res.totalPages || page >= res.totalPages) break;
    }
  } catch (err) {
    // Sem categorias da Pluggy, cai no fallback por descrição.
    console.warn("[open-finance] categories unavailable", err);
  }
  const index = buildCategoryIndex(all);
  categoryCache = { index, exp: Date.now() + 12 * 60 * 60 * 1000 };
  return index;
}

async function listTransactions(accountId: string, dateFrom: string): Promise<PluggyTransaction[]> {
  const base = `/v2/transactions?accountId=${encodeURIComponent(accountId)}&dateFrom=${dateFrom}`;
  const out: PluggyTransaction[] = [];
  let path: string | null = base;
  let guard = 0;
  while (path && guard++ < 60) {
    const res: { results: PluggyTransaction[]; next?: string | null } = await pluggy(path);
    out.push(...(res.results ?? []));
    const next = res.next;
    if (!next) break;
    if (next.startsWith("http")) path = next;
    else if (next.startsWith("/")) path = next;
    else if (next.startsWith("?")) path = `/v2/transactions${next}`;
    else path = `${base}&after=${encodeURIComponent(next)}`;
  }
  return out;
}

// -----------------------------------------------------------------------------
// Auth helpers
// -----------------------------------------------------------------------------
interface Caller {
  userId: string;
  coupleId: string;
}

async function requireUser(req: Request): Promise<Caller> {
  const header = req.headers.get("Authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Não autenticado");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "Sessão inválida");
  const { data: member } = await admin
    .from("couple_members")
    .select("couple_id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!member?.couple_id) throw new HttpError(403, "Usuário sem casal");

  // Finanças ficam atrás do cofre privado (Face ID). Ver migration v19.
  const privateToken = req.headers.get("x-private-token") ?? "";
  if (privateToken.length < 32 || privateToken.length > 200) throw new HttpError(423, "PRIVATE_LOCKED");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(privateToken));
  const tokenHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const { data: session } = await admin
    .from("private_sessions")
    .select("id")
    .eq("token_hash", tokenHash)
    .eq("couple_id", member.couple_id)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (!session) throw new HttpError(423, "PRIVATE_LOCKED");

  return { userId: data.user.id, coupleId: member.couple_id };
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyWebhook(req: Request, rawBody: string): Promise<boolean> {
  const url = new URL(req.url);
  const cfg = await runtimeConfig();
  if (cfg.webhookToken && safeEqual(url.searchParams.get("token") ?? "", cfg.webhookToken)) return true;

  const sigHeader = req.headers.get("X-Pluggy-Signature");
  if (cfg.signingSecret && sigHeader) {
    const parts = Object.fromEntries(
      sigHeader.split(",").map((p) => p.trim().split("=") as [string, string])
    );
    const t = Number(parts.t);
    if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
    const expected = await hmacHex(cfg.signingSecret, `${parts.t}.${rawBody}`);
    return safeEqual(expected, parts.v1 ?? "");
  }
  return false;
}

// -----------------------------------------------------------------------------
// Sync
// -----------------------------------------------------------------------------
interface ConnectionRow {
  id: string;
  couple_id: string;
  user_id: string;
  item_id: string;
  last_synced_at: string | null;
}

function isoDaysAgo(days: number, from = new Date()): string {
  const d = new Date(from.getTime() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

async function applyItemState(connectionId: string, item: PluggyItem) {
  await admin
    .from("bank_connections")
    .update({
      status: item.status ?? null,
      execution_status: item.executionStatus ?? null,
      consent_expires_at: item.consentExpiresAt ?? null,
      last_error: item.error?.message ?? null,
      connector_id: item.connector?.id ?? null,
      connector_name: item.connector?.name ?? "Banco",
      connector_image_url: item.connector?.imageUrl ?? null,
      connector_color: item.connector?.primaryColor ?? null,
    })
    .eq("id", connectionId);
}

interface SyncResult {
  connectionId: string;
  accounts: number;
  fetched: number;
  changed: number;
  removed: number;
  error?: string;
}

async function syncConnection(conn: ConnectionRow): Promise<SyncResult> {
  const result: SyncResult = { connectionId: conn.id, accounts: 0, fetched: 0, changed: 0, removed: 0 };
  await admin.from("bank_connections").update({ sync_status: "syncing" }).eq("id", conn.id);
  const startedAt = new Date();

  try {
    const item = await pluggy<PluggyItem>(`/items/${conn.item_id}`);
    await applyItemState(conn.id, item);

    const accountsRes = await pluggy<{ results: PluggyAccount[] }>(
      `/accounts?itemId=${encodeURIComponent(conn.item_id)}&pageSize=500`
    );
    const accounts = accountsRes.results ?? [];
    result.accounts = accounts.length;

    if (accounts.length > 0) {
      const { error: accErr } = await admin.from("bank_accounts").upsert(
        accounts.map((a) => ({
          couple_id: conn.couple_id,
          connection_id: conn.id,
          external_id: a.id,
          type: a.type,
          subtype: a.subtype ?? null,
          name: a.marketingName || a.name,
          number_last4: last4(a.number),
          balance: a.balance ?? null,
          currency_code: a.currencyCode ?? "BRL",
          credit_limit: a.creditData?.creditLimit ?? null,
          available_credit_limit: a.creditData?.availableCreditLimit ?? null,
          bill_due_date: a.creditData?.balanceDueDate?.slice(0, 10) ?? null,
        })),
        { onConflict: "external_id" }
      );
      if (accErr) throw new Error(`bank_accounts upsert: ${accErr.message}`);
    }

    const { data: accRows } = await admin
      .from("bank_accounts")
      .select("id, external_id, type")
      .eq("connection_id", conn.id);
    const accByExternal = new Map<string, { id: string; type: "BANK" | "CREDIT" }>(
      (accRows ?? []).map((r: { id: string; external_id: string; type: "BANK" | "CREDIT" }) => [
        r.external_id,
        { id: r.id, type: r.type },
      ])
    );

    const dateFrom = conn.last_synced_at
      ? isoDaysAgo(RESYNC_OVERLAP_DAYS, new Date(conn.last_synced_at))
      : isoDaysAgo(FIRST_SYNC_DAYS);
    const categories = await categoryIndex();
    const owners = ownerPrefixes(accounts.map((a) => a.owner));

    for (const acc of accounts) {
      const local = accByExternal.get(acc.id);
      if (!local) continue;
      const txs = await listTransactions(acc.id, dateFrom);
      result.fetched += txs.length;

      const rows = txs
        .map((tx) => mapTransaction(acc, tx, categories, owners))
        .filter((r): r is TransactionRow => r !== null)
        .map((r) => ({ ...r, couple_id: conn.couple_id, user_id: conn.user_id, bank_account_id: local.id }));

      for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
        const chunk = rows.slice(i, i + UPSERT_CHUNK);
        const { data, error } = await admin.rpc("of_upsert_transactions", { p_rows: chunk });
        if (error) throw new Error(`of_upsert_transactions: ${error.message}`);
        result.changed += Number(data ?? 0);
      }

      if (acc.type === "CREDIT") await syncBills(conn, acc.id, local.id);

      // Pendentes que sumiram no banco (compra cancelada / virou outra id).
      const seen = new Set(rows.map((r) => r.external_id));
      const { data: pending } = await admin
        .from("transactions")
        .select("id, external_id, relationship, silly, note, user_edited")
        .eq("bank_account_id", local.id)
        .eq("source", "open_finance")
        .eq("status", "pending")
        .gte("date", dateFrom);
      type PendingRow = {
        id: string;
        external_id: string;
        relationship: boolean | null;
        silly: boolean | null;
        note: string | null;
        user_edited: boolean | null;
      };
      // Pendente que o dono já marcou (relacionamento, besteira, nota, categoria)
      // não é apagada: perder a marcação é pior que sobrar uma pendente.
      const stale = ((pending ?? []) as PendingRow[])
        .filter((p) => !seen.has(p.external_id))
        .filter((p) => !p.relationship && p.silly === null && !p.note && !p.user_edited)
        .map((p) => p.id);
      if (stale.length > 0) {
        await admin.from("transactions").delete().in("id", stale);
        result.removed += stale.length;
      }
    }

    await admin
      .from("bank_connections")
      .update({ sync_status: "idle", last_synced_at: startedAt.toISOString(), last_error: item.error?.message ?? null })
      .eq("id", conn.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[open-finance] sync failed", conn.id, message);
    result.error = message;
    await admin
      .from("bank_connections")
      .update({ sync_status: "error", last_error: message.slice(0, 500) })
      .eq("id", conn.id);
  }
  return result;
}

interface PluggyBill {
  id: string;
  dueDate?: string | null;
  totalAmount?: number | null;
  minimumPaymentAmount?: number | null;
}

/** Faturas fechadas do cartão. Opcional: se a Pluggy não entregar, segue sem. */
async function syncBills(conn: ConnectionRow, pluggyAccountId: string, localAccountId: string) {
  try {
    const res = await pluggy<{ results?: PluggyBill[] }>(
      `/bills?accountId=${encodeURIComponent(pluggyAccountId)}`
    );
    const rows = (res.results ?? [])
      .filter((b) => b.id && b.dueDate && Number.isFinite(Number(b.totalAmount)))
      .map((b) => ({
        couple_id: conn.couple_id,
        bank_account_id: localAccountId,
        external_id: b.id,
        due_date: b.dueDate!.slice(0, 10),
        total_amount: Number(b.totalAmount),
        minimum_payment: b.minimumPaymentAmount ?? null,
      }));
    if (rows.length === 0) return;
    const { error } = await admin.from("card_bills").upsert(rows, { onConflict: "external_id" });
    if (error) console.warn("[open-finance] card_bills upsert", error.message);
  } catch (err) {
    console.warn("[open-finance] bills unavailable", err instanceof Error ? err.message : err);
  }
}

async function syncWhere(filter: { coupleId?: string; connectionId?: string; itemId?: string }) {
  let q = admin.from("bank_connections").select("id, couple_id, user_id, item_id, last_synced_at");
  if (filter.coupleId) q = q.eq("couple_id", filter.coupleId);
  if (filter.connectionId) q = q.eq("id", filter.connectionId);
  if (filter.itemId) q = q.eq("item_id", filter.itemId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const results: SyncResult[] = [];
  for (const conn of (data ?? []) as ConnectionRow[]) {
    results.push(await syncConnection(conn));
  }
  return results;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------
async function webhookUrl(): Promise<string | undefined> {
  const { webhookToken } = await runtimeConfig();
  if (!webhookToken) return undefined;
  return `${FUNCTION_URL}?webhook=1&token=${encodeURIComponent(webhookToken)}`;
}

async function handleStatus() {
  const cfg = await runtimeConfig();
  return { configured: !!(cfg.clientId && cfg.clientSecret) };
}

async function handleConfigure(body: { clientId?: string; clientSecret?: string }) {
  const clientId = body.clientId?.trim() ?? "";
  const clientSecret = body.clientSecret?.trim() ?? "";
  if (!clientId || !clientSecret) throw new HttpError(400, "Informe o Client ID e o Client Secret");
  if (clientId.length > 200 || clientSecret.length > 200) throw new HttpError(400, "Credenciais inválidas");

  // Só grava se a Pluggy aceitar.
  const apiKey = await pluggyAuth(clientId, clientSecret);

  for (const [name, value] of [
    ["organizai_of_pluggy_client_id", clientId],
    ["organizai_of_pluggy_client_secret", clientSecret],
  ]) {
    const { error } = await admin.rpc("of_set_secret", { p_name: name, p_value: value });
    if (error) throw new Error(`Não foi possível salvar as credenciais: ${error.message}`);
  }
  cachedConfig = null;
  cachedApiKey = { key: apiKey, exp: Date.now() + 100 * 60 * 1000 };
  return { configured: true };
}

async function handleConnectToken(caller: Caller, body: { itemId?: string }) {
  // Sem avoidDuplicates: no MeuPluggy todos os bancos passam pela MESMA conta
  // MeuPluggy, e a Pluggy recusaria o 2º banco (ex.: PicPay depois do Itaú)
  // como "item duplicado".
  const options: Record<string, unknown> = { clientUserId: caller.userId };
  const hook = await webhookUrl();
  if (hook) options.webhookUrl = hook;

  const payload: Record<string, unknown> = { options };
  if (body.itemId) {
    // Só pode atualizar item do próprio casal.
    const { data } = await admin
      .from("bank_connections")
      .select("id")
      .eq("item_id", body.itemId)
      .eq("couple_id", caller.coupleId)
      .maybeSingle();
    if (!data) throw new HttpError(404, "Conexão não encontrada");
    payload.itemId = body.itemId;
  }
  const res = await pluggy<{ accessToken: string }>("/connect_token", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return { accessToken: res.accessToken };
}

async function handleRegisterItem(caller: Caller, body: { itemId?: string }) {
  const itemId = body.itemId?.trim();
  if (!itemId) throw new HttpError(400, "itemId obrigatório");

  const item = await pluggy<PluggyItem>(`/items/${encodeURIComponent(itemId)}`);

  // Garante que o item foi criado por este usuário (via connect token).
  if (item.clientUserId && item.clientUserId !== caller.userId) {
    throw new HttpError(403, "Esse item pertence a outro usuário");
  }
  if (!item.clientUserId) {
    const created = item.createdAt ? new Date(item.createdAt).getTime() : 0;
    if (!created || Date.now() - created > 2 * 60 * 60 * 1000) {
      throw new HttpError(403, "Item sem dono e criado há mais de 2h — reconecte pelo app");
    }
  }

  const { data: existing } = await admin
    .from("bank_connections")
    .select("id, couple_id")
    .eq("item_id", itemId)
    .maybeSingle();
  if (existing && existing.couple_id !== caller.coupleId) {
    throw new HttpError(403, "Esse item já está ligado a outro casal");
  }

  let connectionId = existing?.id as string | undefined;
  if (!connectionId) {
    const { data, error } = await admin
      .from("bank_connections")
      .insert({
        couple_id: caller.coupleId,
        user_id: caller.userId,
        item_id: itemId,
        connector_name: item.connector?.name ?? "Banco",
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    connectionId = data.id;
  }
  await applyItemState(connectionId!, item);

  const [result] = await syncWhere({ connectionId });
  return { connectionId, result };
}

async function handleDisconnect(caller: Caller, body: { connectionId?: string; purge?: boolean }) {
  if (!body.connectionId) throw new HttpError(400, "connectionId obrigatório");
  const { data: conn } = await admin
    .from("bank_connections")
    .select("id, item_id")
    .eq("id", body.connectionId)
    .eq("couple_id", caller.coupleId)
    .maybeSingle();
  if (!conn) throw new HttpError(404, "Conexão não encontrada");

  // Revoga o consentimento e apaga os dados do lado da Pluggy.
  try {
    await pluggy(`/items/${encodeURIComponent(conn.item_id)}`, { method: "DELETE" });
  } catch (err) {
    if (!(err instanceof HttpError && err.status === 404)) throw err;
  }

  if (body.purge) {
    const { data: accs } = await admin.from("bank_accounts").select("id").eq("connection_id", conn.id);
    const ids = (accs ?? []).map((a: { id: string }) => a.id);
    if (ids.length > 0) {
      await admin.from("transactions").delete().in("bank_account_id", ids).eq("source", "open_finance");
    }
  }
  // Contas caem em cascata; transações mantidas ficam com bank_account_id = null.
  await admin.from("bank_connections").delete().eq("id", conn.id);
  return { ok: true };
}

async function handleWebhookEvent(evt: {
  event?: string;
  itemId?: string;
  transactionIds?: string[];
}) {
  const itemId = evt.itemId;
  if (!itemId) return;
  const { data: conn } = await admin
    .from("bank_connections")
    .select("id, couple_id, user_id, item_id, last_synced_at")
    .eq("item_id", itemId)
    .maybeSingle();
  if (!conn) return; // item ainda não registrado (o app registra no onSuccess)

  switch (evt.event) {
    case "item/deleted":
      await admin
        .from("bank_connections")
        .update({ status: "DELETED", sync_status: "error", last_error: "Conexão removida na Pluggy/MeuPluggy" })
        .eq("id", conn.id);
      return;
    case "item/error":
    case "item/waiting_user_action":
    case "item/waiting_user_input": {
      const item = await pluggy<PluggyItem>(`/items/${itemId}`);
      await applyItemState(conn.id, item);
      return;
    }
    case "transactions/deleted": {
      const ids = evt.transactionIds ?? [];
      if (ids.length > 0) {
        await admin
          .from("transactions")
          .delete()
          .eq("couple_id", conn.couple_id)
          .eq("source", "open_finance")
          .in("external_id", ids);
      }
      return;
    }
    case "item/created":
    case "item/updated":
    case "item/login_succeeded":
    case "transactions/created":
    case "transactions/updated":
      await syncConnection(conn as ConnectionRow);
      return;
    default:
      return;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = new URL(req.url);
  const rawBody = await req.text();

  // --- Webhook da Pluggy -----------------------------------------------------
  if (url.searchParams.has("webhook") || req.headers.has("X-Pluggy-Signature")) {
    if (!(await verifyWebhook(req, rawBody))) return json({ error: "unauthorized" }, 401);
    let evt: Record<string, unknown> = {};
    try {
      evt = JSON.parse(rawBody);
    } catch {
      return json({ ok: true });
    }
    // Pluggy exige 2xx em <10s: responde já e processa em background.
    const work = handleWebhookEvent(evt as Parameters<typeof handleWebhookEvent>[0]).catch((err) =>
      console.error("[open-finance] webhook failed", err)
    );
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
    else await work;
    return json({ ok: true });
  }

  let body: Record<string, unknown> = {};
  try {
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  try {
    // --- Cron ----------------------------------------------------------------
    if (body.action === "cron") {
      const { cronSecret } = await runtimeConfig();
      if (!cronSecret || !safeEqual(req.headers.get("X-Cron-Secret") ?? "", cronSecret)) {
        return json({ error: "unauthorized" }, 401);
      }
      const work = syncWhere({}).catch((err) => console.error("[open-finance] cron failed", err));
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
      else await work;
      return json({ ok: true });
    }

    const caller = await requireUser(req);
    switch (body.action) {
      case "status":
        return json(await handleStatus());
      case "configure":
        return json(await handleConfigure(body as { clientId?: string; clientSecret?: string }));
      case "connect_token":
        return json(await handleConnectToken(caller, body as { itemId?: string }));
      case "register_item":
        return json(await handleRegisterItem(caller, body as { itemId?: string }));
      case "sync": {
        const connectionId = typeof body.connectionId === "string" ? body.connectionId : undefined;
        const results = await syncWhere({ coupleId: caller.coupleId, connectionId });
        return json({ results });
      }
      case "disconnect":
        return json(await handleDisconnect(caller, body as { connectionId?: string; purge?: boolean }));
      default:
        return json({ error: "Ação desconhecida" }, 400);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : "Erro inesperado";
    console.error("[open-finance]", body.action, message);
    return json({ error: message }, status);
  }
});
