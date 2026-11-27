-- =============================================================================
-- V25: Metas ligadas à Lista (wishlist)
--
-- Uma meta pode "seguir" categorias da Lista (ex.: "Morar juntos" segue os
-- cômodos: cozinha, quarto, banheiro…). Cada item da Lista nessas categorias
-- vira uma submeta com nome, preço, link, foto e cômodo — e fica sincronizado
-- nos dois sentidos:
--
--   Lista → Meta
--     item novo                → nova submeta
--     marcado "comprado"       → submeta riscada
--     preço/nome/link/foto     → submeta atualizada
--     "desistido" ou apagado   → submeta sai (se não tiver dinheiro guardado)
--   Meta → Lista
--     riscou/desmarcou         → item vira "comprado"/"querendo"
--     mudou nome/valor         → item da Lista acompanha
--
-- Meta em modo "soma" recalcula o valor total sozinha.
-- Idempotente.
-- =============================================================================

alter table public.goal_items
  add column if not exists link text,
  add column if not exists image_url text,
  add column if not exists section text,
  add column if not exists wishlist_item_id uuid references public.wishlist_items(id) on delete set null;

create unique index if not exists uq_goal_items_wishlist
  on public.goal_items(goal_id, wishlist_item_id)
  where wishlist_item_id is not null;

alter table public.financial_goals
  add column if not exists wishlist_categories text[];

