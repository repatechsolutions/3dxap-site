-- Orçamentos do ERP.
-- Rode no SQL Editor do Supabase (projeto jppirtqoqcizvwigufwd),
-- depois de supabase/erp_stock.sql. A policy chama public.erp_is_operator().
-- Não altera quote_library, label_archive, products, testimonials
-- nem as policies do estoque.
--
-- created_at fica null quando o orçamento não tem data (origem desconhecida).
-- O trigger impede mudar id, created_at e created_by.
-- updated_at só muda quando número, cliente, payload ou total mudam.
-- O deploy não roda este arquivo. Cole no SQL Editor e confira a tabela.

create table if not exists public.erp_quotes (
  id uuid primary key,
  numero text not null default '',
  cliente text not null default '',
  payload jsonb not null,
  total numeric(12, 2) not null default 0,
  created_at timestamptz,
  updated_at timestamptz,
  created_by uuid not null default auth.uid()
);

create index if not exists erp_quotes_created_at_idx
  on public.erp_quotes (created_at desc);

create or replace function public.erp_quotes_keep_history()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.id := old.id;
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  if new.numero is not distinct from old.numero
     and new.cliente is not distinct from old.cliente
     and new.payload is not distinct from old.payload
     and new.total is not distinct from old.total
  then
    new.updated_at := old.updated_at;
  else
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists erp_quotes_before_update on public.erp_quotes;
create trigger erp_quotes_before_update
  before update on public.erp_quotes
  for each row
  execute function public.erp_quotes_keep_history();

alter table public.erp_quotes enable row level security;

drop policy if exists erp_quotes_operator on public.erp_quotes;
create policy erp_quotes_operator
  on public.erp_quotes
  for all
  to authenticated
  using ((select public.erp_is_operator()))
  with check ((select public.erp_is_operator()));

revoke all on table public.erp_quotes from public, anon, authenticated;
grant select, insert, update, delete on table public.erp_quotes to authenticated;

revoke all on function public.erp_quotes_keep_history() from public, anon;
grant execute on function public.erp_quotes_keep_history() to authenticated;
