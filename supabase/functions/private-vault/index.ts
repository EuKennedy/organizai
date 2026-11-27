// Edge Function: private-vault
//
// Cofre privado das finanças com PIN. O casal usa uma conta só, então quem
// separa as finanças é o PIN: só quem sabe o PIN abre o Controle de Gastos.
// A proteção é no servidor: sem uma sessão aberta pelo PIN, as policies do
// banco (migration v19/v20) não entregam nenhuma tabela financeira.
//
// Ações (POST JSON { action, ... }), todas exigem o JWT do usuário logado:
//   status                 → { hasPin, pinEnabled, unlocked, expiresAt, lockedUntil }
//   unlock   { pin }       → { token, expiresAt }
//       - com o PIN desligado (pin_enabled = false), abre sem PIN pra quem
//         estiver logado na conta do casal
//   set_pin_enabled { enabled } → liga/desliga o PIN (exige o cofre aberto);
//       ligar de novo derruba as sessões dos outros aparelhos
//   set_pin  { pin, code? } → cria/troca o PIN e já abre o cofre
//       - com o cofre aberto: troca sem código
//       - sem PIN ainda, ou esqueceu: exige o código de recuperação
//   lock                   → fecha o cofre neste aparelho
//   lock_all               → fecha em todos os aparelhos (exige estar aberto)
//
// Contra chute: 5 PINs errados seguidos bloqueiam por 15 min, e cada nova
// rodada de erros dobra o tempo (até 24h). O PIN é guardado com PBKDF2.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 210_000;
const MAX_ATTEMPTS = 5;
const BASE_LOCK_MINUTES = 15;
const MAX_LOCK_MINUTES = 24 * 60;

// deno-lint-ignore no-explicit-any
const admin: any = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-device-type, x-private-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------
function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

async function hashPin(pin: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return hex(bits);
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function validPin(pin: unknown): pin is string {
  return typeof pin === "string" && /^\d{4,8}$/.test(pin);
}

interface Caller {
  userId: string;
  coupleId: string;
}

async function requireUser(req: Request): Promise<Caller> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Não autenticado");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "Sessão inválida");
  const { data: member } = await admin
    .from("couple_members")
    .select("couple_id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!member?.couple_id) throw new HttpError(403, "Usuário sem casal");
  return { userId: data.user.id, coupleId: member.couple_id };
}

interface VaultRow {
  couple_id: string;
  recovery_hash: string | null;
  pin_hash: string | null;
  pin_salt: string | null;
  failed_attempts: number;
  lock_rounds: number;
  locked_until: string | null;
  pin_enabled: boolean | null;
}

async function getVault(coupleId: string): Promise<VaultRow | null> {
  const { data } = await admin
    .from("private_vault")
    .select("couple_id, recovery_hash, pin_hash, pin_salt, failed_attempts, lock_rounds, locked_until, pin_enabled")
    .eq("couple_id", coupleId)
    .maybeSingle();
  return data as VaultRow | null;
}

async function currentSession(req: Request, coupleId: string) {
  const tok = req.headers.get("x-private-token") ?? "";
  if (tok.length < 32 || tok.length > 200) return null;
  const { data } = await admin
    .from("private_sessions")
    .select("id, expires_at")
    .eq("token_hash", await sha256Hex(tok))
    .eq("couple_id", coupleId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  return data as { id: string; expires_at: string } | null;
}

async function openSession(coupleId: string, label: string | null) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await admin.from("private_sessions").insert({
    couple_id: coupleId,
    token_hash: await sha256Hex(token),
    device_label: label,
    expires_at: expiresAt,
  });
  if (error) throw new Error(error.message);
  return { token, expiresAt };
}

function cleanLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  return label.trim().slice(0, 60) || null;
}

