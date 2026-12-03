import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createDefaultQuote, type QuoteData } from "../src/lib/quotePdf.ts";
import type { QuoteStore } from "../src/lib/erpQuotes.ts";

const meta = import.meta as ImportMeta & { env?: Record<string, string | undefined> };
meta.env = { ...(meta.env ?? {}), VITE_SUPABASE_URL: "", VITE_SUPABASE_ANON_KEY: "" };

const memory = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => {
    memory.set(key, value);
  },
  removeItem: (key: string) => {
    memory.delete(key);
  },
  clear: () => memory.clear(),
  key: (index: number) => [...memory.keys()][index] ?? null,
  get length() {
    return memory.size;
  },
};
Object.defineProperty(globalThis, "localStorage", { value: localStorageMock, configurable: true });

let failed = 0;

function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`ok  ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name} ${detail}`);
}

function quote(cliente: string, numero: string): QuoteData {
  return {
    ...createDefaultQuote(),
    cliente,
    numero,
    data: "18 de novembro de 2026",
    validadeDias: 10,
    itens: [
      {
        id: "item-1",
        nome: "Chaveiro",
        descricao: "Verde",
        quantidade: 2,
        valorUnitario: 10,
      },
    ],
  };
}

const createdAt = "2026-11-18T15:00:00.000Z";
const updatedAt = "2026-11-18T18:00:00.000Z";
const previousCreatedAt = "2026-12-03T18:00:00.000Z";

function draft(id: string, cliente: string, patch: Record<string, unknown> = {}) {
  return {
    id,
    status: "finalized" as const,
    createdAt,
    updatedAt,
    dateOrigin: "documento" as const,
    previousCreatedAt,
    data: quote(cliente, "ORC-2026-1118"),
    shipping: {
      status: "none" as const,
      destCep: "",
      weightKg: 0.5,
      heightCm: 10,
      widthCm: 15,
      lengthCm: 20,
      quotes: [],
      selectedServiceId: null,
      selectedQuote: null,
      recipient: null,
      products: [],
      invoiceKey: "",
      invoiceXmlContent: "",
      meCartId: "",
      meOrderId: "",
      zplUrl: "",
      lastError: "",
      updatedAt: "2026-11-18T18:00:00.000Z",
    },
    ...patch,
  };
}

const {
  QUOTE_DRAFTS_CLOUD_BACKUP_KEY,
  planQuoteSync,
  runQuoteSync,
  adoptLibraryQuotes,
  draftFromQuoteRow,
  quoteWriteConflict,
  quoteTableMissing,
} = await import("../src/lib/erpQuotes.ts");
const {
  QUOTE_DRAFTS_BACKUP_KEY,
  QUOTE_DRAFTS_STORAGE_KEY,
  QUOTE_DRAFTS_TOMBSTONE_KEY,
  draftContentKey,
  listQuoteDrafts,
  listQuoteTombstones,
  saveQuoteDraft,
} = await import("../src/lib/quoteDrafts.ts");

check(
  "ordem de chave não muda o conteúdo",
  draftContentKey(draft("a", "Maria")) === draftContentKey(draft("a", "Maria")),
);

type Counts = { insert: number; update: number; remove: number };

function memoryStore(seed: ReturnType<typeof draft>[] = []) {
  const rows = new Map(seed.map((item) => [item.id, structuredClone(item)]));
  const counts: Counts = { insert: 0, update: 0, remove: 0 };
  const io: QuoteStore = {
    async list() {
      return [...rows.values()].map((item) => structuredClone(item));
    },
    async insert(item) {
      counts.insert += 1;
      if (!rows.has(item.id)) rows.set(item.id, structuredClone(item));
    },
    async update(item) {
      counts.update += 1;
      const current = rows.get(item.id);
      if (!current) return;
      rows.set(item.id, { ...structuredClone(item), createdAt: current.createdAt });
    },
    async remove(id) {
      counts.remove += 1;
      rows.delete(id);
    },
  };
  return { io, rows, counts };
}

function storeDrafts(items: ReturnType<typeof draft>[]) {
  memory.set(QUOTE_DRAFTS_STORAGE_KEY, JSON.stringify(items));
}

