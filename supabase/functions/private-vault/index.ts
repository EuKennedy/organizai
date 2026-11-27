// Edge Function: private-vault
//
// Cofre privado das finanças. Libera uma "sessão privada" só depois de uma
// passkey (WebAuthn com Face ID / Touch ID). A passkey criada no iPhone fica
// no iCloud Keychain e aparece no Mac do mesmo Apple ID — quem não tem esse
// Apple ID (o celular de outra pessoa) não consegue abrir.
//
// Ações (POST JSON { action, ... }), todas exigem o JWT do usuário logado:
//   status          → { hasPasskeys, unlocked, devices }
//   register_options { code? }  → opções de criação de passkey
//   register_verify  { response, code?, label? } → salva a passkey e já abre
//   auth_options    → opções de autenticação
//   auth_verify      { response, label? } → { token, expiresAt }
//   lock            → encerra a sessão privada deste aparelho
//   lock_all        → encerra todas as sessões privadas
//
// Registrar uma passkey exige: (a) estar com o cofre aberto, ou (b) o código
// de configuração/recuperação (só o hash fica no banco).
//
// Deploy: pode ficar com "Verify JWT" ligado (o app sempre manda o JWT).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "npm:@simplewebauthn/server@14.1.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

/** Origens onde o app roda. O rpID é o hostname da origem. */
const ALLOWED_ORIGINS = (Deno.env.get("PRIVATE_VAULT_ORIGINS") ??
  "https://eukennedy.github.io,http://localhost:5173,http://localhost:4173")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const SESSION_DAYS = 30;
const RP_NAME = "OrganizAI — Controle de Gastos";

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
  constructor(public status: number, message: string) {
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

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Normaliza o código digitado: só letras/números, maiúsculo. */
function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function originOf(req: Request): { origin: string; rpID: string } {
  const origin = req.headers.get("Origin") ?? "";
  if (!ALLOWED_ORIGINS.includes(origin)) {
    throw new HttpError(403, "Origem não autorizada pro cofre");
  }
  return { origin, rpID: new URL(origin).hostname };
}

interface Caller {
  userId: string;
  email: string;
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
  return { userId: data.user.id, email: data.user.email ?? "organizai", coupleId: member.couple_id };
}

async function currentSession(req: Request, coupleId: string) {
  const tok = req.headers.get("x-private-token") ?? "";
  if (tok.length < 32 || tok.length > 200) return null;
  const hash = await sha256Hex(tok);
  const { data } = await admin
    .from("private_sessions")
    .select("id, expires_at")
    .eq("token_hash", hash)
    .eq("couple_id", coupleId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  return data as { id: string; expires_at: string } | null;
}

async function storeChallenge(coupleId: string, kind: "register" | "authenticate", challenge: string) {
  await admin.from("private_challenges").delete().eq("couple_id", coupleId).eq("kind", kind);
  const { error } = await admin.from("private_challenges").insert({ couple_id: coupleId, kind, challenge });
  if (error) throw new Error(error.message);
}

/** Consome o desafio (uso único). */
async function takeChallenge(coupleId: string, kind: "register" | "authenticate"): Promise<string> {
  const { data } = await admin
    .from("private_challenges")
    .select("id, challenge, expires_at")
    .eq("couple_id", coupleId)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) throw new HttpError(400, "Desafio expirado. Tenta de novo.");
  await admin.from("private_challenges").delete().eq("id", data.id);
  if (new Date(data.expires_at).getTime() < Date.now()) {
    throw new HttpError(400, "Demorou demais. Tenta de novo.");
  }
  return data.challenge as string;
}

async function listCredentials(coupleId: string) {
  const { data } = await admin
    .from("private_credentials")
    .select("credential_id, public_key, counter, transports, device_label, created_at, last_used_at")
    .eq("couple_id", coupleId)
    .order("created_at", { ascending: true });
  return (data ?? []) as {
    credential_id: string;
    public_key: string;
    counter: number;
    transports: string[];
    device_label: string | null;
    created_at: string;
    last_used_at: string | null;
  }[];
}

/** Pode registrar passkey nova? Cofre aberto OU código de configuração certo. */
async function assertMayRegister(req: Request, caller: Caller, code: unknown) {
  if (await currentSession(req, caller.coupleId)) return;
  const { data: vault } = await admin
    .from("private_vault")
    .select("recovery_hash")
    .eq("couple_id", caller.coupleId)
    .maybeSingle();
  const expected = vault?.recovery_hash as string | undefined;
  if (!expected) throw new HttpError(412, "O cofre ainda não tem código de configuração.");
  const typed = typeof code === "string" ? normalizeCode(code) : "";
  if (!typed) throw new HttpError(403, "CODE_REQUIRED");
  const ok = safeEqual(await sha256Hex(typed), expected);
  if (!ok) {
    // freio simples contra tentativa e erro
    await new Promise((r) => setTimeout(r, 1200));
    throw new HttpError(403, "Código incorreto");
  }
}

async function openSession(coupleId: string, credentialId: string | null, label: string | null) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = b64url(bytes);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await admin.from("private_sessions").insert({
    couple_id: coupleId,
    token_hash: await sha256Hex(token),
    credential_id: credentialId,
    device_label: label,
    expires_at: expiresAt,
  });
  if (error) throw new Error(error.message);
  return { token, expiresAt };
}

function cleanLabel(label: unknown): string | null {
  if (typeof label !== "string") return null;
  const s = label.trim().slice(0, 60);
  return s || null;
}

