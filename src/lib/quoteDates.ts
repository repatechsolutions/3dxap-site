export type DateOrigin =
  | "criacao"
  | "documento"
  | "numero"
  | "registro"
  | "aproximada"
  | "desconhecida";

export type ResolvedCreation = {
  createdAt: string;
  dateOrigin: DateOrigin;
  previousCreatedAt?: string;
};

const MONTH_NAMES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
] as const;

const MONTH_INDEX: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

export type QuoteDateMeta = {
  id: string;
  cliente: string;
  createdAt: string;
  dateOrigin: DateOrigin;
};

export type MonthGroup<T> = {
  key: string;
  label: string;
  hint: string;
  items: T[];
};

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function ymd(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > last) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Dia civil em Chapecó, sem o turno de fuso que empurra meia-noite UTC para o mês anterior. */
export function calendarDay(iso: string): string | null {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(time));
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

function noonInBrazil(day: string): string {
  return `${day}T15:00:00.000Z`;
}

/** Código no formato gerado pelo painel: ORC-2026-1118 = 18 de novembro de 2026. */
export function parseQuoteNumberDate(numero: string): string | null {
  const text = numero.trim();
  const separated = text.match(/(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?:\D|$)/);
  if (separated) return ymd(Number(separated[1]), Number(separated[2]), Number(separated[3]));
  const compact = text.match(/(?:^|\D)(\d{4})-(\d{2})(\d{2})(?:\D|$)/);
  if (compact) return ymd(Number(compact[1]), Number(compact[2]), Number(compact[3]));
  return null;
}

/** Campo de data do orçamento/PDF: "18 de novembro de 2026" ou "18/11/2026". */
export function parseQuoteDocumentDate(label: string): string | null {
  const text = stripAccents(label).replace(/\s+/g, " ").replace(/[.,;]+$/g, "");
  if (!text) return null;

  const long = text.match(/(\d{1,2}) de ([a-z]+) de (\d{4})/);
  if (long) {
    const month = MONTH_INDEX[long[2]];
    if (!month) return null;
    return ymd(Number(long[3]), month, Number(long[1]));
  }

  const brazilian = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (brazilian) return ymd(Number(brazilian[3]), Number(brazilian[2]), Number(brazilian[1]));

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return ymd(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  return null;
}

export function resolveCreationDate(input: {
  createdAt?: string;
  updatedAt?: string;
  numero?: string;
  dataLabel?: string;
  dateOrigin?: DateOrigin;
}): ResolvedCreation {
  if (input.dateOrigin && typeof input.createdAt === "string") {
    return { createdAt: input.createdAt, dateOrigin: input.dateOrigin };
  }

  const documentDay = parseQuoteDocumentDate(input.dataLabel ?? "");
  const numberDay = parseQuoteNumberDate(input.numero ?? "");
  const recoveredDay = documentDay ?? numberDay;
  const recoveredOrigin: DateOrigin | null = documentDay ? "documento" : numberDay ? "numero" : null;

  const createdAt = typeof input.createdAt === "string" ? input.createdAt : "";
  const createdDay = createdAt ? calendarDay(createdAt) : null;
  const updatedAt = typeof input.updatedAt === "string" ? input.updatedAt : "";
  const createdMs = createdAt ? Date.parse(createdAt) : Number.NaN;
  const updatedMs = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  const createdEarlier =
    Number.isFinite(createdMs) && Number.isFinite(updatedMs) && createdMs + 2000 < updatedMs;

  if (recoveredDay && recoveredOrigin) {
    if (createdDay === recoveredDay && createdAt) {
      return { createdAt, dateOrigin: "registro" };
    }
    const recoveredAt = noonInBrazil(recoveredDay);
    return {
      createdAt: recoveredAt,
      dateOrigin: recoveredOrigin,
      ...(createdAt && createdAt !== recoveredAt ? { previousCreatedAt: createdAt } : {}),
    };
  }

  if (createdDay && createdAt && createdEarlier) {
    return { createdAt, dateOrigin: "registro" };
  }
  if (createdDay && createdAt) {
    return { createdAt, dateOrigin: "aproximada" };
  }
  if (updatedAt && calendarDay(updatedAt)) {
    return { createdAt: updatedAt, dateOrigin: "aproximada" };
  }
  return { createdAt: "", dateOrigin: "desconhecida" };
}

export function rowNeedsDateMigration(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const row = entry as { id?: unknown; data?: unknown; dateOrigin?: unknown };
  if (typeof row.id !== "string" || !row.id) return false;
  if (!row.data || typeof row.data !== "object") return false;
  return typeof row.dateOrigin !== "string" || row.dateOrigin.length === 0;
}

export function migrateJsonArray(
  raw: string,
  pick: (entry: Record<string, unknown>) => { numero?: string; dataLabel?: string },
): { json: string; changed: boolean } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (!parsed.some(rowNeedsDateMigration)) return { json: raw, changed: false };

  const next = parsed.map((entry) => {
    if (!rowNeedsDateMigration(entry)) return entry;
    const row = entry as Record<string, unknown>;
    const fields = pick(row);
    const resolved = resolveCreationDate({
      createdAt: typeof row.createdAt === "string" ? row.createdAt : undefined,
      updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : undefined,
      numero: fields.numero,
      dataLabel: fields.dataLabel,
    });
    return {
      ...row,
      createdAt: resolved.createdAt,
      dateOrigin: resolved.dateOrigin,
      ...(resolved.previousCreatedAt ? { previousCreatedAt: resolved.previousCreatedAt } : {}),
    };
  });

  return { json: JSON.stringify(next), changed: true };
}