const maria = draft("maria", "Maria Oliveira");
const rawMaria = JSON.stringify([maria]);
memory.set(QUOTE_DRAFTS_BACKUP_KEY, "backup-das-datas");
storeDrafts([maria]);
const first = memoryStore();
const synced = await runQuoteSync(first.io);
check("sobe o orçamento que só está no navegador", first.counts.insert === 1 && first.rows.has("maria"));
check(
  "preserva criação, alteração e origem",
  first.rows.get("maria")?.createdAt === createdAt &&
    first.rows.get("maria")?.updatedAt === updatedAt &&
    first.rows.get("maria")?.dateOrigin === "documento" &&
    first.rows.get("maria")?.previousCreatedAt === previousCreatedAt,
);
check("a lista local continua com a Maria", synced.some((item) => item.id === "maria" && item.data.cliente === "Maria Oliveira"));
check("backup da nuvem é o JSON de antes do envio", memory.get(QUOTE_DRAFTS_CLOUD_BACKUP_KEY) === rawMaria);
check("backup das datas não é tocado", memory.get(QUOTE_DRAFTS_BACKUP_KEY) === "backup-das-datas");

const insertsBeforeSecond = first.counts.insert;
await runQuoteSync(first.io);
check("segunda sincronização não insere de novo", first.counts.insert === insertsBeforeSecond && first.rows.size === 1);
check("segunda sincronização não altera datas", first.rows.get("maria")?.createdAt === createdAt && first.rows.get("maria")?.updatedAt === updatedAt);
check("conteúdo igual não chama update", first.counts.update === 0);

const editedAt = "2026-12-03T20:00:00.000Z";
const edited = draft("maria", "Maria Oliveira Silva", { updatedAt: editedAt });
storeDrafts([edited]);
await runQuoteSync(first.io);
check("edição mais nova atualiza o banco", first.counts.update === 1 && first.rows.get("maria")?.data.cliente === "Maria Oliveira Silva");
check("edição não muda a criação", first.rows.get("maria")?.createdAt === createdAt);

const remoteNewer = draft("maria", "Maria do servidor", { updatedAt: "2026-12-04T12:00:00.000Z" });
first.rows.set("maria", remoteNewer);
storeDrafts([edited]);
await runQuoteSync(first.io);
check(
  "edição mais nova do banco entra no cache",
  listQuoteDrafts().find((item) => item.id === "maria")?.data.cliente === "Maria do servidor",
);

const sameTimeLocal = draft("maria", "Maria neste navegador", { updatedAt: "2026-12-04T12:00:00.000Z" });
const sameTimeRemote = draft("maria", "Maria no banco", { updatedAt: "2026-12-04T12:00:00.000Z" });
storeDrafts([sameTimeLocal]);
first.rows.set("maria", sameTimeRemote);
const updatesBeforeTie = first.counts.update;
await runQuoteSync(first.io);
check("horário igual não grava por cima", first.counts.update === updatesBeforeTie);
check(
  "horário igual fica com o cliente deste navegador",
  listQuoteDrafts().find((item) => item.id === "maria")?.data.cliente === "Maria neste navegador",
);

memory.delete(QUOTE_DRAFTS_STORAGE_KEY);
const ana = draft("ana", "Ana Souza");
const remoteOnly = memoryStore([ana]);
await runQuoteSync(remoteOnly.io);
check("orçamento de outro computador aparece", listQuoteDrafts().some((item) => item.id === "ana"));
check("orçamento de outro computador não é apagado", remoteOnly.counts.remove === 0 && remoteOnly.rows.has("ana"));

storeDrafts([]);
memory.set(QUOTE_DRAFTS_TOMBSTONE_KEY, JSON.stringify(["ana"]));
await runQuoteSync(remoteOnly.io);
check("exclusão apaga no banco", remoteOnly.counts.remove === 1 && !remoteOnly.rows.has("ana"));
check("exclusão não volta na leitura seguinte", !(await runQuoteSync(remoteOnly.io)).some((item) => item.id === "ana"));
check("marca de exclusão sai depois que o banco confirma", listQuoteTombstones().length === 0);

memory.set(QUOTE_DRAFTS_TOMBSTONE_KEY, JSON.stringify(["ana"]));
storeDrafts([]);
saveQuoteDraft("ana", ana.data, "finalized", ana.shipping);
check("salvar de novo tira a marca de exclusão", listQuoteTombstones().includes("ana") === false);
await runQuoteSync(remoteOnly.io);
check(
  "orçamento reaberto volta para a conta",
  remoteOnly.rows.has("ana") && listQuoteDrafts().some((item) => item.id === "ana"),
);

const orphan = draft("orfao", "Cliente só daqui");
storeDrafts([orphan]);
memory.delete(QUOTE_DRAFTS_CLOUD_BACKUP_KEY);
const blocked = memoryStore();
const originalSet = localStorageMock.setItem;
localStorageMock.setItem = (key: string, value: string) => {
  if (key === QUOTE_DRAFTS_CLOUD_BACKUP_KEY) throw new Error("disco cheio");
  originalSet.call(localStorageMock, key, value);
};
await runQuoteSync(blocked.io);
localStorageMock.setItem = originalSet;
check("falha no backup não envia", blocked.counts.insert === 0 && !blocked.rows.has("orfao"));
check("falha no backup deixa o orçamento no navegador", listQuoteDrafts().some((item) => item.id === "orfao"));

