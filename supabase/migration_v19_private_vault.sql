-- =============================================================================
-- V19: Cofre privado das finanças
--
-- ATUALIZAÇÃO: a passkey foi trocada por PIN na migration v20. As policies e
-- as sessões privadas daqui continuam valendo.
--
-- O casal usa UMA conta compartilhada, então RLS por usuário não separa
-- ninguém. A separação passa a ser por "sessão privada":
--
--   1. O dono registra uma passkey (WebAuthn) no iPhone. Ela fica no
--      iCloud Keychain e aparece sozinha no Mac dele (mesmo Apple ID).
--   2. A Edge Function `private-vault` confere a passkey (Face ID) e
--      devolve um token aleatório. Guardamos só o hash dele aqui.
--   3. O app manda o token no header `x-private-token` em toda request.
--   4. As policies das tabelas financeiras exigem esse token válido.
--
-- Sem o token, as tabelas financeiras somem: SELECT volta vazio e
-- INSERT/UPDATE/DELETE são negados. Isso vale para o app, para a API
-- direta e para o realtime (que não carrega o header).
--
-- O primeiro registro exige um código de configuração (só o hash fica no
-- banco, gravado fora deste arquivo). O mesmo código serve de recuperação
-- se as passkeys forem perdidas.
--
-- Idempotente.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- 1. Tabelas do cofre (só a service role acessa — RLS sem policies)
-- -----------------------------------------------------------------------------
create table if not exists public.private_vault (
  couple_id uuid primary key references public.couples(id) on delete cascade,
  -- sha256 hex do código de configuração/recuperação
  recovery_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.private_credentials (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  device_label text,
  backed_up boolean not null default false,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.private_challenges (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  kind text not null check (kind in ('register', 'authenticate')),
  challenge text not null,
  expires_at timestamptz not null default (now() + interval '5 minutes'),
  created_at timestamptz not null default now()
);

create table if not exists public.private_sessions (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  token_hash text not null unique,
  device_label text,
  credential_id text,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_private_credentials_couple on public.private_credentials(couple_id);
create index if not exists idx_private_challenges_couple on public.private_challenges(couple_id, kind);
create index if not exists idx_private_sessions_couple on public.private_sessions(couple_id);

alter table public.private_vault       enable row level security;
alter table public.private_credentials enable row level security;
alter table public.private_challenges  enable row level security;
alter table public.private_sessions    enable row level security;

revoke all on public.private_vault, public.private_credentials,
  public.private_challenges, public.private_sessions from anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. A request atual tem uma sessão privada válida?
-- -----------------------------------------------------------------------------
create or replace function public.private_unlocked()
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  tok text;
begin
  begin
    tok := nullif(current_setting('request.headers', true), '')::json->>'x-private-token';
  exception when others then
    return false;
  end;
  if tok is null or length(tok) < 32 or length(tok) > 200 then
    return false;
  end if;
  return exists (
    select 1
    from public.private_sessions s
    where s.token_hash = encode(extensions.digest(tok, 'sha256'), 'hex')
      and s.expires_at > now()
      and s.couple_id = public.current_couple_id()
  );
end;
$$;

grant execute on function public.private_unlocked() to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Policies das tabelas financeiras: casal + sessão privada
-- -----------------------------------------------------------------------------
do $$
declare
  t text;
  p record;
  gate text := 'couple_id = public.current_couple_id() and (select public.private_unlocked())';
begin
  foreach t in array array[
    'transactions', 'financial_goals', 'goal_deposits',
    'bank_connections', 'bank_accounts', 'card_bills',
    'spend_settings', 'spend_months', 'day_reviews', 'leisure_plans'
  ]
  loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', p.policyname, t);
    end loop;

    if t in ('bank_connections', 'card_bills') then
      -- só leitura pro app; quem escreve é a Edge Function (service role)
      execute format('create policy "Private select %1$s" on public.%1$I for select using (%2$s)', t, gate);
    elsif t = 'bank_accounts' then
      execute format('create policy "Private select %1$s" on public.%1$I for select using (%2$s)', t, gate);
      execute format('create policy "Private update %1$s" on public.%1$I for update using (%2$s) with check (%2$s)', t, gate);
    else
      execute format('create policy "Private all %1$s" on public.%1$I for all using (%2$s) with check (%2$s)', t, gate);
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 4. Push: finanças não geram notificação pros outros aparelhos
-- -----------------------------------------------------------------------------
drop trigger if exists notify_push_transactions on public.transactions;
drop trigger if exists notify_push_financial_goals on public.financial_goals;
drop trigger if exists notify_push_goal_deposits on public.goal_deposits;

-- -----------------------------------------------------------------------------
-- 5. Faxina: desafios e sessões vencidas (chamado pela Edge Function)
-- -----------------------------------------------------------------------------
create or replace function public.private_vault_cleanup()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.private_challenges where expires_at < now();
  delete from public.private_sessions where expires_at < now();
$$;

revoke all on function public.private_vault_cleanup() from public, anon, authenticated;
grant execute on function public.private_vault_cleanup() to service_role;

-- -----------------------------------------------------------------------------
-- 6. Pix conta no limite diário: muito gasto pequeno do dia a dia sai como Pix
--    (categoria Transferencias). Transferência entre contas próprias já fica
--    fora pelos totais (ignored).
-- -----------------------------------------------------------------------------
update public.spend_settings
   set daily_limit_excluded_categories = array_remove(daily_limit_excluded_categories, 'Transferencias')
 where 'Transferencias' = any(daily_limit_excluded_categories);
alter table public.spend_settings
  alter column daily_limit_excluded_categories
  set default '{Moradia,Taxas,Investimentos,Educacao,Saude,Assinaturas,Servicos}';
