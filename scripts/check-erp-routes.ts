import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createDefaultQuote } from "../src/lib/quotePdf.ts";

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

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push(path);
  }
  return out;
}

const {
  ERP_CALCULATOR,
  ERP_QUOTE_NEW,
  erpQuotePath,
} = await import("../src/lib/erp/paths.ts");
const { erpQuoteIdAccepted } = await import("../src/lib/erpQuotes.ts");
const { QUOTE_DRAFTS_STORAGE_KEY } = await import("../src/lib/quoteDrafts.ts");
const { QUOTE_LIBRARY_STORAGE_KEY } = await import("../src/lib/quoteLibrary.ts");
const { loadQuoteIndex } = await import("../src/lib/quoteIndex.ts");
const { downloadQuotePdf } = await import("../src/lib/quotePdf.ts");

const createdAt = "2026-10-08T15:00:00.000Z";
const exemplo = {
  ...createDefaultQuote(),
  cliente: "Exemplo Legado",
  numero: "ORC-EXEMPLO",
  data: "8 de outubro de 2026",
};

memory.set(
  QUOTE_DRAFTS_STORAGE_KEY,
  JSON.stringify([
    {
      id: "exemplo-rascunho",
      status: "draft",
      createdAt,
      updatedAt: createdAt,
      dateOrigin: "documento",
      data: { ...exemplo, cliente: "Exemplo Rascunho" },
    },
  ]),
);
memory.set(
  QUOTE_LIBRARY_STORAGE_KEY,
  JSON.stringify([
    {
      id: "seed-exemplo-legado",
      cliente: "Exemplo Legado",
      numero: "ORC-EXEMPLO",
      dataLabel: "8 de outubro de 2026",
      data: exemplo,
      createdAt,
      updatedAt: createdAt,
      dateOrigin: "documento",
    },
  ]),
);

check("orçamento novo fica no ERP", ERP_QUOTE_NEW === "/erp/orcamentos/novo");
check("calculadora fica no ERP", ERP_CALCULATOR === "/erp/calculadora");
check("abrir usa a rota do ERP", erpQuotePath("abc") === "/erp/orcamentos/abc");
check("abrir escapa barra no id", erpQuotePath("a/b") === "/erp/orcamentos/a%2Fb");
check("id texto da biblioteca não entra na conta", erpQuoteIdAccepted("seed-rede-tintou-2026-0727") === false);
check(
  "uuid entra na conta",
  erpQuoteIdAccepted("11111111-1111-4111-8111-111111111111") === true,
);
check("pdf continua uma função", typeof downloadQuotePdf === "function");

const rows = await loadQuoteIndex();
const draft = rows.find((row) => row.id === "exemplo-rascunho");
const legacy = rows.find((row) => row.id === "seed-exemplo-legado");
check(
  "rascunho de exemplo aparece com data",
  draft?.cliente === "Exemplo Rascunho" &&
    draft.numero === "ORC-EXEMPLO" &&
    draft.createdAt === createdAt,
  JSON.stringify(draft),
);
check(
  "biblioteca de exemplo aparece com data",
  legacy?.cliente === "Exemplo Legado" &&
    legacy.numero === "ORC-EXEMPLO" &&
    legacy.createdAt === createdAt,
  JSON.stringify(legacy),
);

const app = read("../src/App.tsx");
for (const route of ["/admin", "/admin/calculadora", "/admin/me-callback", "/erp/login", "/erp/nova-senha"]) {
  check(`rota ${route} continua`, app.includes(`path="${route}"`));
}

const admin = read("../src/pages/AdminPage.tsx");
check("admin ainda monta o orçamento", admin.includes("QuoteBuilder"));
check("admin ainda liga a calculadora", admin.includes("/admin/calculadora"));

const list = read("../src/pages/erp/OrcamentosPage.tsx");
check("lista do ERP não manda para o admin", !list.includes("/admin"));
check("lista abre pela rota do ERP", list.includes("erpQuotePath"));

