import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ean13Svg } from "@/lib/erp/ean13";
import { bestSeller, isLow, situation } from "@/lib/erp/ledger";
import {
  LABEL_SIZES,
  MAX_LABELS_PER_PRINT,
  labelSize,
  labelTotal,
  labelsPerSheet,
  printLabelSheet,
  sheetCount,
  type LabelSizeId,
} from "@/lib/erp/labels";
import { formatBrl } from "@/lib/erp/money";
import { stockApi, stockMessage } from "@/lib/erp/stock-api";
import type { CreateInput, ErpUser, ScanMode, Snapshot, StockItem, UpdateInput } from "@/lib/erp/types";
import { ProductDialog } from "./ProductDialog";

const MODES: { id: ScanMode; label: string }[] = [
  { id: "entrada", label: "Entrada" },
  { id: "saida", label: "Saída" },
  { id: "ajuste", label: "Ajuste" },
];

const KIND_LABEL = {
  entrada: "Entrada",
  saida: "Saída",
  ajuste: "Ajuste",
  montagem: "Montagem",
} as const;

type Feedback =
  | { ok: true; title: string; detail: string }
  | { ok: false; title: string; detail: string; suggest: boolean };

/** Produtos aguardando impressão de etiqueta, com a quantidade de cada um. */
type QueueRow = { id: string; copies: number };

const QUEUE_KEY = "3dxap.erp.labelQueue";

function loadQueue(): QueueRow[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((row) => {
      if (typeof row !== "object" || row === null) return [];
      const { id, copies } = row as { id?: unknown; copies?: unknown };
      if (typeof id !== "string" || typeof copies !== "number" || !Number.isInteger(copies) || copies < 1) return [];
      return [{ id, copies }];
    });
  } catch {
    return [];
  }
}

function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

function beep(ok: boolean) {
  const Ctx = window.AudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = ok ? 880 : 196;
  gain.gain.value = 0.04;
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.12);
  osc.onended = () => void ctx.close();
}

function situationBadge(item: StockItem) {
  const state = situation(item.balance, item.minQty);
  if (state === "ok") return <Badge variant="secondary">Ok</Badge>;
  if (state === "zerado") return <Badge variant="destructive">Zerado</Badge>;
  if (state === "minimo") return <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">No mínimo</Badge>;
  return <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">Baixo</Badge>;
}

