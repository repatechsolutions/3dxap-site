import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isEan13 } from "@/lib/erp/ean13";
import { parseBrlToCents } from "@/lib/erp/money";
import { stockMessage } from "@/lib/erp/stock-api";
import type { CreateInput, StockItem, UpdateInput } from "@/lib/erp/types";

type Fields = {
  name: string;
  price: string;
  minQty: string;
  initialQty: string;
  barcode: string;
  kind: "simples" | "pacote";
  pack: number;
  componentId: string;
};

function centsToField(cents: number): string {
  const reais = Math.trunc(cents / 100);
  const frac = String(Math.abs(cents % 100)).padStart(2, "0");
  return `${reais},${frac}`;
}

function emptyFields(items: StockItem[]): Fields {
  return {
    name: "",
    price: "",
    minQty: "0",
    initialQty: "0",
    barcode: "",
    kind: "simples",
    pack: 3,
    componentId: items.find((item) => item.kind === "simples")?.id ?? "",
  };
}

function fieldsFrom(item: StockItem, items: StockItem[]): Fields {
  const component = item.components[0];
  const pack = component && component.qty > 0 ? component.qty : 3;
  const fallback = items.find((row) => row.kind === "simples" && row.id !== item.id)?.id ?? "";
  return {
    name: item.name,
    price: centsToField(item.priceCents),
    minQty: String(item.minQty),
    initialQty: "0",
    barcode: item.barcode,
    kind: item.kind,
    pack,
    componentId: component?.componentId || fallback,
  };
}

export function ProductDialog({
  open,
  item,
  onOpenChange,
  items,
  onCreate,
  onUpdate,
}: {
  open: boolean;
  item: StockItem | null;
  onOpenChange: (open: boolean) => void;
  items: StockItem[];
  onCreate: (input: CreateInput) => Promise<void>;
  onUpdate: (input: UpdateInput) => Promise<void>;
}) {
  const [fields, setFields] = useState<Fields>(() => emptyFields(items));
  const [seedKey, setSeedKey] = useState<string | null>(null);
  const [closedIntent, setClosedIntent] = useState<"create" | "edit">("create");
  const [closedItem, setClosedItem] = useState<StockItem | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const openKey = open ? (item?.id ?? "new") : null;
  if (!open && seedKey !== null) {
    setSeedKey(null);
  }
  if (open && openKey !== seedKey) {
    setSeedKey(openKey);
    setFields(item ? fieldsFrom(item, items) : emptyFields(items));
    setError("");
    setClosedIntent(item ? "edit" : "create");
    setClosedItem(item);
  }

  const editing = open ? Boolean(item) : closedIntent === "edit";
  const subject = open ? item : closedItem;
  const units = items.filter((row) => row.kind === "simples" && row.id !== subject?.id);
  const packChoices = fields.pack === 3 || fields.pack === 5 ? [3, 5] : [3, 5, fields.pack];

  function patch(partial: Partial<Fields>) {
    setFields((current) => ({ ...current, ...partial }));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const priceCents = parseBrlToCents(fields.price);
    const min = Number(fields.minQty);
    const initial = Number(fields.initialQty);
    if (priceCents === null || !Number.isInteger(min) || min < 0 || !Number.isInteger(initial) || initial < 0) {
      setError("Preço ou quantidade inválidos.");
      return;
    }
    if (editing && subject && !isEan13(fields.barcode.trim())) {
      setError("Código de barras inválido. Use um EAN-13.");
      return;
    }
    const components = fields.kind === "pacote" ? [{ componentId: fields.componentId, qty: fields.pack }] : [];
    setBusy(true);
    setError("");
    try {
      if (editing && subject) {
        const input: UpdateInput = {
          id: subject.id,
          name: fields.name,
          kind: fields.kind,
          priceCents,
          minQty: min,
          barcode: fields.barcode.trim(),
          components,
        };
        await onUpdate(input);
      } else {
        const input: CreateInput = {
          name: fields.name,
          kind: fields.kind,
          priceCents,
          minQty: min,
          initialQty: initial,
          components,
        };
        await onCreate(input);
      }
      onOpenChange(false);
    } catch (err) {
      setError(stockMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle data-testid="product-dialog-title">{editing ? "Editar produto" : "Novo produto"}</DialogTitle>
          <DialogDescription>
            {editing
              ? `Saldo atual: ${subject?.balance ?? 0}. A edição não altera o saldo. Ajuste continua no modo Ajuste.`
              : "O código EAN-13 nasce aqui, com prefixo 2. A quantidade inicial entra como movimentação de entrada."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="nome">Nome</Label>
            <Input id="nome" value={fields.name} onChange={(event) => patch({ name: event.target.value })} required />
          </div>
          {editing ? (
            <div className="grid gap-1.5">
              <Label htmlFor="codigo">Código de barras</Label>
              <Input
                id="codigo"
                inputMode="numeric"
                className="font-mono"
                value={fields.barcode}
                onChange={(event) => patch({ barcode: event.target.value })}
                required
              />
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="preco">Preço</Label>
              <Input id="preco" inputMode="decimal" placeholder="12,00" value={fields.price} onChange={(event) => patch({ price: event.target.value })} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="minimo">Estoque mínimo</Label>
              <Input id="minimo" inputMode="numeric" value={fields.minQty} onChange={(event) => patch({ minQty: event.target.value })} required />
            </div>
          </div>
          {editing ? null : (
            <div className="grid gap-1.5">
              <Label htmlFor="inicial">Quantidade inicial</Label>
              <Input id="inicial" inputMode="numeric" value={fields.initialQty} onChange={(event) => patch({ initialQty: event.target.value })} required />
            </div>
          )}
          <div className="flex gap-2">
            <Button type="button" size="sm" variant={fields.kind === "simples" ? "default" : "outline"} onClick={() => patch({ kind: "simples" })}>
              Unidade
            </Button>
            <Button type="button" size="sm" variant={fields.kind === "pacote" ? "default" : "outline"} onClick={() => patch({ kind: "pacote" })}>
              Pacote
            </Button>
          </div>
          {fields.kind === "pacote" ? (
            <div className="grid gap-3">
              <div className="flex flex-wrap gap-2">
                {packChoices.map((qty) => (
                  <Button key={qty} type="button" size="sm" variant={fields.pack === qty ? "default" : "outline"} onClick={() => patch({ pack: qty })}>
                    {qty} unidades
                  </Button>
                ))}
              </div>
              {units.length === 0 ? (
                <p className="text-sm text-muted-foreground">Cadastre uma unidade antes de montar o pacote.</p>
              ) : (
                <Select value={fields.componentId} onValueChange={(value) => patch({ componentId: value ?? "" })}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Unidade do pacote" />
                  </SelectTrigger>
                  <SelectContent>
                    {units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>{unit.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || (fields.kind === "pacote" && units.length === 0)}>
              {editing ? "Salvar" : "Cadastrar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
