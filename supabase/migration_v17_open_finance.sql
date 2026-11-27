-- =============================================================================
-- V17: Open Finance (Pluggy / MeuPluggy)
--
-- Conecta contas bancárias e cartões via Open Finance e importa as
-- transações automaticamente pra tabela `transactions`.
--
--   bank_connections  → um "item" da Pluggy (uma instituição conectada)
--   bank_accounts     → contas correntes / poupança / cartões de cada item
--   transactions      → ganha colunas pra distinguir lançamento manual de
--                       importado, dedup por external_id e flags de UX
--
-- Segurança:
--   - Tudo com RLS por couple_id. O frontend só LÊ bank_connections e
--     bank_accounts; quem escreve é a Edge Function `open-finance` com a
--     service role (o client_secret da Pluggy nunca chega no browser).
--   - Não guardamos número completo de conta/cartão, só os 4 últimos dígitos.
--   - Transações importadas NÃO disparam push nem entram no activity feed
--     (senão a primeira sync mandaria centenas de notificações).
--
-- Idempotente.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. BANK CONNECTIONS
-- -----------------------------------------------------------------------------
create table if not exists public.bank_connections (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null unique,
  connector_id integer,
  connector_name text not null default 'Banco',
  connector_image_url text,
  connector_color text,
  status text,
  execution_status text,
  last_error text,
  consent_expires_at timestamptz,
  last_synced_at timestamptz,
  sync_status text not null default 'idle' check (sync_status in ('idle', 'syncing', 'error')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_bank_connections_couple on public.bank_connections(couple_id);
alter table public.bank_connections enable row level security;

drop policy if exists "Couple view bank connections" on public.bank_connections;
create policy "Couple view bank connections"
  on public.bank_connections for select
  using (couple_id = public.current_couple_id());
-- Sem policy de insert/update/delete: só a service role (Edge Function) escreve.

-- -----------------------------------------------------------------------------
-- 2. BANK ACCOUNTS
-- -----------------------------------------------------------------------------
create table if not exists public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  connection_id uuid not null references public.bank_connections(id) on delete cascade,
  external_id text not null unique,
  type text not null check (type in ('BANK', 'CREDIT')),
  subtype text,
  name text not null,
  number_last4 text,
  balance numeric(14,2),
  currency_code text not null default 'BRL',
  credit_limit numeric(14,2),
  available_credit_limit numeric(14,2),
  bill_due_date date,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_bank_accounts_couple on public.bank_accounts(couple_id);
create index if not exists idx_bank_accounts_connection on public.bank_accounts(connection_id);
alter table public.bank_accounts enable row level security;

drop policy if exists "Couple view bank accounts" on public.bank_accounts;
create policy "Couple view bank accounts"
  on public.bank_accounts for select
  using (couple_id = public.current_couple_id());

-- O casal pode esconder uma conta do painel (ex: poupança que não importa).
drop policy if exists "Couple update bank accounts" on public.bank_accounts;
create policy "Couple update bank accounts"
  on public.bank_accounts for update
  using (couple_id = public.current_couple_id())
  with check (couple_id = public.current_couple_id());

revoke update on public.bank_accounts from authenticated;
grant update (hidden) on public.bank_accounts to authenticated;

-- updated_at triggers
drop trigger if exists set_bank_connections_updated_at on public.bank_connections;
create trigger set_bank_connections_updated_at
  before update on public.bank_connections
  for each row execute function public.handle_updated_at();

drop trigger if exists set_bank_accounts_updated_at on public.bank_accounts;
create trigger set_bank_accounts_updated_at
  before update on public.bank_accounts
  for each row execute function public.handle_updated_at();

-- -----------------------------------------------------------------------------
-- 3. TRANSACTIONS: colunas novas
-- -----------------------------------------------------------------------------
alter table public.transactions
  add column if not exists source text not null default 'manual',
  add column if not exists external_id text,
  add column if not exists bank_account_id uuid references public.bank_accounts(id) on delete set null,
  add column if not exists status text not null default 'posted',
  add column if not exists merchant text,
  add column if not exists installment text,
  add column if not exists raw_category text,
  -- ignored = não entra nos totais (pagamento de fatura, transferência
  -- entre contas próprias, aplicação/resgate). Evita contar gasto 2x.
  add column if not exists ignored boolean not null default false,
  -- user_edited = o casal mexeu na categoria/excluded na mão; a sync
  -- não sobrescreve mais esses campos.
  add column if not exists user_edited boolean not null default false;

do $$
begin
  alter table public.transactions
    add constraint transactions_source_check check (source in ('manual', 'open_finance'));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.transactions
    add constraint transactions_status_check check (status in ('posted', 'pending'));
exception when duplicate_object then null;
end $$;

create unique index if not exists uq_transactions_couple_external
  on public.transactions(couple_id, external_id)
  where external_id is not null;

create index if not exists idx_transactions_bank_account
  on public.transactions(bank_account_id);

create index if not exists idx_transactions_couple_date
  on public.transactions(couple_id, date desc);

-- -----------------------------------------------------------------------------
-- 4. Push: não notificar transações importadas
-- -----------------------------------------------------------------------------
drop trigger if exists notify_push_transactions on public.transactions;
create trigger notify_push_transactions
  after insert on public.transactions
  for each row
  when (NEW.source = 'manual')
  execute function public.notify_couple_push();

-- -----------------------------------------------------------------------------
-- 5. Upsert em lote (chamado SÓ pela Edge Function com service role)
--
-- Respeita edições manuais: se user_edited = true, mantém category/ignored.
-- -----------------------------------------------------------------------------
create or replace function public.of_upsert_transactions(p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  affected integer;
begin
  insert into public.transactions as t (
    user_id, couple_id, created_by, created_device,
    source, external_id, bank_account_id,
    amount, type, category, raw_category, description, merchant,
    date, status, installment, ignored
  )
  select
    (r->>'user_id')::uuid,
    (r->>'couple_id')::uuid,
    (r->>'user_id')::uuid,
    'open_finance',
    'open_finance',
    r->>'external_id',
    (r->>'bank_account_id')::uuid,
    (r->>'amount')::numeric,
    r->>'type',
    r->>'category',
    r->>'raw_category',
    coalesce(r->>'description', ''),
    r->>'merchant',
    (r->>'date')::date,
    r->>'status',
    r->>'installment',
    coalesce((r->>'ignored')::boolean, false)
  from jsonb_array_elements(p_rows) as r
  on conflict (couple_id, external_id) where external_id is not null
  do update set
    amount          = excluded.amount,
    type            = excluded.type,
    description     = excluded.description,
    merchant        = excluded.merchant,
    date            = excluded.date,
    status          = excluded.status,
    installment     = excluded.installment,
    raw_category    = excluded.raw_category,
    bank_account_id = excluded.bank_account_id,
    category        = case when t.user_edited then t.category else excluded.category end,
    ignored         = case when t.user_edited then t.ignored else excluded.ignored end
  where
    t.amount is distinct from excluded.amount
    or t.type is distinct from excluded.type
    or t.description is distinct from excluded.description
    or t.date is distinct from excluded.date
    or t.status is distinct from excluded.status
    or t.installment is distinct from excluded.installment
    or t.bank_account_id is distinct from excluded.bank_account_id
    or (not t.user_edited and (
      t.category is distinct from excluded.category
      or t.ignored is distinct from excluded.ignored
    ));

  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.of_upsert_transactions(jsonb) from public, anon, authenticated;
grant execute on function public.of_upsert_transactions(jsonb) to service_role;

-- -----------------------------------------------------------------------------
-- 6. Realtime
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  for t in select unnest(array['bank_connections', 'bank_accounts'])
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    when others then null;
    end;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 7. Config de runtime no Vault
--
-- Todos os segredos da integração vivem no Supabase Vault (criptografado),
-- com nome `organizai_of_*`:
--   organizai_of_webhook_token        gerado aqui, vai na URL do webhook
--   organizai_of_cron_secret          gerado aqui, usado pelo pg_cron
--   organizai_of_function_url         ) a Edge Function registra sozinha
--   organizai_of_anon_key             ) (chave pública, pro cron passar no gateway)
--   organizai_of_pluggy_client_id     ) gravados pelo app (tela "Conectar
--   organizai_of_pluggy_client_secret ) banco") via Edge Function
--
-- Só a service role (Edge Function) lê ou grava. O browser nunca vê.
-- -----------------------------------------------------------------------------
create extension if not exists "supabase_vault" with schema vault;