export function EstoquePage({
  user,
  createOpen,
  onCreateOpenChange,
}: {
  user: ErpUser;
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
}) {
  const [params, setParams] = useSearchParams();
  const aba = params.get("aba") === "bipar" || params.get("aba") === "etiquetas" ? params.get("aba")! : "produtos";
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<ScanMode>("saida");
  const [qty, setQty] = useState("1");
  const [code, setCode] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sizeId, setSizeId] = useState<LabelSizeId>("100x35");
  const [queue, setQueue] = useState<QueueRow[]>(loadQueue);
  const [assembleId, setAssembleId] = useState<string | null>(null);
  const [editor, setEditor] = useState<StockItem | null>(null);
  const [kits, setKits] = useState("1");
  const scanRef = useRef<HTMLInputElement>(null);

  async function reload() {
    const next = await stockApi.load();
    setSnapshot(next);
    setSelectedId((current) => current ?? next.items[0]?.id ?? null);
    return next;
  }

  useEffect(() => {
    let stop = false;
    void stockApi.load().then((next) => {
      if (stop) return;
      setSnapshot(next);
      setSelectedId(next.items[0]?.id ?? null);
    }).catch((err: unknown) => {
      if (!stop) setError(stockMessage(err));
    });
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    if (createOpen || assembleId || editor) return;
    const node = scanRef.current;
    const focus = () => {
      const active = document.activeElement;
      if (!node || active === node) return;
      if (active?.closest("[role='dialog']")) return;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) return;
      node.focus();
    };
    focus();
    const onBlur = () => window.setTimeout(focus, 40);
    node?.addEventListener("blur", onBlur);
    return () => node?.removeEventListener("blur", onBlur);
  }, [createOpen, assembleId, editor, aba]);

  useEffect(() => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch {
      // Sem armazenamento local a lista só vale até fechar a página.
    }
  }, [queue]);

  function addToQueue(id: string) {
    setSelectedId(id);
    setQueue((current) =>
      current.some((row) => row.id === id)
        ? current.map((row) => (row.id === id ? { ...row, copies: row.copies + 1 } : row))
        : [...current, { id, copies: 1 }],
    );
  }

  function setQueueCopies(id: string, copies: number) {
    setQueue((current) =>
      copies < 1 ? current.filter((row) => row.id !== id) : current.map((row) => (row.id === id ? { ...row, copies } : row)),
    );
  }

  const items = snapshot?.items ?? [];
  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  // Produto apagado em outro lugar some da lista em vez de quebrar a impressão.
  const queued = queue.flatMap((row) => {
    const item = items.find((candidate) => candidate.id === row.id);
    return item ? [{ item, copies: row.copies }] : [];
  });
  const low = items.filter((item) => isLow(item.balance, item.minQty));
  const units = items.filter((item) => item.kind === "simples");
  const packs = items.filter((item) => item.kind === "pacote");
  const unitBalance = units.reduce((sum, item) => sum + item.balance, 0);
  const packBalance = packs.reduce((sum, item) => sum + item.balance, 0);
  const top = useMemo(() => bestSeller(items, snapshot?.sales ?? []), [items, snapshot?.sales]);
  const size = labelSize(sizeId);
  const assembling = items.find((item) => item.id === assembleId) ?? null;

  async function onScan(raw: string) {
    const barcode = raw.trim();
    if (!barcode) return;
    const amount = Number(qty);
    if (!Number.isInteger(amount) || amount === 0 || (mode !== "ajuste" && amount < 0)) {
      setFeedback({ ok: false, title: "Quantidade inválida", detail: "Use um inteiro. No ajuste, pode ser negativo.", suggest: false });
      beep(false);
      return;
    }
    try {
      const hit = await stockApi.scan(barcode, mode, amount, user.email);
      await reload();
      setSelectedId(hit.id);
      setCode("");
      const title = `${KIND_LABEL[hit.kind]} registrada`;
      setFeedback({ ok: true, title, detail: `${hit.name} · saldo ${hit.balance}` });
      beep(true);
    } catch (err) {
      const message = stockMessage(err);
      const unknown = message === "Código não cadastrado.";
      setFeedback({ ok: false, title: message, detail: barcode, suggest: unknown });
      beep(false);
      setCode("");
      scanRef.current?.focus();
    }
  }

  async function onCreate(input: CreateInput) {
    const created = await stockApi.createItem(input, user.email);
    await reload();
    addToQueue(created.id);
    toast.success(`${created.name} cadastrado`, { description: `Código ${created.barcode} · entrou na lista de etiquetas` });
  }

  async function onUpdate(input: UpdateInput) {
    const updated = await stockApi.updateItem(input);
    await reload();
    setSelectedId(updated.id);
    toast.success(`${updated.name} atualizado`, { description: `Código ${updated.barcode}` });
  }

  function openEditor(next: StockItem) {
    onCreateOpenChange(false);
    setEditor(next);
  }

  async function onAssemble() {
    if (!assembling) return;
    const count = Number(kits);
    try {
      const hit = await stockApi.assemble(assembling.id, count, user.email);
      await reload();
      setAssembleId(null);
      setFeedback({ ok: true, title: "Pacote montado", detail: `${hit.name} · saldo ${hit.balance}` });
      toast.success("Pacote montado", { description: `${hit.name} · saldo ${hit.balance}` });
      beep(true);
    } catch (err) {
      toast.error(stockMessage(err));
      beep(false);
    }
  }

  function onPrint() {
    if (queued.length === 0) {
      toast.error("Adicione ao menos um produto à lista de etiquetas.");
      return;
    }
    try {
      printLabelSheet({
        entries: queued.map((row) => ({ name: row.item.name, barcode: row.item.barcode, copies: row.copies })),
        size,
      });
    } catch {
      toast.error("O navegador bloqueou a janela de impressão.");
    }
  }

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }
  if (!snapshot) {
    return <p className="text-sm text-muted-foreground">Carregando estoque…</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card size="sm">
          <CardHeader>
            <CardDescription>Itens cadastrados</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">{items.length}</CardTitle>
            <CardAction>
              <Badge variant="outline">{countLabel(items.length, "item", "itens")}</Badge>
            </CardAction>
          </CardHeader>
          <CardFooter className="text-sm text-muted-foreground">{countLabel(units.length, "unidade", "unidades")} · {countLabel(packs.length, "pacote", "pacotes")}</CardFooter>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Saldo em unidades</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums" data-testid="kpi-units">{unitBalance}</CardTitle>
            <CardAction>
              <Badge variant="outline">ok</Badge>
            </CardAction>
          </CardHeader>
          <CardFooter className="text-sm text-muted-foreground">e {countLabel(packBalance, "pacote pronto", "pacotes prontos")}</CardFooter>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Estoque baixo</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">{low.length}</CardTitle>
            <CardAction>
              <Badge variant={low.length > 0 ? "destructive" : "outline"}>{low.length > 0 ? "precisa repor" : "ok"}</Badge>
            </CardAction>
          </CardHeader>
          <CardFooter className="text-sm text-muted-foreground">
            {low.length === 0 ? "Nenhum item no limite" : low.map((item) => item.name).slice(0, 2).join(" e ")}
          </CardFooter>
        </Card>
        <Card size="sm">
          <CardHeader>
            <CardDescription>Mais vendido no mês</CardDescription>
            <CardTitle className="text-2xl font-semibold tabular-nums">{top?.units ?? 0}</CardTitle>
            <CardAction>
              <Badge variant="outline">mês</Badge>
            </CardAction>
          </CardHeader>
          <CardFooter className="text-sm text-muted-foreground">{top?.name ?? "Sem saídas neste mês"}</CardFooter>
        </Card>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-4 md:grid-cols-[auto_minmax(0,1fr)_240px] md:items-end">
          <div className="grid gap-1.5">
            <Label>Modo</Label>
            <div className="flex gap-1">
              {MODES.map((item) => (
                <Button key={item.id} type="button" size="sm" variant={mode === item.id ? "default" : "outline"} onClick={() => setMode(item.id)}>
                  {item.label}
                </Button>
              ))}
            </div>
          </div>
          <form
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void onScan(code);
            }}
          >
            <Label htmlFor="scan">Bipar código de barras</Label>
            <div className="flex gap-2">
              <Input
                id="scan"
                data-testid="scan-input"
                ref={scanRef}
                value={code}
                autoComplete="off"
                placeholder="Campo sempre focado. Bipe ou digite e aperte Enter"
                onChange={(event) => setCode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void onScan(event.currentTarget.value);
                }}
              />
              <Input
                aria-label="Quantidade"
                className="w-20"
                inputMode="numeric"
                value={qty}
                onChange={(event) => setQty(event.target.value)}
              />
            </div>
          </form>
          <div className={`rounded-lg px-3 py-2 text-sm ${feedback?.ok === false ? "bg-destructive/10 text-destructive" : "bg-erp-muted"}`}>
            <div className="font-medium">{feedback?.title ?? "Aguardando bipe"}</div>
            <div className="text-xs opacity-80">{feedback?.detail ?? "O leitor USB termina com Enter."}</div>
            {feedback?.ok === false && feedback.suggest ? (
              <Button type="button" size="sm" className="mt-2" variant="outline" onClick={() => onCreateOpenChange(true)}>
                Cadastrar produto
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Tabs
        className="flex-col"
        value={aba}
        onValueChange={(value) => {
          if (value === "produtos" || value === "bipar" || value === "etiquetas") setParams(value === "produtos" ? {} : { aba: value });
        }}
      >
        <TabsList>
          <TabsTrigger value="produtos">Produtos</TabsTrigger>
          <TabsTrigger value="bipar">Bipar</TabsTrigger>
          <TabsTrigger value="etiquetas">Etiquetas</TabsTrigger>
          <TabsTrigger value="promocoes" disabled>Promoções <span className="text-[10px] text-muted-foreground">Fase 2</span></TabsTrigger>
          <TabsTrigger value="rifas" disabled>Rifas <span className="text-[10px] text-muted-foreground">Fase 2</span></TabsTrigger>
        </TabsList>
        <TabsContent value="produtos" className="pt-4">
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
            <ItemTable items={items} queue={queue} onSelect={addToQueue} onAssemble={setAssembleId} onEdit={openEditor} />
            <LabelCard item={selected} queued={queued} sizeId={sizeId} onSize={setSizeId} onCopies={setQueueCopies} onClear={() => setQueue([])} onPrint={onPrint} />
          </div>
        </TabsContent>
        <TabsContent value="bipar" className="pt-4">
          <Card>
            <CardHeader>
              <CardTitle>Últimos movimentos</CardTitle>
              <CardDescription>Entrada, saída, ajuste e montagem de pacote.</CardDescription>
            </CardHeader>
            <CardContent>
              <MovementTable items={items} movements={snapshot.movements} />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="etiquetas" className="pt-4">
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
            <ItemTable items={items} queue={queue} onSelect={addToQueue} onAssemble={setAssembleId} onEdit={openEditor} />
            <LabelCard item={selected} queued={queued} sizeId={sizeId} onSize={setSizeId} onCopies={setQueueCopies} onClear={() => setQueue([])} onPrint={onPrint} />
          </div>
        </TabsContent>
      </Tabs>

      <ProductDialog
        open={createOpen || editor !== null}
        item={createOpen ? null : editor}
        onOpenChange={(next) => {
          if (next) return;
          onCreateOpenChange(false);
          setEditor(null);
        }}
        items={items}
        onCreate={onCreate}
        onUpdate={onUpdate}
      />

      <Dialog open={Boolean(assembling)} onOpenChange={(open) => { if (!open) setAssembleId(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Montar pacote</DialogTitle>
            <DialogDescription>
              {assembling ? `${assembling.name}. A montagem baixa as unidades e soma os pacotes.` : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="kits">Quantidade de pacotes</Label>
            <Input id="kits" inputMode="numeric" value={kits} onChange={(event) => setKits(event.target.value)} />
            <ul className="text-sm text-muted-foreground">
              {assembling?.components.map((component) => {
                const unit = items.find((item) => item.id === component.componentId);
                const count = Number(kits);
                const need = Number.isInteger(count) && count > 0 ? component.qty * count : 0;
                return <li key={component.componentId}>{need} × {unit?.name ?? "Unidade"} (saldo {unit?.balance ?? 0})</li>;
              })}
            </ul>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => void onAssemble()}>Montar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ItemTable({
  items,
  queue,
  onSelect,
  onAssemble,
  onEdit,
}: {
  items: StockItem[];
  queue: QueueRow[];
  onSelect: (id: string) => void;
  onAssemble: (id: string) => void;
  onEdit: (item: StockItem) => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Saldo por item</CardTitle>
        <CardDescription>O saldo é a soma das movimentações.</CardDescription>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum produto ainda. Cadastre o primeiro para gerar o código.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Produto</TableHead>
                <TableHead>Código</TableHead>
                <TableHead className="text-right">Saldo</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="text-right">Preço</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id} data-testid={`row-${item.barcode}`}>
                  <TableCell className="font-medium">
                    <button type="button" className="text-left hover:underline" onClick={() => onEdit(item)}>
                      {item.name}
                    </button>
                    {item.kind === "pacote" ? <Badge variant="outline" className="ml-2">Pacote</Badge> : null}
                  </TableCell>
                  <TableCell className="font-mono text-xs tabular-nums">{item.barcode}</TableCell>
                  <TableCell className="text-right tabular-nums" data-testid={`balance-${item.barcode}`}>{item.balance}</TableCell>
                  <TableCell>{situationBadge(item)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatBrl(item.priceCents)}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button type="button" size="sm" variant="outline" data-testid={`edit-${item.barcode}`} onClick={() => onEdit(item)}>
                        Editar
                      </Button>
                      {item.kind === "pacote" ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => onAssemble(item.id)}>Montar</Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant={queue.some((row) => row.id === item.id) ? "default" : "outline"}
                        data-testid={`label-add-${item.barcode}`}
                        title="Adicionar uma etiqueta deste produto à lista de impressão"
                        onClick={() => onSelect(item.id)}
                      >
                        + Etiqueta{queue.some((row) => row.id === item.id) ? ` (${queue.find((row) => row.id === item.id)?.copies})` : ""}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function MovementTable({ items, movements }: { items: StockItem[]; movements: Snapshot["movements"] }) {
  if (movements.length === 0) return <p className="text-sm text-muted-foreground">Nenhum movimento ainda.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Quando</TableHead>
          <TableHead>Item</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead className="text-right">Qtd</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {movements.map((movement) => (
          <TableRow key={movement.id}>
            <TableCell className="text-xs text-muted-foreground">{new Date(movement.createdAt).toLocaleString("pt-BR")}</TableCell>
            <TableCell>{items.find((item) => item.id === movement.itemId)?.name ?? movement.itemId}</TableCell>
            <TableCell>{KIND_LABEL[movement.kind]}</TableCell>
            <TableCell className="text-right tabular-nums">{movement.qty}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function LabelCard({
  item,
  queued,
  sizeId,
  onSize,
  onCopies,
  onClear,
  onPrint,
}: {
  item: StockItem | null;
  queued: { item: StockItem; copies: number }[];
  sizeId: LabelSizeId;
  onSize: (id: LabelSizeId) => void;
  onCopies: (id: string, copies: number) => void;
  onClear: () => void;
  onPrint: () => void;
}) {
  const size = labelSize(sizeId);
  const entries = queued.map((row) => ({ name: row.item.name, barcode: row.item.barcode, copies: row.copies }));
  const asked = queued.reduce((sum, row) => sum + row.copies, 0);
  const total = labelTotal(entries);
  const sheets = sheetCount(entries, size);
  const perSheet = labelsPerSheet(size);
  const spare = sheets * perSheet - total;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Etiquetas para imprimir</CardTitle>
        <CardDescription>{size.caption}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="flex justify-center rounded-lg border border-dashed p-3" data-testid="label-preview">
          {item ? (
            <div className="flex w-full max-w-[220px] flex-col items-center gap-1 bg-white p-2">
              <div className="text-[11px] font-semibold tracking-[0.08em]">3DXAP</div>
              <div className="text-center text-sm font-semibold">{item.name}</div>
              <div data-testid="barcode-svg" dangerouslySetInnerHTML={{ __html: ean13Svg(item.barcode) }} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Cadastre um produto para ver a etiqueta.</p>
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-1">
          {LABEL_SIZES.map((option) => (
            <Button key={option.id} type="button" size="sm" variant={option.id === sizeId ? "default" : "outline"} onClick={() => onSize(option.id)}>
              {option.label}
            </Button>
          ))}
        </div>
        {queued.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="label-queue-empty">
            Lista vazia. Clique em “+ Etiqueta” nos produtos que quer imprimir. Produto recém-cadastrado entra sozinho.
          </p>
        ) : (
          <ul className="grid gap-1.5" data-testid="label-queue">
            {queued.map((row) => (
              <li key={row.item.id} className="flex items-center gap-1.5 text-sm" data-testid={`label-row-${row.item.barcode}`}>
                <span className="min-w-0 flex-1 truncate" title={row.item.name}>{row.item.name}</span>
                <Button type="button" size="sm" variant="outline" className="h-7 w-7 shrink-0 px-0" aria-label={`Uma etiqueta a menos de ${row.item.name}`} onClick={() => onCopies(row.item.id, row.copies - 1)}>
                  −
                </Button>
                <Input
                  aria-label={`Etiquetas de ${row.item.name}`}
                  className="h-7 w-11 shrink-0 px-1 text-center"
                  inputMode="numeric"
                  value={String(row.copies)}
                  onChange={(event) => {
                    const next = Number(event.target.value.replace(/\D/g, ""));
                    if (Number.isInteger(next) && next >= 1) onCopies(row.item.id, Math.min(MAX_LABELS_PER_PRINT, next));
                  }}
                />
                <Button type="button" size="sm" variant="outline" className="h-7 w-7 shrink-0 px-0" aria-label={`Uma etiqueta a mais de ${row.item.name}`} onClick={() => onCopies(row.item.id, row.copies + 1)}>
                  +
                </Button>
                <Button type="button" size="sm" variant="ghost" className="h-7 w-7 shrink-0 px-0" aria-label={`Tirar ${row.item.name} da lista`} onClick={() => onCopies(row.item.id, 0)}>
                  ×
                </Button>
              </li>
            ))}
          </ul>
        )}
        {queued.length > 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="label-summary">
            {total} etiqueta{total === 1 ? "" : "s"} em {sheets} folha{sheets === 1 ? "" : "s"}
            {spare > 0 ? ` · sobra${spare === 1 ? "" : "m"} ${spare} espaço${spare === 1 ? "" : "s"} em branco na última` : " · folhas completas"}
            {asked > total ? ` · limite de ${MAX_LABELS_PER_PRINT} por impressão` : ""}
          </p>
        ) : null}
        <Button type="button" disabled={queued.length === 0} data-testid="label-print" onClick={onPrint}>
          Imprimir {total} etiqueta{total === 1 ? "" : "s"}
        </Button>
        {queued.length > 0 ? (
          <Button type="button" variant="outline" size="sm" onClick={onClear}>Limpar lista</Button>
        ) : null}
      </CardContent>
    </Card>
  );
}