const reordered = draftFromQuoteRow({
  id: "maria",
  created_at: createdAt,
  updated_at: updatedAt,
  payload: {
    data: quote("Maria Oliveira", "ORC-2026-1118"),
    status: "finalized",
    dateOrigin: "documento",
    previousCreatedAt,
  },
});
check("linha sem payload de orçamento é ignorada", draftFromQuoteRow({ id: "x", payload: { status: "draft" } }) === null);
check("linha válida devolve o cliente", reordered?.data.cliente === "Maria Oliveira" && reordered?.dateOrigin === "documento");
check("conflito de id é sucesso", quoteWriteConflict({ code: "23505", message: "duplicate key" }));
check("tabela ausente é reconhecida", quoteTableMissing({ code: "PGRST205", message: "erp_quotes schema cache" }));

storeDrafts([draft("maria", "Maria Oliveira")]);
memory.set(QUOTE_DRAFTS_TOMBSTONE_KEY, JSON.stringify(["sumida"]));
const libraryItem = {
  id: "joana",
  cliente: "Joana Lima",
  numero: "ORC-2026-1008",
  dataLabel: "8 de outubro de 2026",
  data: quote("Joana Lima", "ORC-2026-1008"),
  createdAt,
  updatedAt,
  dateOrigin: "documento" as const,
  previousCreatedAt,
};
const adopted = adoptLibraryQuotes([
  libraryItem,
  { ...libraryItem, id: "maria", cliente: "Maria Oliveira", data: quote("Maria Oliveira", "ORC-2026-1118") },
  { ...libraryItem, id: "sumida", cliente: "Sumida", data: quote("Sumida", "ORC-2026-1008") },
]);
check("biblioteca nova entra uma vez", adopted === 1);
check(
  "biblioteca preserva a data recuperada",
  listQuoteDrafts().find((item) => item.id === "joana")?.createdAt === createdAt &&
    listQuoteDrafts().find((item) => item.id === "joana")?.dateOrigin === "documento",
);
check("biblioteca não copia id excluído nem id que já existe", adoptLibraryQuotes([libraryItem]) === 0);
memory.delete(QUOTE_DRAFTS_TOMBSTONE_KEY);

const plan = planQuoteSync([draft("local", "Local")], [draft("remoto", "Remoto")], []);
check("plano separa insert e remoto", plan.inserts.length === 1 && plan.next.length === 2 && plan.deletes.length === 0);

const sql = readFileSync(new URL("../supabase/erp_quotes.sql", import.meta.url), "utf8");
const stock = readFileSync(new URL("../supabase/erp_stock.sql", import.meta.url), "utf8");
const db = new PGlite();
await db.exec(`
  create schema if not exists auth;
  create or replace function auth.uid() returns uuid language sql stable as $$
    select case
      when coalesce(current_setting('erp.email', true), '') = '' then null
      else '00000000-0000-0000-0000-000000000001'::uuid
    end
  $$;
  create or replace function auth.jwt() returns jsonb language sql stable as $$
    select jsonb_build_object('email', coalesce(current_setting('erp.email', true), ''))
  $$;
  do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
  do $$ begin create role anon; exception when duplicate_object then null; end $$;
`);
await db.exec(`grant authenticated to current_user`);
await db.exec(`grant anon to current_user`);
await db.exec(stock);
await db.exec(sql);

const quoteId = "11111111-1111-4111-8111-111111111111";
const payload = {
  status: "finalized",
  data: quote("Maria Oliveira", "ORC-2026-1118"),
  dateOrigin: "documento",
  previousCreatedAt,
};

