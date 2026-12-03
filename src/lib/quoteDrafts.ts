import {
  createDefaultQuote,
  defaultQuoteDateLabel,
  defaultQuoteNumber,
  emptyQuoteItem,
  quoteTotal,
  type QuoteData,
} from "./quotePdf";
import { emptyShippingState, type ShippingState } from "./melhorEnvio";
import {
  backupRawOnce,
  migrateJsonArray,
  type DateOrigin,
} from "./quoteDates";

export const QUOTE_DRAFTS_STORAGE_KEY = "3dxap-quote-drafts-v1";
export const QUOTE_DRAFTS_BACKUP_KEY = "3dxap-quote-drafts-v1-backup";
export const QUOTE_DRAFTS_TOMBSTONE_KEY = "3dxap-quote-drafts-v1-tombstones";

const STORAGE_KEY = QUOTE_DRAFTS_STORAGE_KEY;

export type QuoteDraftStatus = "draft" | "finalized";

export type QuoteDraft = {
  id: string;
  status: QuoteDraftStatus;
  createdAt: string;
  updatedAt: string;
  /** Congelada na migração. Abrir o orçamento não recalcula. */
  dateOrigin?: DateOrigin;
  /** Carimbo antigo, quando a data de criação foi recuperada de outra fonte. */
  previousCreatedAt?: string;
  data: QuoteData;
  shipping?: ShippingState;
};

function normalizeDraft(draft: QuoteDraft): QuoteDraft | null {
  try {
    if (!draft?.id || !draft.data || typeof draft.data !== "object") return null;
    const data = draft.data;
    const itens = Array.isArray(data.itens) ? data.itens : [];
    return {
      ...draft,
      status: draft.status === "finalized" ? "finalized" : "draft",
      data: { ...data, itens },
      shipping: draft.shipping
        ? { ...emptyShippingState(), ...draft.shipping }
        : emptyShippingState(),
    };
  } catch {
    return null;
  }
}

