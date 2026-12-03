import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

let failed = 0;

function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`ok  ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name} ${detail}`);
}

async function expectSqlError(name: string, run: () => Promise<unknown>, code: string) {
  try {
    await run();
    check(name, false, "não lançou");
  } catch (error) {
    check(name, (error as { code?: string }).code === code, String(error));
  }
}

const OPERATOR_UID = "00000000-0000-0000-0000-000000000001";
const OTHER_UID = "00000000-0000-0000-0000-000000000002";
const QUOTE_ID = "11111111-1111-4111-8111-111111111111";
const CREATED = "2026-11-18T15:00:00.000Z";
const UPDATED = "2026-11-20T12:00:00.000Z";

const db = new PGlite();
await db.exec(`
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as $$
    select case
      when coalesce(current_setting('erp.email', true), '') = '' then null
      else '${OPERATOR_UID}'::uuid
    end
  $$;
  create or replace function auth.jwt() returns jsonb language sql stable as $$
    select jsonb_build_object('email', coalesce(current_setting('erp.email', true), ''))
  $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
  do $$ begin create role anon; exception when duplicate_object then null; end $$;
  grant usage on schema auth to authenticated, anon;
`);
await db.exec(readFileSync(new URL("../supabase/erp_stock.sql", import.meta.url), "utf8"));
await db.exec(readFileSync(new URL("../supabase/erp_quotes.sql", import.meta.url), "utf8"));

async function actAs(role: "authenticated" | "anon", email: string) {
  await db.exec("reset role");
  await db.query("select set_config('erp.email', $1, false)", [email]);
  await db.exec(`set role ${role}`);
}

type QuoteRow = {
  id: string;
  cliente: string;
  created_at: Date;
  updated_at: Date;
  created_by: string;
};

async function readQuote(): Promise<QuoteRow | undefined> {
  const result = await db.query<QuoteRow>(
    "select id, cliente, created_at, updated_at, created_by from public.erp_quotes where id = $1",
    [QUOTE_ID],
  );
  return result.rows[0];
}

const payload = {
  status: "finalized",
  data: { numero: "ORC-2026-1118", cliente: "Maria Oliveira", itens: [{ id: "a", nome: "Chaveiro", quantidade: 2, valorUnitario: 10 }] },
  shipping: { status: "none", destCep: "" },
  dateOrigin: "documento",
};
const reordered = {
  dateOrigin: "documento",
  shipping: { destCep: "", status: "none" },
  data: { itens: [{ valorUnitario: 10, quantidade: 2, nome: "Chaveiro", id: "a" }], cliente: "Maria Oliveira", numero: "ORC-2026-1118" },
  status: "finalized",
};

await actAs("authenticated", "pcristinapacheco@gmail.com");
await db.query(
  `insert into public.erp_quotes (id, numero, cliente, payload, total, created_at, updated_at)
   values ($1, 'ORC-2026-1118', 'Maria Oliveira', $2::jsonb, 20, $3, $4)`,
  [QUOTE_ID, JSON.stringify(payload), CREATED, UPDATED],
);
const inserted = await readQuote();
check("operadora grava e lê", inserted?.cliente === "Maria Oliveira");
check("created_by é quem subiu", inserted?.created_by === OPERATOR_UID);
check("created_at de 18/11 fica no insert", inserted?.created_at.toISOString() === CREATED);
check("updated_at do navegador fica no insert", inserted?.updated_at.toISOString() === UPDATED);

await db.query(
  `update public.erp_quotes set numero = 'ORC-2026-1118', cliente = 'Maria Oliveira', payload = $2::jsonb, total = 20
   where id = $1`,
  [QUOTE_ID, JSON.stringify(reordered)],
);
const unchanged = await readQuote();
check("update com o mesmo conteúdo não mexe em updated_at", unchanged?.updated_at.toISOString() === UPDATED);

await db.query("update public.erp_quotes set cliente = 'Maria Oliveira Silva' where id = $1", [QUOTE_ID]);
const edited = await readQuote();
check("mudar cliente muda updated_at", Boolean(edited) && edited?.updated_at.toISOString() !== UPDATED);
check("mudar cliente mantém created_at", edited?.created_at.toISOString() === CREATED);

const editedAt = edited?.updated_at.toISOString();
await db.query(
  `update public.erp_quotes set created_at = '2020-01-01T00:00:00Z', created_by = $2, id = $3 where id = $1`,
  [QUOTE_ID, OTHER_UID, "22222222-2222-4222-8222-222222222222"],
);
const kept = await readQuote();
check("update não troca id", kept?.id === QUOTE_ID);
check("update não troca created_at", kept?.created_at.toISOString() === CREATED);
check("update não troca created_by", kept?.created_by === OPERATOR_UID);
check("update só de metadados não mexe em updated_at", kept?.updated_at.toISOString() === editedAt);

await expectSqlError(
  "segundo insert do mesmo id é unique_violation",
  () =>
    db.query("insert into public.erp_quotes (id, payload) values ($1, $2::jsonb)", [QUOTE_ID, JSON.stringify(payload)]),
  "23505",
);
await db.query("insert into public.erp_quotes (id, payload) values ($1, $2::jsonb) on conflict (id) do nothing", [
  QUOTE_ID,
  JSON.stringify(payload),
]);
const count = await db.query<{ n: number }>("select count(*)::int as n from public.erp_quotes");
check("on conflict do nothing mantém uma linha", count.rows[0]?.n === 1);

await actAs("authenticated", "outra@example.com");
const foreign = await db.query("select id from public.erp_quotes");
check("e-mail fora da lista não lê orçamentos", foreign.rows.length === 0);
await expectSqlError(
  "e-mail fora da lista não grava orçamentos",
  () =>
    db.query("insert into public.erp_quotes (id, payload) values ($1, $2::jsonb)", [
      "33333333-3333-4333-8333-333333333333",
      JSON.stringify(payload),
    ]),
  "42501",
);

await actAs("anon", "");
await expectSqlError("anon não lê orçamentos", () => db.query("select id from public.erp_quotes"), "42501");

await db.exec("reset role");
await db.close();

if (failed > 0) {
  console.error(`${failed} falha(s)`);
  process.exit(1);
}
console.log("orçamentos do erp ok");
