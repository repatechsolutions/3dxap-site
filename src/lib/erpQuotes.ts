import type { SupabaseClient } from "@supabase/supabase-js";
import { backupRawOnce, type DateOrigin } from "./quoteDates";
import {
  QUOTE_DRAFTS_STORAGE_KEY,
  clearQuoteTombstone,
  draftContentKey,
  listQuoteDrafts,
  listQuoteTombstones,
  replaceQuoteDrafts,
  type QuoteDraft,
  type QuoteDraftStatus,
} from "./quoteDrafts";
import { emptyShippingState, type ShippingState } from "./melhorEnvio";
import { listQuoteLibrary, type QuoteLibraryItem } from "./quoteLibrary";
import { quoteTotal, type QuoteData } from "./quotePdf";
import { getSupabase } from "./store";

export const QUOTE_DRAFTS_CLOUD_BACKUP_KEY = "3dxap-quote-drafts-v1-nuvem-backup";

export type QuoteCloudState = "local" | "banco" | "sem-tabela";

export type QuoteStore = {
  list(): Promise<QuoteDraft[]>;
  insert(draft: QuoteDraft): Promise<void>;
  update(draft: QuoteDraft): Promise<void>;
  remove(id: string): Promise<void>;
};

export type SyncPlan = {
  next: QuoteDraft[];
  inserts: QuoteDraft[];
  updates: QuoteDraft[];
  deletes: string[];
};

const DATE_ORIGINS = new Set<DateOrigin>([
  "criacao",
  "documento",
  "numero",
  "registro",
  "aproximada",
  "desconhecida",
]);

let cloudState: QuoteCloudState = "local";
let libraryAdopted = false;
let queue: Promise<void> = Promise.resolve();

export class ErpQuotesMissing extends Error {
  constructor() {
    super("erp_quotes");
    this.name = "ErpQuotesMissing";
  }
}

export function quoteCloudState(): QuoteCloudState {
  return cloudState;
}

export function quoteWriteConflict(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "23505" || /duplicate key/i.test(error.message ?? "");
}

export function quoteTableMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "PGRST205" || /erp_quotes|schema cache/i.test(error.message ?? "");
}

const ERP_QUOTE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function erpQuoteIdAccepted(id: string): boolean {
  return ERP_QUOTE_UUID.test(id);
}

function timeValue(iso: string): number {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : 0;
}

