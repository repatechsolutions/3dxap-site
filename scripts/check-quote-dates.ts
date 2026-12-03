import {
  QUOTE_DRAFTS_BACKUP_KEY,
  QUOTE_DRAFTS_STORAGE_KEY,
  listQuoteDrafts,
  saveQuoteDraft,
} from "../src/lib/quoteDrafts.ts";
import {
  groupQuotesByMonth,
  parseQuoteDocumentDate,
  parseQuoteNumberDate,
  resolveCreationDate,
} from "../src/lib/quoteDates.ts";
import { createDefaultQuote, type QuoteData } from "../src/lib/quotePdf.ts";

const meta = import.meta as ImportMeta & { env?: Record<string, string> };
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

function quote(partial: Partial<QuoteData> & Pick<QuoteData, "cliente" | "numero" | "data">): QuoteData {
  return {
    ...createDefaultQuote(),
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
    ...partial,
  };
}

check("código ORC-2026-1118", parseQuoteNumberDate("ORC-2026-1118") === "2026-11-18");
check("código inválido 31/02", parseQuoteNumberDate("ORC-2026-0231") === null);
check("data por extenso", parseQuoteDocumentDate("18 de novembro de 2026") === "2026-11-18");
check("data numérica", parseQuoteDocumentDate("02/11/2026") === "2026-11-02");
check("texto sem data", parseQuoteDocumentDate("a combinar") === null);

const stamped = "2026-12-03T18:00:00.000Z";
const recovered = resolveCreationDate({
  createdAt: stamped,
  updatedAt: stamped,
  numero: "ORC-2026-1118",
  dataLabel: "18 de novembro de 2026",
});
check("carimbo de abertura perde para a data do documento", recovered.dateOrigin === "documento" && recovered.createdAt === "2026-11-18T15:00:00.000Z");
check("carimbo antigo fica guardado", recovered.previousCreatedAt === stamped);

const kept = resolveCreationDate({
  createdAt: "2026-09-14T18:00:00.000Z",
  updatedAt: stamped,
  numero: "ORC-2026-0914",
  dataLabel: "14 de setembro de 2026",
});
check("createdAt do mesmo dia é mantido", kept.dateOrigin === "registro" && kept.createdAt === "2026-09-14T18:00:00.000Z");

const unknown = resolveCreationDate({ numero: "AVULSO", dataLabel: "a combinar" });
check("sem fonte não inventa data", unknown.dateOrigin === "desconhecida" && unknown.createdAt === "");

const approximate = resolveCreationDate({ createdAt: stamped, updatedAt: stamped, numero: "AVULSO", dataLabel: "" });
check("só o carimbo vira data aproximada", approximate.dateOrigin === "aproximada" && approximate.createdAt === stamped);

const frozen = resolveCreationDate({ ...recovered, numero: "ORC-2026-0101", dataLabel: "1 de janeiro de 2026" });
check("migração não recalcula", frozen.createdAt === recovered.createdAt && frozen.dateOrigin === "documento");

const maria = quote({ cliente: "Maria Oliveira", numero: "ORC-2026-1118", data: "18 de novembro de 2026" });
const ana = quote({ cliente: "Ana Souza", numero: "ORC-2026-1102", data: "02/11/2026" });
const joana = quote({ cliente: "Joana Lima", numero: "ORC-2026-1008", data: "8 de outubro de 2026" });
const fernanda = quote({ cliente: "Fernanda Costa", numero: "ORC-2026-0914", data: "14 de setembro de 2026" });
const semData = quote({ cliente: "Cliente legado", numero: "AVULSO", data: "a combinar" });
const aproximado = quote({ cliente: "Cliente sem registro", numero: "SEM-CODIGO", data: "" });
const helena = quote({ cliente: "Helena Dias", numero: "ORC-2026-1203", data: "3 de dezembro de 2026" });

const oldDrafts = [
  { id: "maria", status: "finalized", updatedAt: stamped, data: maria },
  { id: "ana", status: "finalized", updatedAt: stamped, data: ana },
  { id: "helena", status: "draft", updatedAt: stamped, data: helena },
  { id: "legado", status: "finalized", updatedAt: "", data: semData },
];
const oldLibrary = [
  {
    id: "joana",
    cliente: "Joana Lima",
    numero: "ORC-2026-1008",
    dataLabel: "8 de outubro de 2026",
    createdAt: stamped,
    updatedAt: stamped,
    data: joana,
  },
  {
    id: "fernanda",
    cliente: "Fernanda Costa",
    numero: "ORC-2026-0914",
    dataLabel: "14 de setembro de 2026",
    createdAt: "2026-09-14T18:00:00.000Z",
    updatedAt: stamped,
    data: fernanda,
  },
  {
    id: "aprox",
    cliente: "Cliente sem registro",
    numero: "SEM-CODIGO",
    dataLabel: "",
    createdAt: stamped,
    updatedAt: stamped,
    data: aproximado,
  },
  { id: "lixo-sem-apagar", nota: "registro desconhecido permanece" },
];

