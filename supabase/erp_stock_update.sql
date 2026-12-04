-- Edição do cadastro de estoque.
-- Rode no SQL Editor depois de supabase/erp_stock.sql.
-- Não aplique este arquivo só porque ele entrou no repositório.
--
-- authenticated continua sem UPDATE em stock_items.
-- O operador grava por stock_update_item, security definer,
-- com a mesma checagem stock_require_operator() do cadastro.
-- A função não insere movimentação. O saldo segue a soma dos movimentos.

create or replace function public.stock_update_item(
  p_id bigint,
  p_name text,
  p_kind text,
  p_price_cents integer,
  p_min_qty integer,
  p_barcode text,
  p_components jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_barcode text;
  v_item public.stock_items%rowtype;
  v_comp record;
  v_component public.stock_items%rowtype;
  v_seq bigint;
  v_last bigint;
  v_called boolean;
  v_next bigint;
begin
  perform public.stock_require_operator();
  v_name := btrim(coalesce(p_name, ''));
  if v_name = '' then
    raise exception 'empty_name';
  end if;
  if p_kind not in ('simples', 'pacote')
    or p_price_cents is null or p_price_cents < 0
    or p_min_qty is null or p_min_qty < 0 then
    raise exception 'invalid_qty';
  end if;
  v_barcode := btrim(coalesce(p_barcode, ''));
  if v_barcode !~ '^[0-9]{13}$'
    or substr(v_barcode, 13, 1) is distinct from public.ean13_check_digit(substr(v_barcode, 1, 12)) then
    raise exception 'invalid_barcode';
  end if;

  select * into v_item from public.stock_items where id = p_id for update;
  if not found then
    raise exception 'invalid_qty';
  end if;

  if exists (
    select 1 from public.stock_items
    where barcode = v_barcode and id <> p_id
  ) then
    raise exception 'duplicate_barcode';
  end if;

  if p_kind = 'pacote' then
    if jsonb_typeof(p_components) is distinct from 'array'
      or jsonb_array_length(p_components) = 0 then
      raise exception 'empty_kit';
    end if;
    if exists (
      select 1 from public.stock_kit_components where component_id = p_id
    ) then
      raise exception 'bad_component';
    end if;
  end if;

  update public.stock_items
  set name = v_name,
      kind = p_kind,
      price_cents = p_price_cents,
      min_qty = p_min_qty,
      barcode = v_barcode
  where id = p_id;

  delete from public.stock_kit_components where kit_id = p_id;

  if p_kind = 'pacote' then
    for v_comp in
      select * from jsonb_to_recordset(p_components) as x(component_id bigint, qty integer)
    loop
      if v_comp.component_id is null or v_comp.qty is null or v_comp.qty <= 0 or v_comp.component_id = p_id then
        raise exception 'bad_component';
      end if;
      select * into v_component from public.stock_items where id = v_comp.component_id for update;
      if not found or v_component.kind <> 'simples' then
        raise exception 'bad_component';
      end if;
      insert into public.stock_kit_components (kit_id, component_id, qty)
      values (p_id, v_comp.component_id, v_comp.qty);
    end loop;
  end if;

  if v_barcode ~ '^2[0-9]{12}$' then
    v_seq := substr(v_barcode, 2, 11)::bigint;
    if v_seq >= 1 then
      select last_value, is_called into v_last, v_called
      from public.stock_barcode_seq;
      v_next := case when v_called then v_last + 1 else v_last end;
      if v_seq >= v_next then
        perform setval('public.stock_barcode_seq', v_seq, true);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'id', p_id,
    'name', v_name,
    'kind', p_kind,
    'price_cents', p_price_cents,
    'min_qty', p_min_qty,
    'barcode', v_barcode,
    'balance', public.stock_balance_of(p_id)
  );
exception
  when unique_violation then
    raise exception 'duplicate_barcode';
end;
$$;

revoke all on function public.stock_update_item(bigint, text, text, integer, integer, text, jsonb) from public, anon;
grant execute on function public.stock_update_item(bigint, text, text, integer, integer, text, jsonb) to authenticated;
