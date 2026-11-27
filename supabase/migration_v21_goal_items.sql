-- =============================================================================
-- V21: Submetas
--
-- Uma meta (ex.: "Morar juntos") pode ter submetas (sofá, TV, cama,
-- geladeira…), cada uma com valor e progresso próprios.
--
--   financial_goals.target_mode
--     'manual' → o valor da meta é o que o dono digitou
--     'sum'    → o valor da meta é a soma das submetas
--   goal_items        → as submetas
--   goal_deposits.item_id → depósito direcionado a uma submeta (opcional)
--
-- Tudo atrás do cofre privado (mesma policy das finanças, v19/v20).
-- Idempotente.
-- =============================================================================

alter table public.financial_goals
  add column if not exists target_mode text not null default 'manual';

do $$
begin
  alter table public.financial_goals
    add constraint financial_goals_target_mode_check check (target_mode in ('manual', 'sum'));
exception when duplicate_object then null;
end $$;

create table if not exists public.goal_items (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  goal_id uuid not null references public.financial_goals(id) on delete cascade,
  name text not null,
  emoji text,
  target_amount numeric(12,2) not null default 0 check (target_amount >= 0),
  current_amount numeric(12,2) not null default 0,
  -- "já comprei / já resolvi" — fica marcado mesmo que o valor não feche
  done boolean not null default false,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_goal_items_goal on public.goal_items(goal_id, sort_order);
create index if not exists idx_goal_items_couple on public.goal_items(couple_id);

alter table public.goal_deposits
  add column if not exists item_id uuid references public.goal_items(id) on delete set null;

alter table public.goal_items enable row level security;

drop policy if exists "Private all goal_items" on public.goal_items;
create policy "Private all goal_items"
  on public.goal_items for all
  using (couple_id = public.current_couple_id() and (select public.private_unlocked()))
  with check (couple_id = public.current_couple_id() and (select public.private_unlocked()));

drop trigger if exists set_goal_items_updated_at on public.goal_items;
create trigger set_goal_items_updated_at
  before update on public.goal_items
  for each row execute function public.handle_updated_at();