// -----------------------------------------------------------------------------
// Handlers
// -----------------------------------------------------------------------------
async function handleStatus(req: Request, caller: Caller) {
  const creds = await listCredentials(caller.coupleId);
  const session = await currentSession(req, caller.coupleId);
  if (session) {
    await admin.from("private_sessions").update({ last_used_at: new Date().toISOString() }).eq("id", session.id);
  }
  return {
    hasPasskeys: creds.length > 0,
    unlocked: !!session,
    expiresAt: session?.expires_at ?? null,
    devices: session
      ? creds.map((c) => ({ label: c.device_label, createdAt: c.created_at, lastUsedAt: c.last_used_at }))
      : [],
  };
}

async function handleRegisterOptions(req: Request, caller: Caller, body: Record<string, unknown>) {
  const { rpID } = originOf(req);
  await assertMayRegister(req, caller, body.code);
  const creds = await listCredentials(caller.coupleId);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID,
    userName: caller.email,
    userDisplayName: "Controle de Gastos",
    userID: new TextEncoder().encode(caller.coupleId),
    attestationType: "none",
    excludeCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports })),
    authenticatorSelection: {
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    },
    timeout: 120_000,
  });
  await storeChallenge(caller.coupleId, "register", options.challenge);
  return options;
}

async function handleRegisterVerify(req: Request, caller: Caller, body: Record<string, unknown>) {
  const { origin, rpID } = originOf(req);
  await assertMayRegister(req, caller, body.code);
  const expectedChallenge = await takeChallenge(caller.coupleId, "register");

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      // deno-lint-ignore no-explicit-any
      response: body.response as any,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    throw new HttpError(400, `Passkey recusada: ${err instanceof Error ? err.message : "erro"}`);
  }
  if (!verification.verified) throw new HttpError(400, "Passkey não confirmada");

  const info = verification.registrationInfo;
  const label = cleanLabel(body.label);
  const { error } = await admin.from("private_credentials").insert({
    couple_id: caller.coupleId,
    credential_id: info.credential.id,
    public_key: b64url(info.credential.publicKey),
    counter: info.credential.counter,
    transports: info.credential.transports ?? [],
    device_label: label,
    backed_up: info.credentialBackedUp,
  });
  if (error) throw new Error(error.message);

  const session = await openSession(caller.coupleId, info.credential.id, label);
  return { ...session, backedUp: info.credentialBackedUp };
}

async function handleAuthOptions(req: Request, caller: Caller) {
  const { rpID } = originOf(req);
  const creds = await listCredentials(caller.coupleId);
  if (creds.length === 0) throw new HttpError(412, "NO_PASSKEY");
  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials: creds.map((c) => ({ id: c.credential_id, transports: c.transports })),
    userVerification: "required",
    timeout: 120_000,
  });
  await storeChallenge(caller.coupleId, "authenticate", options.challenge);
  return options;
}

async function handleAuthVerify(req: Request, caller: Caller, body: Record<string, unknown>) {
  const { origin, rpID } = originOf(req);
  const response = body.response as { id?: string } | undefined;
  if (!response?.id) throw new HttpError(400, "Resposta inválida");
  const expectedChallenge = await takeChallenge(caller.coupleId, "authenticate");

  const { data: cred } = await admin
    .from("private_credentials")
    .select("id, credential_id, public_key, counter, transports")
    .eq("couple_id", caller.coupleId)
    .eq("credential_id", response.id)
    .maybeSingle();
  if (!cred) throw new HttpError(403, "Essa passkey não é do cofre");

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      // deno-lint-ignore no-explicit-any
      response: body.response as any,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credential: {
        id: cred.credential_id,
        publicKey: fromB64url(cred.public_key),
        counter: Number(cred.counter),
        transports: cred.transports,
      },
      requireUserVerification: true,
    });
  } catch (err) {
    throw new HttpError(403, `Não deu pra confirmar: ${err instanceof Error ? err.message : "erro"}`);
  }
  if (!verification.verified) throw new HttpError(403, "Não deu pra confirmar");

  await admin
    .from("private_credentials")
    .update({ counter: verification.authenticationInfo.newCounter, last_used_at: new Date().toISOString() })
    .eq("id", cred.id);
  await admin.rpc("private_vault_cleanup");

  return await openSession(caller.coupleId, cred.credential_id, cleanLabel(body.label));
}

async function handleLock(req: Request, caller: Caller, all: boolean) {
  if (all) {
    // fechar tudo exige estar com o cofre aberto
    if (!(await currentSession(req, caller.coupleId))) throw new HttpError(403, "Cofre fechado");
    await admin.from("private_sessions").delete().eq("couple_id", caller.coupleId);
    return { ok: true };
  }
  const session = await currentSession(req, caller.coupleId);
  if (session) await admin.from("private_sessions").delete().eq("id", session.id);
  return { ok: true };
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
      case "register_options":
        return json(await handleRegisterOptions(req, caller, body));
      case "register_verify":
        return json(await handleRegisterVerify(req, caller, body));
      case "auth_options":
        return json(await handleAuthOptions(req, caller));
      case "auth_verify":
        return json(await handleAuthVerify(req, caller, body));
      case "lock":
        return json(await handleLock(req, caller, false));
      case "lock_all":
        return json(await handleLock(req, caller, true));
      default:
        return json({ error: "Ação desconhecida" }, 400);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : "Erro inesperado";
    console.error("[private-vault]", body.action, status, message);
    return json({ error: message }, status);
  }
});
