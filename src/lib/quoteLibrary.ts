import type { QuoteData } from "./quotePdf";
import { getSupabase, hasCloudBackend } from "./store";
import { QUOTE_LIBRARY_SEED } from "./quoteLibrarySeed";
import { getQuoteDraft } from "./quoteDrafts";
import {
  backupRawOnce,
  migrateJsonArray,
  resolveCreationDate,
  type DateOrigin,
} from "./quoteDates";

export const QUOTE_LIBRARY_STORAGE_KEY = "3dxap-quote-library-v1";
export const QUOTE_LIBRARY_BACKUP_KEY = "3dxap-quote-library-v1-backup";

const LOCAL_KEY = QUOTE_LIBRARY_STORAGE_KEY;

export type QuoteLibraryItem = {
  id: string;
  cliente: string;
  numero: string;
  dataLabel: string;
  data: QuoteData;
  createdAt: string;
  updatedAt: string;
  dateOrigin?: DateOrigin;
  previousCreatedAt?: string;
};

function fromRow(row: {
  id: string;
  cliente: string;
  numero: string;
  data_label: string;
  payload: QuoteData;
  created_at: string;
  updated_at: string;
}): QuoteLibraryItem {
  return {
    id: row.id,
    cliente: row.cliente || row.payload?.cliente || "",
    numero: row.numero || row.payload?.numero || "",
    dataLabel: row.data_label || row.payload?.data || "",
    data: row.payload,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function migrateStoredLibrary() {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(LOCAL_KEY);
  } catch {
    return;
  }
  if (!raw) return;
  const migrated = migrateJsonArray(raw, (row) => {
    const data = row.data as { numero?: string; data?: string } | undefined;
    const numero = typeof row.numero === "string" && row.numero ? row.numero : data?.numero;
    const dataLabel = typeof row.dataLabel === "string" && row.dataLabel ? row.dataLabel : data?.data;
    return { numero, dataLabel };
  });
  if (!migrated?.changed) return;
  try {
    backupRawOnce(
      (key) => localStorage.getItem(key),
      (key, value) => localStorage.setItem(key, value),
      QUOTE_LIBRARY_BACKUP_KEY,
      raw,
    );
  } catch {
    return;
  }
  localStorage.setItem(LOCAL_KEY, migrated.json);
}

function readLocal(): QuoteLibraryItem[] {
  try {
    migrateStoredLibrary();
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QuoteLibraryItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function withCreationDate(item: QuoteLibraryItem): QuoteLibraryItem {
  if (item.dateOrigin) return item;
  const resolved = resolveCreationDate({
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    numero: item.numero || item.data?.numero,
    dataLabel: item.dataLabel || item.data?.data,
  });
  return {
    ...item,
    createdAt: resolved.createdAt,
    dateOrigin: resolved.dateOrigin,
    ...(resolved.previousCreatedAt ? { previousCreatedAt: resolved.previousCreatedAt } : {}),
  };
}

function sameQuote(item: Pick<QuoteLibraryItem, "cliente" | "numero" | "dataLabel" | "data">, quote: QuoteData): boolean {
  return (
    item.cliente === quote.cliente.trim() &&
    item.numero === quote.numero &&
    item.dataLabel === quote.data &&
    JSON.stringify(item.data) === JSON.stringify(quote)
  );
}

function writeLocal(items: QuoteLibraryItem[]) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(items));
}

function mergeUnique(items: QuoteLibraryItem[]): QuoteLibraryItem[] {
  const map = new Map<string, QuoteLibraryItem>();
  for (const item of items) {
    if (!item?.id) continue;
    map.set(item.id, item);
  }
  return Array.from(map.values()).sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

/** Garante Rede Tintou + Simone Matias na biblioteca (recuperados dos PDFs). */
export async function ensureQuoteLibrarySeeds(): Promise<QuoteLibraryItem[]> {
  const local = readLocal();
  const missing = QUOTE_LIBRARY_SEED.filter((seed) => !local.some((x) => x.id === seed.id));
  let next = local;
  if (missing.length) {
    next = mergeUnique([...missing, ...local]);
    writeLocal(next);
  }

  const client = getSupabase();
  if (client) {
    for (const seed of QUOTE_LIBRARY_SEED) {
      const { error } = await client.from("quote_library").upsert(
        {
          id: seed.id,
          cliente: seed.cliente,
          numero: seed.numero,
          data_label: seed.dataLabel,
          payload: seed.data,
          created_at: seed.createdAt,
          updated_at: seed.updatedAt,
        },
        { onConflict: "id" },
      );
      if (error) console.warn("[quote_library] seed sync failed", error.message);
    }
  }

  return next;
}

export async function listQuoteLibrary(): Promise<QuoteLibraryItem[]> {
  await ensureQuoteLibrarySeeds();

  const client = getSupabase();
  if (!client) {
    const localOnly = mergeUnique([...readLocal(), ...QUOTE_LIBRARY_SEED]).map(withCreationDate);
    writeLocal(localOnly);
    return localOnly;
  }

  const { data, error } = await client
    .from("quote_library")
    .select("*")
    .order("updated_at", { ascending: false });

  if (error) {
    console.warn("[quote_library] list failed, using local", error);
    const fallback = mergeUnique([...readLocal(), ...QUOTE_LIBRARY_SEED]).map(withCreationDate);
    writeLocal(fallback);
    return fallback;
  }

  const items = mergeUnique([...(data ?? []).map(fromRow), ...QUOTE_LIBRARY_SEED, ...readLocal()]).map(withCreationDate);
  writeLocal(items);
  return items;
}

function cloudMissing(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST205" || /quote_library|schema cache/i.test(error.message ?? "");
}

export async function upsertQuoteLibrary(
  id: string,
  quote: QuoteData,
): Promise<QuoteLibraryItem> {
  const now = new Date().toISOString();
  const local = readLocal();
  const idx = local.findIndex((x) => x.id === id);
  const prev = idx >= 0 ? local[idx] : undefined;
  if (prev && sameQuote(prev, quote)) return prev;

  const draft = getQuoteDraft(id);
  const known = prev ?? draft;
  const item: QuoteLibraryItem = {
    id,
    cliente: quote.cliente.trim(),
    numero: quote.numero,
    dataLabel: quote.data,
    data: structuredClone(quote),
    createdAt: known ? known.createdAt : now,
    updatedAt: now,
    dateOrigin: known?.dateOrigin ?? "criacao",
    previousCreatedAt: known?.previousCreatedAt,
  };

  if (idx >= 0) local[idx] = item;
  else local.unshift(item);
  writeLocal(local);

  const client = getSupabase();
  if (!client) return item;

  const existing = await client
    .from("quote_library")
    .select("id, cliente, numero, data_label, payload, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();

  if (existing.error) {
    console.warn("[quote_library] upsert failed", existing.error);
    if (cloudMissing(existing.error)) {
      throw new Error(
        "Crie a tabela no Supabase: rode o arquivo supabase/quote_library.sql no SQL Editor.",
      );
    }
    throw new Error(`Falha ao salvar na nuvem: ${existing.error.message}`);
  }

  const remote = existing.data;
  if (
    remote &&
    sameQuote(
      {
        cliente: remote.cliente || "",
        numero: remote.numero || "",
        dataLabel: remote.data_label || "",
        data: remote.payload as QuoteData,
      },
      quote,
    )
  ) {
    const cached: QuoteLibraryItem = withCreationDate({
      ...item,
      createdAt: item.dateOrigin ? item.createdAt : remote.created_at,
      updatedAt: remote.updated_at,
    });
    if (idx >= 0) local[idx] = cached;
    else local[0] = cached;
    writeLocal(local);
    return cached;
  }

  const row: {
    id: string;
    cliente: string;
    numero: string;
    data_label: string;
    payload: QuoteData;
    updated_at: string;
    created_at?: string;
  } = {
    id: item.id,
    cliente: item.cliente,
    numero: item.numero,
    data_label: item.dataLabel,
    payload: item.data,
    updated_at: item.updatedAt,
  };
  if (!remote) row.created_at = item.createdAt;

  const { error } = await client.from("quote_library").upsert(row, { onConflict: "id" });

  if (error) {
    console.warn("[quote_library] upsert failed", error);
    if (cloudMissing(error)) {
      throw new Error(
        "Crie a tabela no Supabase: rode o arquivo supabase/quote_library.sql no SQL Editor.",
      );
    }
    throw new Error(`Falha ao salvar na nuvem: ${error.message}`);
  }

  return item;
}

export async function removeQuoteLibrary(id: string): Promise<void> {
  writeLocal(readLocal().filter((x) => x.id !== id));

  const client = getSupabase();
  if (!client) return;

  const { error } = await client.from("quote_library").delete().eq("id", id);
  if (error) console.warn("[quote_library] delete failed", error);
}

export function quoteLibraryCloudEnabled() {
  return hasCloudBackend;
}
