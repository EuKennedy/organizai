-- =============================================================================
-- V18: Controle de Gastos
--
-- Painel de controle financeiro pessoal + do casal em cima das transações
-- (manuais e importadas via Open Finance) e dos dates.
--
--   transactions.relationship / silly / note → marcações por lançamento
--   spend_settings   → limites e orçamentos padrão do casal
--   spend_months     → ajustes por mês (orçamentos, quanto guardou)
--   day_reviews      → justificativa de dia que estourou o limite
--   leisure_plans    → lazer planejado do mês
--   card_bills       → faturas de cartão (preenchido pela Edge Function)
--
-- Idempotente.
-- =============================================================================

-- 1. Marcações por lançamento (a sync do Open Finance nunca toca nessas colunas)
alter table public.transactions
  add column if not exists relationship boolean not null default false,
  -- null = automático (heurística no app) · true/false = decisão manual
  add column if not exists silly boolean,
  add column if not exists note text;

create index if not exists idx_transactions_relationship
  on public.transactions(couple_id, date) where relationship;

-- 2. Configuração do casal
create table if not exists public.spend_settings (
  couple_id uuid primary key references public.couples(id) on delete cascade,
  -- teto de gasto pessoal por dia nos dias de limite
  weekday_daily_limit numeric(10,2) not null default 10,
  -- 0=domingo … 6=sábado. Default: segunda a sexta
  limit_weekdays smallint[] not null default '{1,2,3,4,5}',
  relationship_monthly_budget numeric(10,2) not null default 1500,
  leisure_monthly_budget numeric(10,2) not null default 0,
  -- categorias que NÃO contam no limite diário (contas fixas etc.)
  daily_limit_excluded_categories text[] not null
    default '{Moradia,Taxas,Investimentos,Transferencias,Educacao,Saude,Assinaturas,Servicos}',
  updated_at timestamptz not null default now()
);

-- 3. Ajustes por mês
create table if not exists public.spend_months (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  leisure_budget numeric(10,2),
  relationship_budget numeric(10,2),
  -- "guardei X esse mês" informado na mão (null = calcula receitas - despesas)
  saved_override numeric(12,2),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (couple_id, month)
);

-- 4. Revisão do dia (justificativa do estouro do limite)
create table if not exists public.day_reviews (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  date date not null,
  justification text,
  -- dia marcado como "dia de relacionamento"
  relationship boolean not null default false,
  relationship_note text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (couple_id, date)
);

-- 5. Lazer planejado do mês
create table if not exists public.leisure_plans (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  name text not null,
  emoji text,
  amount numeric(10,2) not null check (amount >= 0),
  planned_date date,
  done boolean not null default false,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_leisure_plans_couple_month on public.leisure_plans(couple_id, month);

-- 6. Faturas de cartão (só a Edge Function escreve)
create table if not exists public.card_bills (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  bank_account_id uuid not null references public.bank_accounts(id) on delete cascade,
  external_id text not null unique,
  due_date date not null,
  total_amount numeric(14,2) not null,
  minimum_payment numeric(14,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_card_bills_couple on public.card_bills(couple_id, due_date desc);

-- 7. RLS
alter table public.spend_settings enable row level security;
alter table public.spend_months   enable row level security;
alter table public.day_reviews    enable row level security;
alter table public.leisure_plans  enable row level security;
alter table public.card_bills     enable row level security;

do $$
declare t text;
begin
  for t in select unnest(array['spend_settings', 'spend_months', 'day_reviews', 'leisure_plans'])
  loop
    execute format('drop policy if exists "Couple all %1$s" on public.%1$I', t);
    execute format(
      'create policy "Couple all %1$s" on public.%1$I for all
         using (couple_id = public.current_couple_id())
         with check (couple_id = public.current_couple_id())', t);
  end loop;
end $$;

drop policy if exists "Couple view card bills" on public.card_bills;
create policy "Couple view card bills"
  on public.card_bills for select
  using (couple_id = public.current_couple_id());

-- 8. updated_at
do $$
declare t text;
begin
  for t in select unnest(array['spend_settings', 'spend_months', 'day_reviews', 'leisure_plans', 'card_bills'])
  loop
    execute format('drop trigger if exists set_%1$s_updated_at on public.%1$I', t);
    execute format(
      'create trigger set_%1$s_updated_at before update on public.%1$I
         for each row execute function public.handle_updated_at()', t);
  end loop;
end $$;

-- 9. Cada casal existente nasce com a config padrão
--    (R$10/dia de seg a sex · R$1500/mês de relacionamento)
insert into public.spend_settings (couple_id)
select id from public.couples
on conflict (couple_id) do nothing;

-- 10. Realtime
do $$
declare t text;
begin
  for t in select unnest(array['spend_settings', 'spend_months', 'day_reviews', 'leisure_plans', 'card_bills'])
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    when others then null;
    end;
  end loop;
end $$;