function money(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function payloadOf(draft: QuoteDraft): Record<string, unknown> {
  return {
    status: draft.status,
    data: draft.data,
    shipping: draft.shipping ?? emptyShippingState(),
    ...(draft.dateOrigin ? { dateOrigin: draft.dateOrigin } : {}),
    ...(draft.previousCreatedAt ? { previousCreatedAt: draft.previousCreatedAt } : {}),
  };
}

export function draftFromQuoteRow(row: unknown): QuoteDraft | null {
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  const payload = record.payload;
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  if (!body.data || typeof body.data !== "object") return null;
  const origin = typeof body.dateOrigin === "string" && DATE_ORIGINS.has(body.dateOrigin as DateOrigin)
    ? (body.dateOrigin as DateOrigin)
    : undefined;
  const status: QuoteDraftStatus = body.status === "finalized" ? "finalized" : "draft";
  const shipping = body.shipping && typeof body.shipping === "object"
    ? { ...emptyShippingState(), ...(body.shipping as ShippingState), updatedAt: "" }
    : emptyShippingState();
  return {
    id: record.id,
    status,
    createdAt: typeof record.created_at === "string" ? record.created_at : "",
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : "",
    ...(origin ? { dateOrigin: origin } : {}),
    ...(typeof body.previousCreatedAt === "string" ? { previousCreatedAt: body.previousCreatedAt } : {}),
    data: body.data as QuoteData,
    shipping,
  };
}

export function draftFromLibraryItem(item: QuoteLibraryItem): QuoteDraft | null {
  if (!item?.id || !item.data || typeof item.data !== "object") return null;
  return {
    id: item.id,
    status: "finalized",
    createdAt: item.createdAt || "",
    updatedAt: item.updatedAt || item.createdAt || "",
    ...(item.dateOrigin ? { dateOrigin: item.dateOrigin } : {}),
    ...(item.previousCreatedAt ? { previousCreatedAt: item.previousCreatedAt } : {}),
    data: item.data,
    shipping: emptyShippingState(),
  };
}

/** Copia da biblioteca só o que ainda não está nos rascunhos nem foi excluído. */
export function adoptLibraryQuotes(items: QuoteLibraryItem[]): number {
  const local = listQuoteDrafts();
  const buried = new Set(listQuoteTombstones());
  const ids = new Set(local.map((draft) => draft.id));
  const extra = items
    .map(draftFromLibraryItem)
    .filter((draft): draft is QuoteDraft => Boolean(draft))
    .filter((draft) => !ids.has(draft.id) && !buried.has(draft.id));
  if (extra.length === 0) return 0;
  replaceQuoteDrafts([...extra, ...local]);
  return extra.length;
}

export function planQuoteSync(
  local: QuoteDraft[],
  remote: QuoteDraft[],
  tombstones: readonly string[],
): SyncPlan {
  const buried = new Set(tombstones);
  const remoteById = new Map(remote.map((draft) => [draft.id, draft]));
  const localById = new Map(local.map((draft) => [draft.id, draft]));
  const inserts: QuoteDraft[] = [];
  const updates: QuoteDraft[] = [];
  const deletes: string[] = [];
  const next: QuoteDraft[] = [];

  for (const id of buried) {
    if (remoteById.has(id)) deletes.push(id);
  }

  for (const draft of local) {
    if (buried.has(draft.id)) continue;
    const current = remoteById.get(draft.id);
    if (!current) {
      inserts.push(draft);
      next.push(draft);
      continue;
    }
    if (draftContentKey(draft) === draftContentKey(current)) {
      next.push({
        ...draft,
        createdAt: current.createdAt,
        updatedAt: current.updatedAt,
        dateOrigin: current.dateOrigin ?? draft.dateOrigin,
        previousCreatedAt: current.previousCreatedAt ?? draft.previousCreatedAt,
      });
      continue;
    }
    if (timeValue(draft.updatedAt) > timeValue(current.updatedAt)) {
      updates.push(draft);
      next.push(draft);
      continue;
    }
    if (timeValue(current.updatedAt) > timeValue(draft.updatedAt)) {
      next.push(current);
      continue;
    }
    next.push(draft);
  }

  for (const draft of remote) {
    if (buried.has(draft.id) || localById.has(draft.id)) continue;
    next.push(draft);
  }

  return { next, inserts, updates, deletes };
}

function rememberRemote(remote: QuoteDraft[], plan: SyncPlan): QuoteDraft[] {
  const deleted = new Set(plan.deletes);
  const map = new Map(remote.filter((draft) => !deleted.has(draft.id)).map((draft) => [draft.id, draft]));
  for (const draft of plan.inserts) map.set(draft.id, draft);
  for (const draft of plan.updates) {
    const current = map.get(draft.id);
    map.set(draft.id, current ? { ...draft, createdAt: current.createdAt } : draft);
  }
  return [...map.values()];
}

export async function runQuoteSync(io: QuoteStore): Promise<QuoteDraft[]> {
  let remote = await io.list();
  for (let pass = 0; pass < 3; pass += 1) {
    const plan = planQuoteSync(listQuoteDrafts(), remote, listQuoteTombstones());
    if (plan.inserts.length > 0) {
      const raw = localStorage.getItem(QUOTE_DRAFTS_STORAGE_KEY);
      if (raw != null) {
        try {
          backupRawOnce(
            (key) => localStorage.getItem(key),
            (key, value) => localStorage.setItem(key, value),
            QUOTE_DRAFTS_CLOUD_BACKUP_KEY,
            raw,
          );
        } catch {
          return listQuoteDrafts();
        }
      }
      for (const draft of plan.inserts) await io.insert(draft);
    }
    for (const draft of plan.updates) await io.update(draft);
    for (const id of plan.deletes) {
      await io.remove(id);
      clearQuoteTombstone(id);
    }
    remote = rememberRemote(remote, plan);
    const again = planQuoteSync(listQuoteDrafts(), remote, listQuoteTombstones());
    if (again.inserts.length === 0 && again.updates.length === 0 && again.deletes.length === 0) {
      replaceQuoteDrafts(again.next);
      return again.next;
    }
    remote = await io.list();
  }
  const last = planQuoteSync(listQuoteDrafts(), remote, listQuoteTombstones());
  replaceQuoteDrafts(last.next);
  return last.next;
}

type RowError = { code?: string; message?: string } | null;

function createSupabaseQuoteStore(client: SupabaseClient): QuoteStore {
  return {
    async list() {
      const { data, error } = await client
        .from("erp_quotes")
        .select("id, numero, cliente, payload, total, created_at, updated_at, created_by");
      if (quoteTableMissing(error)) throw new ErpQuotesMissing();
      if (error) throw new Error(error.message);
      return (data ?? [])
        .map(draftFromQuoteRow)
        .filter((draft): draft is QuoteDraft => Boolean(draft));
    },
    async insert(draft) {
      if (!erpQuoteIdAccepted(draft.id)) return;
      const { error } = await client.from("erp_quotes").insert({
        id: draft.id,
        numero: draft.data.numero || "",
        cliente: draft.data.cliente.trim(),
        payload: payloadOf(draft),
        total: money(quoteTotal(draft.data.itens)),
        created_at: draft.createdAt || null,
        updated_at: draft.updatedAt || null,
      });
      if (quoteWriteConflict(error as RowError)) return;
      if (quoteTableMissing(error)) throw new ErpQuotesMissing();
      if (error) throw new Error(error.message);
    },
    async update(draft) {
      if (!erpQuoteIdAccepted(draft.id)) return;
      const { error } = await client
        .from("erp_quotes")
        .update({
          numero: draft.data.numero || "",
          cliente: draft.data.cliente.trim(),
          payload: payloadOf(draft),
          total: money(quoteTotal(draft.data.itens)),
        })
        .eq("id", draft.id);
      if (quoteTableMissing(error)) throw new ErpQuotesMissing();
      if (error) throw new Error(error.message);
    },
    async remove(id) {
      if (!erpQuoteIdAccepted(id)) return;
      const { error } = await client.from("erp_quotes").delete().eq("id", id);
      if (quoteTableMissing(error)) throw new ErpQuotesMissing();
      if (error) throw new Error(error.message);
    },
  };
}

async function syncOperator(): Promise<void> {
  const client = getSupabase();
  if (!client) {
    cloudState = "local";
    return;
  }
  const { data: sessionData } = await client.auth.getSession();
  if (!sessionData.session) {
    cloudState = "local";
    return;
  }
  const { data, error } = await client.rpc("erp_is_operator");
  if (error || data !== true) {
    cloudState = "local";
    return;
  }
  const store = createSupabaseQuoteStore(client);
  try {
    await store.list();
    if (!libraryAdopted) {
      try {
        adoptLibraryQuotes(await listQuoteLibrary());
        libraryAdopted = true;
      } catch (libraryError) {
        console.warn("[erp_quotes] biblioteca", libraryError);
      }
    }
    await runQuoteSync(store);
    cloudState = "banco";
  } catch (err) {
    if (err instanceof ErpQuotesMissing) {
      cloudState = "sem-tabela";
      return;
    }
    console.warn("[erp_quotes]", err);
    cloudState = "local";
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function scheduleQuoteSync(): Promise<QuoteDraft[]> {
  return enqueue(() => syncOperator()).then(() => listQuoteDrafts());
}

export function hydrateQuoteDrafts(): Promise<QuoteDraft[]> {
  return scheduleQuoteSync();
}
