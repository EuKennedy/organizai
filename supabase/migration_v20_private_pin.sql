-- =============================================================================
-- V20: Cofre privado com PIN (substitui a passkey da v19)
--
-- O dono define um PIN (4 a 8 números). A função `private-vault` confere o
-- PIN e abre a mesma sessão privada da v19 (token em `x-private-token`), então
-- as policies das tabelas financeiras continuam iguais.
--
-- Contra chute: tentativas erradas contam aqui; 5 erros bloqueiam por 15 min,
-- e cada rodada nova dobra o tempo (até 24h).
--
-- O código de recuperação (recovery_hash) continua valendo: serve pra criar
-- o PIN pela primeira vez e pra trocar se esquecer.
--
-- Idempotente.
-- =============================================================================

alter table public.private_vault
  add column if not exists pin_hash text,
  add column if not exists pin_salt text,
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists lock_rounds integer not null default 0,
  add column if not exists locked_until timestamptz;

-- Passkey saiu: tabelas da v19 que não são mais usadas.
drop table if exists public.private_credentials;
drop table if exists public.private_challenges;

create or replace function public.private_vault_cleanup()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.private_sessions where expires_at < now();
$$;

revoke all on function public.private_vault_cleanup() from public, anon, authenticated;
grant execute on function public.private_vault_cleanup() to service_role;
