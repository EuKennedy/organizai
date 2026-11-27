-- =============================================================================
-- V22: Horário dos lançamentos
--
-- transactions.occurred_at = instante do gasto com horário, quando o banco
-- manda (cartão costuma mandar; alguns extratos só mandam a data). A coluna
-- `date` continua sendo o dia local e é o que o app usa pra agrupar.
--
-- O upsert da sync passa a gravar e atualizar occurred_at.
-- Idempotente.
-- =============================================================================

alter table public.transactions
  add column if not exists occurred_at timestamptz;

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
    date, status, installment, ignored, occurred_at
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
    coalesce((r->>'ignored')::boolean, false),
    nullif(r->>'occurred_at', '')::timestamptz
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
    occurred_at     = coalesce(excluded.occurred_at, t.occurred_at),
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
    or (excluded.occurred_at is not null and t.occurred_at is distinct from excluded.occurred_at)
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