const sidebar = read("../src/components/app-sidebar.tsx");
check("menu da calculadora usa a rota do ERP", sidebar.includes("ERP_CALCULATOR"));
check("menu não manda a calculadora para o admin", !sidebar.includes("/admin/calculadora"));
for (const label of ["Promoções", "Rifas", "Nota fiscal"]) {
  const disabled = new RegExp(`<SidebarMenuButton disabled[^>]*>\\s*<\\w+ />\\s*<span>${label}</span>`);
  check(`${label} continua desabilitado no menu`, disabled.test(sidebar));
}

const shell = read("../src/pages/erp/ErpShell.tsx");
check("ERP monta o orçamento", shell.includes("QuoteBuilder"));
check("ERP monta a calculadora sem a senha do admin", shell.includes("embedded"));

const calculator = read("../src/pages/CalculatorPage.tsx");
check("calculadora do admin ainda exige a senha", calculator.includes('Navigate to="/admin"'));
check("calculadora embutida é opcional", calculator.includes("embedded = false"));

const srcRoot = new URL("../src/", import.meta.url);
let serviceRole = "";
for (const file of filesUnder(srcRoot.pathname)) {
  if (readFileSync(file, "utf8").includes("service_role")) serviceRole = file;
}
check("front-end não tem service_role", serviceRole === "", serviceRole);

check("segredo do Melhor Envio continua no servidor", read("../api/_lib/me.js").includes("ME_CLIENT_SECRET"));
check("biblioteca continua pública para o admin", read("../supabase/quote_library.sql").includes("using (true)"));
check("conta do ERP continua restrita à operadora", read("../supabase/erp_quotes.sql").includes("erp_is_operator"));
const sync = read("../src/lib/erpQuotes.ts").split("async function syncOperator")[1] ?? "";
check("a conta não copia a biblioteca sozinha", !sync.includes("adoptLibraryQuotes"));

const printer = read("../src/lib/melhorEnvio.ts");
check(
  "Elgin não abre aba em 127.0.0.1",
  !printer.includes("window.open") && !printer.includes("/bridge") && !printer.includes("location"),
);
check("Elgin fala por fetch com tempo limite", printer.includes("AbortController"));

const shippingSrc = read("../src/components/ShippingPanel.tsx");
const shippingMount = shippingSrc.slice(
  shippingSrc.indexOf("useEffect(() => {"),
  shippingSrc.indexOf("function patch"),
);
check(
  "abrir o orçamento não chama o agente da Elgin",
  shippingMount.includes("getMeConfig") && !shippingMount.includes("printerAgentHealth"),
);

const quotePdfSrc = read("../src/lib/quotePdf.ts");
check(
  "PDF do orçamento não navega para a Elgin",
  !quotePdfSrc.includes("9109") &&
    !quotePdfSrc.includes("window.open") &&
    !/location\.(href|assign|replace)/.test(quotePdfSrc),
);
check("orçamento gera e imprime o PDF no navegador", quotePdfSrc.includes("export async function downloadQuotePdf") && quotePdfSrc.includes("export async function printQuotePdf"));

const builder = read("../src/components/QuoteBuilder.tsx");
check("botão Gerar PDF continua visível", builder.includes("Gerar PDF"));
check("botão Imprimir do orçamento existe", builder.includes("Imprimir"));
check("orçamento não chama a Elgin", !builder.includes("printerAgent") && !builder.includes("9109"));

function effectBody(source: string): string {
  const start = source.indexOf("useEffect(() => {");
  const end = source.indexOf("}, []);", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}
const labels = read("../src/components/LabelPrintQueue.tsx");
const shipper = read("../src/components/ShipperSettings.tsx");
check("abrir etiquetas não consulta a Elgin", !effectBody(labels).includes("printerAgentHealth"));
check("abrir envios não consulta a Elgin", !effectBody(shipper).includes("printerAgentHealth"));
check(
  "aviso da Elgin fica em português",
  printer.includes("Impressão de etiqueta só funciona no computador com o programa da Elgin aberto."),
);

if (failed > 0) {
  console.error(`${failed} falha(s)`);
  process.exit(1);
}
console.log("erp routes ok");
