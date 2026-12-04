import { useState, type ReactNode } from "react";
import { filterAndGroupQuotes, formatCreationDay, type DateOrigin } from "@/lib/quoteDates";
import { formatBRL } from "@/lib/quotePdf";

export type QuoteShelfEntry = {
  id: string;
  cliente: string;
  numero: string;
  itemCount: number;
  total: number;
  createdAt: string;
  dateOrigin: DateOrigin;
  active?: boolean;
};

type Props = {
  entries: QuoteShelfEntry[];
  filterId: string;
  testId: string;
  renderActions: (entry: QuoteShelfEntry) => ReactNode;
};

function quoteCount(count: number): string {
  return count === 1 ? "1 orçamento" : `${count} orçamentos`;
}

function itemCountLabel(count: number): string {
  return count === 1 ? "1 item" : `${count} itens`;
}

function ShelfRow({ entry, actions }: { entry: QuoteShelfEntry; actions: ReactNode }) {
  const code = entry.numero.trim() || "Sem número";
  const items = itemCountLabel(entry.itemCount);
  const when = formatCreationDay(entry.createdAt, entry.dateOrigin);

  return (
    <li
      className={`flex flex-col gap-1 px-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-2 ${
        entry.active ? "bg-blush/70" : ""
      }`}
    >
      <div className="min-w-0 sm:min-w-40 sm:flex-1">
        <p className="break-words font-semibold text-ink">{entry.cliente}</p>
        <p className="break-words text-sm text-muted sm:hidden">
          {code} · {items}
        </p>
      </div>
      <p className="hidden shrink-0 break-words text-sm text-ink sm:block">{code}</p>
      <p className="hidden shrink-0 text-sm text-muted sm:block">{items}</p>
      <p className="shrink-0 text-sm font-medium text-ink">{formatBRL(entry.total)}</p>
      <p className="shrink-0 text-sm text-muted">{when}</p>
      <div className="flex flex-wrap gap-2 pt-1 sm:ml-auto sm:pt-0">{actions}</div>
    </li>
  );
}

export function QuoteMonthShelf({ entries, filterId, testId, renderActions }: Props) {
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("");
  const [forced, setForced] = useState<Record<string, boolean>>({});

  const catalog = filterAndGroupQuotes(entries, "", "", (entry) => entry);
  const monthKey = catalog.monthOptions.some((option) => option.key === month) ? month : "";
  const view = filterAndGroupQuotes(entries, query, monthKey, (entry) => entry);

  function isOpen(key: string, index: number): boolean {
    if (key in forced) return forced[key];
    return index === 0;
  }

  function toggle(key: string, index: number) {
    setForced((prev) => {
      const current = key in prev ? prev[key] : index === 0;
      return { ...prev, [key]: !current };
    });
  }

  return (
    <div className="space-y-3" data-testid={testId}>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <label className="block text-sm font-medium text-ink" htmlFor={`${filterId}-cliente`}>
          Cliente
          <input
            id={`${filterId}-cliente`}
            value={query}
            placeholder="Nome do cliente"
            onChange={(event) => setQuery(event.target.value)}
            className="mt-1 w-full rounded-xl border border-rosa/15 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-rosa"
          />
        </label>
        <label className="block text-sm font-medium text-ink" htmlFor={`${filterId}-mes`}>
          Mês
          <select
            id={`${filterId}-mes`}
            value={monthKey}
            onChange={(event) => setMonth(event.target.value)}
            className="mt-1 w-full rounded-xl border border-rosa/15 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-rosa"
          >
            <option value="">Todos os meses</option>
            {catalog.monthOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {view.groups.length === 0 ? (
        <p className="rounded-2xl bg-cream/80 px-4 py-3 text-sm text-muted ring-1 ring-rosa/10">
          Nenhum orçamento com esse cliente nesse mês.
        </p>
      ) : (
        view.groups.map((group, index) => {
          const open = isOpen(group.key, index);
          return (
            <section key={group.key} className="overflow-hidden rounded-2xl bg-cream/80 ring-1 ring-rosa/10">
              <button
                type="button"
                className="flex w-full items-start px-3 py-3 text-left"
                aria-expanded={open}
                onClick={() => toggle(group.key, index)}
              >
                <span className="min-w-0">
                  <span className="block break-words font-semibold text-ink">
                    <span className="mr-2" aria-hidden>
                      {open ? "▾" : "▸"}
                    </span>
                    {group.label}
                    <span className="font-medium text-muted"> · {quoteCount(group.items.length)}</span>
                  </span>
                  {group.hint ? <span className="mt-1 block text-xs font-normal text-muted">{group.hint}</span> : null}
                </span>
              </button>
              {open ? (
                <ul className="divide-y divide-rosa/10 border-t border-rosa/10 bg-white">
                  {group.items.map((entry) => (
                    <ShelfRow key={entry.id} entry={entry} actions={renderActions(entry)} />
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })
      )}
    </div>
  );
}