function assertNotLocked(vault: VaultRow) {
  if (vault.locked_until && new Date(vault.locked_until).getTime() > Date.now()) {
    throw new HttpError(429, "LOCKED", { lockedUntil: vault.locked_until });
  }
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------
async function handleStatus(req: Request, caller: Caller) {
  const vault = await getVault(caller.coupleId);
  const session = await currentSession(req, caller.coupleId);
  if (session) {
    await admin.from("private_sessions").update({ last_used_at: new Date().toISOString() }).eq("id", session.id);
  }
  const lockedUntil =
    vault?.locked_until && new Date(vault.locked_until).getTime() > Date.now() ? vault.locked_until : null;
  return {
    hasPin: !!vault?.pin_hash,
    pinEnabled: vault?.pin_enabled !== false,
    unlocked: !!session,
    expiresAt: session?.expires_at ?? null,
    lockedUntil,
  };
}

async function handleUnlock(caller: Caller, body: Record<string, unknown>) {
  const vault = await getVault(caller.coupleId);
  // PIN desligado pelo dono: quem está logado na conta do casal entra direto.
  if (vault && vault.pin_enabled === false) {
    await admin.rpc("private_vault_cleanup");
    return await openSession(caller.coupleId, cleanLabel(body.label));
  }
  if (!vault?.pin_hash || !vault.pin_salt) throw new HttpError(412, "NO_PIN");
  assertNotLocked(vault);
  if (!validPin(body.pin)) throw new HttpError(400, "O PIN tem de 4 a 8 números.");

  const ok = safeEqual(await hashPin(body.pin, vault.pin_salt), vault.pin_hash);
  if (!ok) {
    const attempts = (vault.failed_attempts ?? 0) + 1;
    const patch: Record<string, unknown> = { failed_attempts: attempts };
    let lockedUntil: string | null = null;
    if (attempts >= MAX_ATTEMPTS) {
      const rounds = (vault.lock_rounds ?? 0) + 1;
      const minutes = Math.min(BASE_LOCK_MINUTES * 2 ** (rounds - 1), MAX_LOCK_MINUTES);
      lockedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
      Object.assign(patch, { failed_attempts: 0, lock_rounds: rounds, locked_until: lockedUntil });
    }
    await admin.from("private_vault").update(patch).eq("couple_id", caller.coupleId);
    if (lockedUntil) throw new HttpError(429, "LOCKED", { lockedUntil });
    throw new HttpError(403, "WRONG_PIN", { attemptsLeft: MAX_ATTEMPTS - attempts });
  }

  await admin
    .from("private_vault")
    .update({ failed_attempts: 0, lock_rounds: 0, locked_until: null })
    .eq("couple_id", caller.coupleId);
  await admin.rpc("private_vault_cleanup");
  return await openSession(caller.coupleId, cleanLabel(body.label));
}

async function handleSetPin(req: Request, caller: Caller, body: Record<string, unknown>) {
  if (!validPin(body.pin)) throw new HttpError(400, "O PIN tem de 4 a 8 números.");
  const vault = await getVault(caller.coupleId);
  if (!vault) throw new HttpError(412, "O cofre ainda não foi preparado.");

  // Trocar com o cofre aberto não precisa de código. Criar ou recuperar, sim.
  const session = await currentSession(req, caller.coupleId);
  if (!session) {
    assertNotLocked(vault);
    const typed = typeof body.code === "string" ? normalizeCode(body.code) : "";
    if (!typed) throw new HttpError(403, "CODE_REQUIRED");
    if (!vault.recovery_hash || !safeEqual(await sha256Hex(typed), vault.recovery_hash)) {
      const attempts = (vault.failed_attempts ?? 0) + 1;
      const patch: Record<string, unknown> = { failed_attempts: attempts };
      if (attempts >= MAX_ATTEMPTS) {
        const rounds = (vault.lock_rounds ?? 0) + 1;
        const minutes = Math.min(BASE_LOCK_MINUTES * 2 ** (rounds - 1), MAX_LOCK_MINUTES);
        Object.assign(patch, {
          failed_attempts: 0,
          lock_rounds: rounds,
          locked_until: new Date(Date.now() + minutes * 60 * 1000).toISOString(),
        });
      }
      await admin.from("private_vault").update(patch).eq("couple_id", caller.coupleId);
      throw new HttpError(403, "WRONG_CODE");
    }
  }

  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const pinHash = await hashPin(body.pin, salt);
  const { error } = await admin
    .from("private_vault")
    .update({
      pin_hash: pinHash,
      pin_salt: salt,
      failed_attempts: 0,
      lock_rounds: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq("couple_id", caller.coupleId);
  if (error) throw new Error(error.message);

  // PIN novo derruba as sessões antigas (outros aparelhos pedem o PIN novo).
  await admin.from("private_sessions").delete().eq("couple_id", caller.coupleId);
  return await openSession(caller.coupleId, cleanLabel(body.label));
}

async function handleLock(req: Request, caller: Caller, all: boolean) {
  const session = await currentSession(req, caller.coupleId);
  if (all) {
    if (!session) throw new HttpError(403, "Cofre fechado");
    await admin.from("private_sessions").delete().eq("couple_id", caller.coupleId);
    return { ok: true };
  }
  if (session) await admin.from("private_sessions").delete().eq("id", session.id);
  return { ok: true };
}

async function handleSetPinEnabled(req: Request, caller: Caller, body: Record<string, unknown>) {
  if (typeof body.enabled !== "boolean") throw new HttpError(400, "Diga se o PIN fica ligado ou não.");
  const session = await currentSession(req, caller.coupleId);
  if (!session) throw new HttpError(403, "Cofre fechado");
  const vault = await getVault(caller.coupleId);
  if (!vault) throw new HttpError(412, "O cofre ainda não foi preparado.");
  if (body.enabled && !vault.pin_hash) throw new HttpError(412, "NO_PIN");

  const { error } = await admin
    .from("private_vault")
    .update({
      pin_enabled: body.enabled,
      failed_attempts: 0,
      lock_rounds: 0,
      locked_until: null,
      updated_at: new Date().toISOString(),
    })
    .eq("couple_id", caller.coupleId);
  if (error) throw new Error(error.message);

  // Religou: os outros aparelhos voltam a pedir o PIN. Este continua aberto.
  if (body.enabled) {
    await admin.from("private_sessions").delete().eq("couple_id", caller.coupleId).neq("id", session.id);
  }
  return { ok: true, pinEnabled: body.enabled };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  try {
    const caller = await requireUser(req);
    switch (body.action) {
      case "status":
        return json(await handleStatus(req, caller));
      case "unlock":
        return json(await handleUnlock(caller, body));
      case "set_pin":
        return json(await handleSetPin(req, caller, body));
      case "lock":
        return json(await handleLock(req, caller, false));
      case "lock_all":
        return json(await handleLock(req, caller, true));
      case "set_pin_enabled":
        return json(await handleSetPinEnabled(req, caller, body));
      default:
        return json({ error: "Ação desconhecida" }, 400);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : "Erro inesperado";
    const extra = err instanceof HttpError ? err.extra : {};
    // Nunca loga PIN nem código: só a ação e o status.
    console.error("[private-vault]", body.action, status, message);
    return json({ error: message, ...extra }, status);
  }
});
