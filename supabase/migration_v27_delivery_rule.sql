-- =============================================================================
-- V27: Regra do delivery + sincronização mais frequente
--
-- 1. spend_settings.delivery_allowed_weekdays: dias em que delivery está
--    liberado (0=domingo … 6=sábado). Pedido fora deles aparece no painel como
--    "furo" da regra. Padrão: sábado e domingo. null = regra desligada.
-- 2. pg_cron: o painel busca no banco a cada 2 horas (antes era 1x por dia,
--    às 06:30). O Pluggy atualiza cada conta em horários diferentes ao longo
--    do dia; buscar 1x por dia deixava o painel até ~1 dia atrás do banco.
-- Idempotente.
-- =============================================================================

alter table public.spend_settings
  add column if not exists delivery_allowed_weekdays smallint[] default '{0,6}';

do $$
begin
  alter table public.spend_settings
    add constraint spend_settings_delivery_days_check
    check (delivery_allowed_weekdays is null or delivery_allowed_weekdays <@ array[0,1,2,3,4,5,6]::smallint[]);
exception when duplicate_object then null;
end $$;

do $$
begin
  perform cron.unschedule('organizai-open-finance-sync')
    where exists (select 1 from cron.job where jobname = 'organizai-open-finance-sync');
  -- a cada 2 horas, no minuto 30 (horário UTC; 06:30, 08:30… em Brasília)
  perform cron.schedule(
    'organizai-open-finance-sync',
    '30 */2 * * *',
    'select public.open_finance_cron_tick()'
  );
exception when others then
  raise notice 'pg_cron indisponível (%). Sync não reagendada.', sqlerrm;
end $$;