create or replace function public.of_runtime_config()
returns jsonb
language sql
stable
security definer
set search_path = public, vault
as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb)
  from vault.decrypted_secrets
  where name like 'organizai\_of\_%'
$$;

create or replace function public.of_set_secret(p_name text, p_value text)
returns void
language plpgsql
security definer
set search_path = public, vault
as $$
declare
  existing uuid;
begin
  if p_name not like 'organizai\_of\_%' then
    raise exception 'nome de secret inválido';
  end if;
  if p_value is null or length(p_value) = 0 then
    raise exception 'valor vazio';
  end if;
  select id into existing from vault.secrets where name = p_name limit 1;
  if existing is null then
    perform vault.create_secret(p_value, p_name);
  else
    perform vault.update_secret(existing, p_value);
  end if;
end;
$$;

revoke all on function public.of_runtime_config() from public, anon, authenticated;
revoke all on function public.of_set_secret(text, text) from public, anon, authenticated;
grant execute on function public.of_runtime_config() to service_role;
grant execute on function public.of_set_secret(text, text) to service_role;

-- Gera os segredos internos uma única vez (ninguém precisa digitar nada).
do $$
declare n text;
begin
  foreach n in array array['organizai_of_webhook_token', 'organizai_of_cron_secret']
  loop
    if not exists (select 1 from vault.secrets where name = n) then
      perform vault.create_secret(
        replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
        n
      );
    end if;
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- 8. Sync diária via pg_cron (rede de segurança; o webhook é o caminho normal)
-- Sem URL registrada ainda, o tick vira no-op.
-- -----------------------------------------------------------------------------
create or replace function public.open_finance_cron_tick()
returns void
language plpgsql
security definer
set search_path = public, extensions, vault
as $$
declare
  cfg jsonb := public.of_runtime_config();
  fn_url text := cfg->>'organizai_of_function_url';
  fn_secret text := cfg->>'organizai_of_cron_secret';
  anon_key text := cfg->>'organizai_of_anon_key';
  hdrs jsonb;
begin
  if fn_url is null or fn_secret is null then
    return;
  end if;

  hdrs := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Secret', fn_secret);
  -- Chave pública (anon): passa pelo "Verify JWT" do gateway se estiver ligado.
  if anon_key is not null then
    hdrs := hdrs || jsonb_build_object('Authorization', 'Bearer ' || anon_key, 'apikey', anon_key);
  end if;

  perform net.http_post(
    url := fn_url,
    headers := hdrs,
    body := jsonb_build_object('action', 'cron'),
    timeout_milliseconds := 5000
  );
end;
$$;

revoke all on function public.open_finance_cron_tick() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule('organizai-open-finance-sync')
    where exists (select 1 from cron.job where jobname = 'organizai-open-finance-sync');
  -- 09:30 UTC = 06:30 BRT, depois da atualização diária do MeuPluggy
  perform cron.schedule(
    'organizai-open-finance-sync',
    '30 9 * * *',
    'select public.open_finance_cron_tick()'
  );
exception when others then
  raise notice 'pg_cron indisponível (%). Sync diária não agendada — webhook continua funcionando.', sqlerrm;
end $$;