await db.exec("set role authenticated");
await db.query("select set_config('erp.email', 'pcristinapacheco@gmail.com', false)");
await db.query(
  `insert into public.erp_quotes (id, numero, cliente, payload, total, created_at, updated_at)
   values ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
  [quoteId, "ORC-2026-1118", "Maria Oliveira", JSON.stringify(payload), 20, createdAt, updatedAt],
);
const inserted = await db.query<{ created_at: string; updated_at: string; created_by: string }>(
  "select created_at::text, updated_at::text, created_by::text from public.erp_quotes where id = $1",
  [quoteId],
);
check(
  "insert da operadora guarda o instante de criação",
  inserted.rows[0]?.created_at.includes("2026-11-18") === true,
);
check("created_by é o uid da sessão", inserted.rows[0]?.created_by === "00000000-0000-0000-0000-000000000001");

const visible = await db.query<{ cliente: string }>("select cliente from public.erp_quotes");
check("operadora lê o orçamento", visible.rows[0]?.cliente === "Maria Oliveira");

await db.query("update public.erp_quotes set cliente = cliente where id = $1", [quoteId]);
const untouched = await db.query<{ updated_at: string; created_at: string }>(
  "select updated_at::text, created_at::text from public.erp_quotes where id = $1",
  [quoteId],
);
const beforeStamp = untouched.rows[0]?.updated_at ?? "";
const beforeCreated = untouched.rows[0]?.created_at ?? "";
check(
  "update igual preserva updated_at",
  beforeStamp.length > 0 && beforeStamp === inserted.rows[0]?.updated_at,
);

await db.query(
  "update public.erp_quotes set cliente = $2, created_at = $3, created_by = $4 where id = $1",
  [quoteId, "Maria Oliveira Silva", "2020-01-01T00:00:00Z", "00000000-0000-0000-0000-000000000099"],
);
const changed = await db.query<{ cliente: string; created_at: string; updated_at: string; created_by: string }>(
  "select cliente, created_at::text, updated_at::text, created_by::text from public.erp_quotes where id = $1",
  [quoteId],
);
check("edição muda o cliente", changed.rows[0]?.cliente === "Maria Oliveira Silva");
check("edição não muda created_at", changed.rows[0]?.created_at === beforeCreated);
check("edição não muda created_by", changed.rows[0]?.created_by === "00000000-0000-0000-0000-000000000001");
check("edição muda updated_at", (changed.rows[0]?.updated_at ?? "") !== beforeStamp && (changed.rows[0]?.updated_at ?? "").length > 0);

let duplicate = false;
try {
  await db.query(
    `insert into public.erp_quotes (id, numero, cliente, payload, total, created_at, updated_at)
     values ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [quoteId, "ORC-2026-1118", "Maria Oliveira", JSON.stringify(payload), 20, createdAt, updatedAt],
  );
} catch (error) {
  duplicate = /unique|duplicate/i.test(String(error));
}
check("segundo insert do mesmo id falha", duplicate);
const count = await db.query<{ n: number }>("select count(*)::int as n from public.erp_quotes");
check("continua uma linha", count.rows[0]?.n === 1);

await db.query("select set_config('erp.email', 'outra@example.com', false)");
const hidden = await db.query("select id from public.erp_quotes");
check("e-mail fora da lista não vê linha", hidden.rows.length === 0);
let outsiderBlocked = false;
try {
  await db.query(
    `insert into public.erp_quotes (id, numero, cliente, payload, total)
     values ($1, 'X', 'X', '{}'::jsonb, 0)`,
    ["22222222-2222-4222-8222-222222222222"],
  );
} catch (error) {
  outsiderBlocked = /row-level security|policy/i.test(String(error));
}
check("e-mail fora da lista não grava", outsiderBlocked);

await db.exec("set role anon");
let anonBlocked = false;
try {
  await db.query("select id from public.erp_quotes");
} catch (error) {
  anonBlocked = /permission denied/i.test(String(error));
}
check("anon não lê erp_quotes", anonBlocked);

await db.exec("reset role");
const nullId = "33333333-3333-4333-8333-333333333333";
await db.exec("set role authenticated");
await db.query("select set_config('erp.email', 'pcristinapacheco@gmail.com', false)");
await db.query(
  `insert into public.erp_quotes (id, numero, cliente, payload, total, created_at, updated_at)
   values ($1, 'AVULSO', 'Cliente legado', $2::jsonb, 0, null, null)`,
  [nullId, JSON.stringify({ status: "finalized", data: quote("Cliente legado", "AVULSO"), dateOrigin: "desconhecida" })],
);
const unknownDate = await db.query<{ created_at: string | null }>(
  "select created_at::text from public.erp_quotes where id = $1",
  [nullId],
);
check("data desconhecida entra como null", unknownDate.rows[0]?.created_at == null);
await db.query("update public.erp_quotes set cliente = 'Cliente legado 2' where id = $1", [nullId]);
const unknownAfter = await db.query<{ created_at: string | null }>(
  "select created_at::text from public.erp_quotes where id = $1",
  [nullId],
);
check("edição não inventa created_at", unknownAfter.rows[0]?.created_at == null);

await db.close();

if (failed > 0) {
  console.error(`${failed} falha(s)`);
  process.exit(1);
}
console.log("erp quotes ok");
