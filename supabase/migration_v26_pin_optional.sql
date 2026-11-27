-- =============================================================================
-- V26: PIN opcional no cofre das finanças
--
-- O dono pode desligar o PIN do Controle de Gastos: com pin_enabled = false,
-- a função private-vault abre a sessão privada sem PIN pra quem estiver logado
-- na conta do casal. As policies (v19) continuam iguais: sem sessão aberta,
-- nada de finanças sai do banco. Religar o PIN derruba as sessões dos outros
-- aparelhos (eles voltam a pedir o PIN).
-- Idempotente.
-- =============================================================================

alter table public.private_vault
  add column if not exists pin_enabled boolean not null default true;