export function backupRawOnce(
  get: (key: string) => string | null,
  set: (key: string, value: string) => void,
  backupKey: string,
  raw: string,
): void {
  if (get(backupKey) == null) set(backupKey, raw);
}

export function monthKeyOf(createdAt: string, origin: DateOrigin): string {
  if (origin === "desconhecida" || !createdAt) return "sem-data";
  if (origin === "aproximada") return "aproximada";
  const day = calendarDay(createdAt);
  if (!day) return "sem-data";
  return day.slice(0, 7);
}

export function monthLabel(key: string): string {
  if (key === "sem-data") return "Sem data";
  if (key === "aproximada") return "Data aproximada";
  const [year, month] = key.split("-").map(Number);
  const name = MONTH_NAMES[month - 1];
  if (!name || !year) return key;
  return `${name} ${year}`;
}

function monthHint(key: string): string {
  if (key === "sem-data") {
    return "Não há data no código, no campo de data nem no registro. Nada foi inventado.";
  }
  if (key === "aproximada") {
    return "Não deu para cravar o mês. A data é o último carimbo salvo e pode ser a última vez que o orçamento foi aberto.";
  }
  return "";
}

export function formatCreationDay(createdAt: string, origin: DateOrigin): string {
  if (!createdAt || origin === "desconhecida") return "Sem data";
  const day = calendarDay(createdAt);
  if (!day) return "Sem data";
  const [year, month, date] = day.split("-").map(Number);
  const label = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date, 12)));
  return origin === "aproximada" ? `${label} · aproximada` : label;
}

export function normalizeSearch(value: string): string {
  return stripAccents(value);
}

export function filterAndGroupQuotes<T>(
  items: T[],
  query: string,
  monthKey: string,
  meta: (item: T) => QuoteDateMeta,
): { groups: MonthGroup<T>[]; monthOptions: { key: string; label: string }[]; count: number } {
  const needle = normalizeSearch(query);
  const monthOptions = groupQuotesByMonth(items, meta).map((group) => ({
    key: group.key,
    label: group.label,
  }));
  const filtered = items.filter((item) => {
    const row = meta(item);
    if (needle && !normalizeSearch(row.cliente).includes(needle)) return false;
    if (monthKey && monthKeyOf(row.createdAt, row.dateOrigin) !== monthKey) return false;
    return true;
  });
  return {
    groups: groupQuotesByMonth(filtered, meta),
    monthOptions,
    count: filtered.length,
  };
}

export function groupQuotesByMonth<T>(
  items: T[],
  meta: (item: T) => QuoteDateMeta,
): MonthGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const row = meta(item);
    const key = monthKeyOf(row.createdAt, row.dateOrigin);
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }

  for (const list of buckets.values()) {
    list.sort((a, b) => {
      const left = meta(a);
      const right = meta(b);
      if (left.createdAt !== right.createdAt) return right.createdAt.localeCompare(left.createdAt);
      const byName = left.cliente.localeCompare(right.cliente, "pt-BR", { sensitivity: "base" });
      if (byName !== 0) return byName;
      return left.id.localeCompare(right.id);
    });
  }

  const keys = [...buckets.keys()].sort((a, b) => rankMonth(b).localeCompare(rankMonth(a)));
  return keys.map((key) => ({
    key,
    label: monthLabel(key),
    hint: monthHint(key),
    items: buckets.get(key) ?? [],
  }));
}

function rankMonth(key: string): string {
  if (key === "sem-data") return "0";
  if (key === "aproximada") return "1";
  return `2${key}`;
}