function quoteDataKey(data: QuoteData): string {
  return JSON.stringify(data);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Igualdade do orçamento, sem a hora solta do frete e sem ordem de chave. */
export function draftContentKey(
  draft: Pick<QuoteDraft, "status" | "data" | "shipping" | "dateOrigin" | "previousCreatedAt">,
): string {
  const shipping = draft.shipping ? { ...draft.shipping, updatedAt: "" } : null;
  return canonical({
    status: draft.status === "finalized" ? "finalized" : "draft",
    data: draft.data,
    shipping,
    dateOrigin: draft.dateOrigin ?? "",
    previousCreatedAt: draft.previousCreatedAt ?? "",
  });
}

function scheduleCloudSync() {
  void import("./erpQuotes")
    .then((mod) => mod.scheduleQuoteSync())
    .catch(() => undefined);
}

export function listQuoteTombstones(): string[] {
  try {
    const raw = localStorage.getItem(QUOTE_DRAFTS_TOMBSTONE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

function writeTombstones(ids: string[]) {
  localStorage.setItem(QUOTE_DRAFTS_TOMBSTONE_KEY, JSON.stringify([...new Set(ids)]));
}

export function addQuoteTombstone(id: string) {
  writeTombstones([...listQuoteTombstones(), id]);
}

export function clearQuoteTombstone(id: string) {
  const next = listQuoteTombstones().filter((item) => item !== id);
  if (next.length === 0) localStorage.removeItem(QUOTE_DRAFTS_TOMBSTONE_KEY);
  else writeTombstones(next);
}

export function replaceQuoteDrafts(drafts: QuoteDraft[]) {
  writeAll(
    drafts
      .map(normalizeDraft)
      .filter((draft): draft is QuoteDraft => Boolean(draft)),
  );
}

function shippingKey(shipping: ShippingState | undefined): string {
  if (!shipping) return "";
  return JSON.stringify({ ...shipping, updatedAt: "" });
}

/** Data já gravada na biblioteca, para não reiniciar a criação ao salvar de novo. */
function creationFromLibrary(id: string): Pick<QuoteDraft, "createdAt" | "dateOrigin" | "previousCreatedAt"> | null {
  try {
    const raw = localStorage.getItem("3dxap-quote-library-v1");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as QuoteDraft[];
    if (!Array.isArray(parsed)) return null;
    const found = parsed.find((row) => row?.id === id);
    if (!found || typeof found.createdAt !== "string") return null;
    return {
      createdAt: found.createdAt,
      dateOrigin: found.dateOrigin,
      previousCreatedAt: found.previousCreatedAt,
    };
  } catch {
    return null;
  }
}

function migrateStoredDrafts() {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  const migrated = migrateJsonArray(raw, (row) => {
    const data = row.data as { numero?: string; data?: string } | undefined;
    return { numero: data?.numero, dataLabel: data?.data };
  });
  if (!migrated?.changed) return;
  try {
    backupRawOnce((key) => localStorage.getItem(key), (key, value) => localStorage.setItem(key, value), QUOTE_DRAFTS_BACKUP_KEY, raw);
  } catch {
    return;
  }
  localStorage.setItem(STORAGE_KEY, migrated.json);
}

function readAll(): QuoteDraft[] {
  try {
    migrateStoredDrafts();
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QuoteDraft[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeDraft)
      .filter((d): d is QuoteDraft => Boolean(d))
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  } catch {
    return [];
  }
}

function writeAll(drafts: QuoteDraft[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
}

export function listQuoteDrafts(): QuoteDraft[] {
  return readAll();
}

export function getQuoteDraft(id: string): QuoteDraft | null {
  return readAll().find((d) => d.id === id) ?? null;
}

export function createQuoteDraft(data: QuoteData = createDefaultQuote()): QuoteDraft {
  const now = new Date().toISOString();
  const draft: QuoteDraft = {
    id: crypto.randomUUID(),
    status: "draft",
    createdAt: now,
    updatedAt: now,
    dateOrigin: "criacao",
    data,
    shipping: emptyShippingState(),
  };
  writeAll([draft, ...readAll()]);
  scheduleCloudSync();
  return draft;
}

export function saveQuoteDraft(
  id: string,
  data: QuoteData,
  status?: QuoteDraftStatus,
  shipping?: ShippingState,
): QuoteDraft {
  clearQuoteTombstone(id);
  const now = new Date().toISOString();
  const existing = readAll();
  const index = existing.findIndex((d) => d.id === id);

  if (index === -1) {
    const previous = creationFromLibrary(id);
    const draft: QuoteDraft = {
      id,
      status: status ?? "draft",
      createdAt: previous ? previous.createdAt : now,
      updatedAt: now,
      dateOrigin: previous?.dateOrigin ?? "criacao",
      previousCreatedAt: previous?.previousCreatedAt,
      data,
      shipping: shipping ?? emptyShippingState(),
    };
    writeAll([draft, ...existing]);
    scheduleCloudSync();
    return draft;
  }

  const current = existing[index];
  const nextStatus = status ?? current.status;
  const nextShipping = shipping ?? current.shipping;
  const changed =
    nextStatus !== current.status ||
    quoteDataKey(current.data) !== quoteDataKey(data) ||
    shippingKey(current.shipping) !== shippingKey(nextShipping);
  if (!changed) return current;

  const next: QuoteDraft = {
    ...current,
    data,
    updatedAt: now,
    status: nextStatus,
    shipping: nextShipping ?? emptyShippingState(),
  };
  const copy = [...existing];
  copy[index] = next;
  writeAll(copy);
  scheduleCloudSync();
  return next;
}

export function removeQuoteDraft(id: string) {
  addQuoteTombstone(id);
  writeAll(readAll().filter((d) => d.id !== id));
  scheduleCloudSync();
}

/** Copia itens/valores de um orçamento pronto para um novo cliente. */
export function reuseQuoteForNewClient(source: QuoteData): QuoteData {
  const itens = source.itens
    .filter((item) => item.nome.trim())
    .map((item) => ({
      ...item,
      id: crypto.randomUUID(),
      descontoPercent: item.descontoPercent ?? 0,
    }));

  return {
    ...source,
    cliente: "",
    numero: defaultQuoteNumber(),
    data: defaultQuoteDateLabel(),
    itens: itens.length > 0 ? itens : [emptyQuoteItem()],
  };
}

export function reuseQuoteDraft(source: QuoteDraft): QuoteDraft {
  return createQuoteDraft(reuseQuoteForNewClient(source.data));
}

export function draftLabel(draft: QuoteDraft): string {
  const cliente = draft.data.cliente.trim();
  return cliente || "Cliente sem nome";
}

export function draftSummary(draft: QuoteDraft): string {
  const itens = Array.isArray(draft.data?.itens)
    ? draft.data.itens.filter((i) => i?.nome?.trim()).length
    : 0;
  const total = quoteTotal(Array.isArray(draft.data?.itens) ? draft.data.itens : []);
  const totalLabel = total.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
  return `${itens} item${itens === 1 ? "" : "s"} · ${totalLabel}`;
}

export function formatDraftDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
