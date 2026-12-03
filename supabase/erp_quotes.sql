-- ERP 3DXAP: orçamentos na conta.
-- Rode no SQL Editor do Supabase do projeto jppirtqoqcizvwigufwd DEPOIS de
-- supabase/erp_stock.sql, porque a policy chama public.erp_is_operator().
-- Não altera quote_library, products, testimonials, label_archive, o estoque
-- nem as policies antigas.
--
-- Cada linha é um orçamento do painel. payload guarda o orçamento inteiro.
-- numero, cliente e total são cópias para consultar aqui no SQL Editor.
-- O navegador continua com a cópia local e sobe o que ainda não está aqui.

create table if not exists public.erp_quotes (
  id uuid primary key,
  numero text not null default '',
  cliente text not null default '',
  payload jsonb not null,
  total numeric(12, 2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid not null default auth.uid()
);

create index if not exists erp_quotes_created_at_idx
  on public.erp_quotes (created_at desc);

create or replace function public.erp_quotes_keep_history()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.id := old.id;
  new.created_at := old.created_at;
  new.created_by := old.created_by;
  if new.numero is not distinct from old.numero
    and new.cliente is not distinct from old.cliente
    and new.payload is not distinct from old.payload
    and new.total is not distinct from old.total then
    new.updated_at := old.updated_at;
  else
    new.updated_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists erp_quotes_keep_history on public.erp_quotes;
create trigger erp_quotes_keep_history
  before update on public.erp_quotes
  for each row execute function public.erp_quotes_keep_history();

alter table public.erp_quotes enable row level security;

revoke all on table public.erp_quotes from public, anon, authenticated;
grant select, insert, update, delete on table public.erp_quotes to authenticated;

drop policy if exists erp_quotes_operator on public.erp_quotes;
create policy erp_quotes_operator on public.erp_quotes
  for all to authenticated
  using ((select public.erp_is_operator()))
  with check ((select public.erp_is_operator()));