-- Recalcula o total das metas em modo "soma".
create or replace function public.goal_recompute_sum(p_goal uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.financial_goals g
     set target_amount = coalesce((select sum(i.target_amount) from public.goal_items i where i.goal_id = g.id), 0)
   where g.id = p_goal and g.target_mode = 'sum'
     and g.target_amount is distinct from coalesce((select sum(i.target_amount) from public.goal_items i where i.goal_id = g.id), 0);
$$;

-- Emoji pelo nome do item (cai no emoji do cômodo quando não reconhece).
create or replace function public.goal_item_emoji(p_name text, p_fallback text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when n ~ 'sof[aá]'                                  then '🛋️'
    when n ~ '(^|\s)tv|televis|rack'                    then '📺'
    when n ~ 'colch|cama|travesseir|edredom|len[cç]ol'  then '🛏️'
    when n ~ 'geladeira|refrigerador|freezer'           then '🧊'
    when n ~ 'cooktop|fog[aã]o|panela'                  then '🍳'
    when n ~ 'air ?fryer|fritadeira'                    then '🍟'
    when n ~ 'micro-?ondas'                             then '♨️'
    when n ~ 'faca|t[aá]bua'                            then '🔪'
    when n ~ 'talher|garfo|colher|esp[aá]tula'          then '🍴'
    when n ~ 'copo|ta[cç]a|caneca'                      then '🥤'
    when n ~ 'prato|escorredor|lou[cç]a'                then '🍽️'
    when n ~ 'pote'                                     then '🫙'
    when n ~ 'chuveiro|ducha'                           then '🚿'
    when n ~ 'sanit[aá]rio|vaso'                        then '🚽'
    when n ~ 'papel'                                    then '🧻'
    when n ~ 'toalha|varal|cesto'                       then '🧺'
    when n ~ 'kit banheiro|sabonete'                    then '🧼'
    when n ~ 'm[aá]quina de lavar|lavadora|secadora'    then '🫧'
    when n ~ 'balde'                                    then '🪣'
    when n ~ 'mesa|cadeira|banco'                       then '🪑'
    when n ~ 'lumin|l[aâ]mpada|abajur'                  then '💡'
    when n ~ 'quadro|espelho'                           then '🖼️'
    else coalesce(p_fallback, '📦')
  end
  from (select lower(coalesce(p_name, '')) as n) s;
$$;

-- Lista → Meta: insere/atualiza a submeta em toda meta que segue a categoria.
create or replace function public.goal_items_from_wishlist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  cat record;
begin
  select label, emoji into cat
    from public.wishlist_categories
   where value = new.category and couple_id = new.couple_id
   limit 1;

  -- mudou de categoria pra uma que a meta não segue: sai de lá (se estiver zerada)
  if tg_op = 'UPDATE' and old.category is distinct from new.category then
    for g in
      delete from public.goal_items i
       using public.financial_goals f
       where i.wishlist_item_id = new.id and f.id = i.goal_id
         and not (new.category = any(coalesce(f.wishlist_categories, '{}')))
         and coalesce(i.current_amount, 0) = 0
      returning i.goal_id as id
    loop
      perform public.goal_recompute_sum(g.id);
    end loop;
  end if;

  for g in
    select id from public.financial_goals
     where couple_id = new.couple_id
       and new.category = any(coalesce(wishlist_categories, '{}'))
  loop
    if new.status = 'desistido' then
      delete from public.goal_items
       where goal_id = g.id and wishlist_item_id = new.id and coalesce(current_amount, 0) = 0;
    else
      insert into public.goal_items as gi
        (couple_id, goal_id, name, emoji, target_amount, done, link, image_url, section, wishlist_item_id, sort_order)
      values (
        new.couple_id, g.id, new.name, public.goal_item_emoji(new.name, cat.emoji),
        coalesce(new.price, 0), new.status = 'comprado',
        new.link, new.image_url, cat.label, new.id,
        coalesce((select max(sort_order) + 1 from public.goal_items where goal_id = g.id), 0)
      )
      on conflict (goal_id, wishlist_item_id) where wishlist_item_id is not null
      do update set
        name          = excluded.name,
        target_amount = case when new.price is null then gi.target_amount else excluded.target_amount end,
        done          = excluded.done,
        link          = excluded.link,
        image_url     = excluded.image_url,
        section       = excluded.section
      where (gi.name, gi.target_amount, gi.done, gi.link, gi.image_url, gi.section)
            is distinct from
            (excluded.name, case when new.price is null then gi.target_amount else excluded.target_amount end,
             excluded.done, excluded.link, excluded.image_url, excluded.section);
    end if;
    perform public.goal_recompute_sum(g.id);
  end loop;
  return new;
end;
$$;

drop trigger if exists wishlist_to_goal_items on public.wishlist_items;
create trigger wishlist_to_goal_items
  after insert or update of name, price, link, image_url, status, category on public.wishlist_items
  for each row execute function public.goal_items_from_wishlist();

-- Lista → Meta: item apagado da Lista sai da meta (se não tiver dinheiro guardado).
create or replace function public.goal_items_wishlist_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
begin
  for g in
    delete from public.goal_items
     where wishlist_item_id = old.id and coalesce(current_amount, 0) = 0
    returning goal_id as id
  loop
    perform public.goal_recompute_sum(g.id);
  end loop;
  return old;
end;
$$;

drop trigger if exists wishlist_deleted_goal_items on public.wishlist_items;
create trigger wishlist_deleted_goal_items
  before delete on public.wishlist_items
  for each row execute function public.goal_items_wishlist_deleted();

-- Meta → Lista: riscar/desmarcar e editar nome/valor refletem na Lista.
create or replace function public.goal_items_to_wishlist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.wishlist_item_id is null then
    return new;
  end if;
  update public.wishlist_items w
     set status = case
                    when old.done is distinct from new.done
                      then case when new.done then 'comprado' else 'querendo' end
                    else w.status
                  end,
         name   = case when old.name is distinct from new.name then new.name else w.name end,
         price  = case
                    when old.target_amount is distinct from new.target_amount
                     and (new.target_amount > 0 or w.price is not null)
                      then new.target_amount
                    else w.price
                  end
   where w.id = new.wishlist_item_id
     and (
       (old.done is distinct from new.done
          and w.status is distinct from case when new.done then 'comprado' else 'querendo' end)
       or (old.name is distinct from new.name and w.name is distinct from new.name)
       or (old.target_amount is distinct from new.target_amount
           and w.price is distinct from new.target_amount
           and (new.target_amount > 0 or w.price is not null))
     );
  return new;
end;
$$;

drop trigger if exists goal_items_sync_wishlist on public.goal_items;
create trigger goal_items_sync_wishlist
  after update of done, name, target_amount on public.goal_items
  for each row
  when (old.done is distinct from new.done
        or old.name is distinct from new.name
        or old.target_amount is distinct from new.target_amount)
  execute function public.goal_items_to_wishlist();

-- Liga uma meta a categorias da Lista e puxa os itens que já existem.
create or replace function public.link_goal_to_wishlist(p_goal uuid, p_categories text[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  n integer := 0;
begin
  select * into g from public.financial_goals where id = p_goal;
  if g is null then raise exception 'meta não encontrada'; end if;
  -- chamada pelo app: precisa ser do casal e com o cofre aberto
  if auth.uid() is not null
     and (g.couple_id is distinct from public.current_couple_id() or not public.private_unlocked()) then
    raise exception 'sem permissão';
  end if;

  p_categories := coalesce(p_categories, '{}');
  update public.financial_goals set wishlist_categories = nullif(p_categories, '{}') where id = p_goal;

  -- cômodos que deixaram de ser seguidos: as submetas zeradas deles saem
  delete from public.goal_items i
   using public.wishlist_items w
   where i.goal_id = p_goal and w.id = i.wishlist_item_id
     and not (w.category = any(p_categories))
     and coalesce(i.current_amount, 0) = 0;

  insert into public.goal_items as gi
    (couple_id, goal_id, name, emoji, target_amount, done, link, image_url, section, wishlist_item_id, sort_order)
  select w.couple_id, p_goal, w.name, public.goal_item_emoji(w.name, c.emoji), coalesce(w.price, 0),
         w.status = 'comprado', w.link, w.image_url, c.label, w.id,
         row_number() over (order by array_position(p_categories, w.category), w.created_at)
           + coalesce((select max(sort_order) from public.goal_items where goal_id = p_goal), 0)
    from public.wishlist_items w
    left join lateral (
      select label, emoji from public.wishlist_categories wc
       where wc.value = w.category and wc.couple_id = w.couple_id limit 1
    ) c on true
   where w.couple_id = g.couple_id
     and w.category = any(p_categories)
     and w.status <> 'desistido'
  on conflict (goal_id, wishlist_item_id) where wishlist_item_id is not null do nothing;
  get diagnostics n = row_count;

  perform public.goal_recompute_sum(p_goal);
  return n;
end;
$$;

revoke all on function public.goal_recompute_sum(uuid) from public, anon, authenticated;
revoke all on function public.goal_items_from_wishlist() from public, anon, authenticated;
revoke all on function public.goal_items_wishlist_deleted() from public, anon, authenticated;
revoke all on function public.goal_items_to_wishlist() from public, anon, authenticated;
revoke all on function public.link_goal_to_wishlist(uuid, text[]) from public, anon;
grant execute on function public.link_goal_to_wishlist(uuid, text[]) to authenticated;