const { QUOTE_LIBRARY_BACKUP_KEY, QUOTE_LIBRARY_STORAGE_KEY } = await import("../src/lib/quoteLibrary.ts");
const { loadQuoteIndex } = await import("../src/lib/quoteIndex.ts");

memory.set(QUOTE_DRAFTS_STORAGE_KEY, JSON.stringify(oldDrafts));
memory.set(QUOTE_LIBRARY_STORAGE_KEY, JSON.stringify(oldLibrary));
const draftsRaw = memory.get(QUOTE_DRAFTS_STORAGE_KEY)!;
const libraryRaw = memory.get(QUOTE_LIBRARY_STORAGE_KEY)!;

const rows = await loadQuoteIndex();
check("backup dos rascunhos", memory.get(QUOTE_DRAFTS_BACKUP_KEY) === draftsRaw);
check("backup da biblioteca", memory.get(QUOTE_LIBRARY_BACKUP_KEY) === libraryRaw);
check("lixo da biblioteca não some", memory.get(QUOTE_LIBRARY_STORAGE_KEY)?.includes("lixo-sem-apagar") === true);

const byClient = new Map(rows.map((row) => [row.cliente, row]));
check("Maria em novembro", byClient.get("Maria Oliveira")?.createdAt.startsWith("2026-11-18") === true);
check("Ana em novembro", byClient.get("Ana Souza")?.createdAt.startsWith("2026-11-02") === true);
check("Joana em outubro", byClient.get("Joana Lima")?.createdAt.startsWith("2026-10-08") === true);
check("Fernanda mantém o registro", byClient.get("Fernanda Costa")?.dateOrigin === "registro");
check("Helena em dezembro", byClient.get("Helena Dias")?.createdAt.startsWith("2026-12-03") === true);
check("legado sem data", byClient.get("Cliente legado")?.dateOrigin === "desconhecida");
check("carimbo isolado fica aproximado", byClient.get("Cliente sem registro")?.dateOrigin === "aproximada");

const again = await loadQuoteIndex();
check("segunda leitura não troca o backup", memory.get(QUOTE_DRAFTS_BACKUP_KEY) === draftsRaw && memory.get(QUOTE_LIBRARY_BACKUP_KEY) === libraryRaw);
check(
  "segunda leitura estável",
  JSON.stringify(again.map((row) => [row.id, row.createdAt, row.dateOrigin])) ===
    JSON.stringify(rows.map((row) => [row.id, row.createdAt, row.dateOrigin])),
);

const beforeOpen = listQuoteDrafts().find((row) => row.id === "maria")!;
const opened = saveQuoteDraft("maria", beforeOpen.data, beforeOpen.status, beforeOpen.shipping);
check("abrir/salvar igual não muda criação", opened.createdAt === beforeOpen.createdAt);
check("abrir/salvar igual não muda alteração", opened.updatedAt === beforeOpen.updatedAt);

const edited = saveQuoteDraft("maria", { ...beforeOpen.data, cliente: "Maria Oliveira Silva" }, beforeOpen.status, beforeOpen.shipping);
check("editar muda só a alteração", edited.createdAt === beforeOpen.createdAt && edited.updatedAt !== beforeOpen.updatedAt);

const { upsertQuoteLibrary } = await import("../src/lib/quoteLibrary.ts");
const synced = await upsertQuoteLibrary("maria", edited.data);
const syncedAgain = await upsertQuoteLibrary("maria", edited.data);
check("sincronizar de novo não muda datas", syncedAgain.createdAt === synced.createdAt && syncedAgain.updatedAt === synced.updatedAt);
check("biblioteca herda a criação do rascunho", synced.createdAt === beforeOpen.createdAt);

const groups = groupQuotesByMonth(rows, (row) => ({
  id: row.id,
  cliente: row.cliente,
  createdAt: row.createdAt,
  dateOrigin: row.dateOrigin,
}));
check(
  "meses mais recentes primeiro e incertos no fim",
  groups.map((group) => group.label).join(" > ") ===
    "Dezembro 2026 > Novembro 2026 > Outubro 2026 > Setembro 2026 > Julho 2026 > Data aproximada > Sem data",
);
const novembro = groups.find((group) => group.label === "Novembro 2026");
check(
  "ordem estável dentro do mês",
  novembro?.items.map((item) => item.cliente).join(", ") === "Maria Oliveira, Ana Souza",
);

if (failed > 0) {
  console.error(`${failed} falha(s)`);
  process.exit(1);
}
console.log("datas de orçamento ok");
