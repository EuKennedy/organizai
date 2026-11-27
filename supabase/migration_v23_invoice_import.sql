-- =============================================================================
-- V23: Importar fatura de cartão (cartões fora do Open Finance, ex. Brasilcard)
--
--   bank_accounts.manual → cartão criado pelo dono (sem conexão Pluggy)
--   transactions.source  → ganha 'import' (veio de arquivo de fatura)
--   transactions.import_batch → agrupa uma importação (pra desfazer inteira)
--
-- Cartão manual: o dono cria, edita e apaga (sempre atrás do cofre/PIN).
-- Contas da Pluggy continuam só leitura (a Edge Function escreve).
-- Idempotente.
-- =============================================================================

-- 1. Cartão manual
alter table public.bank_accounts
  alter column connection_id drop not null,
  add column if not exists manual boolean not null default false;

do $$
begin
  alter table public.bank_accounts
    add constraint bank_accounts_manual_check
    check ((manual and connection_id is null) or (not manual and connection_id is not null));
exception when duplicate_object then null;
end $$;

drop policy if exists "Private insert manual bank_accounts" on public.bank_accounts;
create policy "Private insert manual bank_accounts"
  on public.bank_accounts for insert
  with check (
    couple_id = public.current_couple_id() and (select public.private_unlocked())
    and manual and connection_id is null
  );

drop policy if exists "Private delete manual bank_accounts" on public.bank_accounts;
create policy "Private delete manual bank_accounts"
  on public.bank_accounts for delete
  using (couple_id = public.current_couple_id() and (select public.private_unlocked()) and manual);

grant insert, delete on public.bank_accounts to authenticated;
grant update (hidden, name, number_last4, bill_due_date, balance, credit_limit) on public.bank_accounts to authenticated;

-- 2. Lançamento importado de arquivo
do $$
begin
  alter table public.transactions drop constraint if exists transactions_source_check;
  alter table public.transactions
    add constraint transactions_source_check check (source in ('manual', 'open_finance', 'import'));
end $$;

alter table public.transactions
  add column if not exists import_batch uuid;

create index if not exists idx_transactions_import_batch
  on public.transactions(import_batch) where import_batch is not null;

-- Importado não manda push (só lançamento digitado manda, e finanças nem isso — v19).
