import { filterAndGroupQuotes, type DateOrigin } from "./quoteDates";
import { hydrateQuoteDrafts } from "./erpQuotes";
import { listQuoteDrafts } from "./quoteDrafts";
import { listQuoteLibrary } from "./quoteLibrary";
import { quoteTotal } from "./quotePdf";

export type QuoteIndexEntry = {
  id: string;
  cliente: string;
  numero: string;
  total: number;
  createdAt: string;
  updatedAt: string;
  dateOrigin: DateOrigin;
  where: "rascunho" | "biblioteca";
};

const DATE_RANK: Record<DateOrigin, number> = {
  criacao: 4,
  documento: 4,
  numero: 4,
  registro: 4,
  aproximada: 1,
  desconhecida: 0,
};

function earlier(a: QuoteIndexEntry, b: QuoteIndexEntry): QuoteIndexEntry {
  if (!a.createdAt) return b;
  if (!b.createdAt) return a;
  return a.createdAt <= b.createdAt ? a : b;
}

function mergeEntry(a: QuoteIndexEntry, b: QuoteIndexEntry): QuoteIndexEntry {
  const dated = DATE_RANK[a.dateOrigin] === DATE_RANK[b.dateOrigin]
    ? earlier(a, b)
    : DATE_RANK[a.dateOrigin] > DATE_RANK[b.dateOrigin]
      ? a
      : b;
  const display = a.where === "biblioteca" ? a : b.where === "biblioteca" ? b : a;
  return {
    ...display,
    createdAt: dated.createdAt,
    dateOrigin: dated.dateOrigin,
  };
}

export async function loadQuoteIndex(): Promise<QuoteIndexEntry[]> {
  await hydrateQuoteDrafts();
  const drafts = listQuoteDrafts();
  const library = await listQuoteLibrary();
  const map = new Map<string, QuoteIndexEntry>();

  for (const draft of drafts) {
    map.set(draft.id, {
      id: draft.id,
      cliente: draft.data.cliente.trim() || "Cliente sem nome",
      numero: draft.data.numero || "",
      total: quoteTotal(draft.data.itens),
      createdAt: draft.createdAt || "",
      updatedAt: draft.updatedAt || "",
      dateOrigin: draft.dateOrigin ?? "desconhecida",
      where: "rascunho",
    });
  }

  for (const item of library) {
    const next: QuoteIndexEntry = {
      id: item.id,
      cliente: (item.cliente || item.data?.cliente || "").trim() || "Cliente sem nome",
      numero: item.numero || item.data?.numero || "",
      total: quoteTotal(item.data?.itens ?? []),
      createdAt: item.createdAt || "",
      updatedAt: item.updatedAt || "",
      dateOrigin: item.dateOrigin ?? "desconhecida",
      where: "biblioteca",
    };
    const prev = map.get(item.id);
    map.set(item.id, prev ? mergeEntry(prev, next) : next);
  }

  return [...map.values()];
}

export function groupQuoteIndex(entries: QuoteIndexEntry[], query: string, monthKey: string) {
  return filterAndGroupQuotes(entries, query, monthKey, (entry) => ({
    id: entry.id,
    cliente: entry.cliente,
    createdAt: entry.createdAt,
    dateOrigin: entry.dateOrigin,
  }));
}
