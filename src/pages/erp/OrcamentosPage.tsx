import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { erpQuotePath } from "@/lib/erp/paths";
import { quoteCloudState, type QuoteCloudState } from "@/lib/erpQuotes";
import { formatCreationDay } from "@/lib/quoteDates";
import { groupQuoteIndex, loadQuoteIndex, type QuoteIndexEntry } from "@/lib/quoteIndex";
import { formatBRL } from "@/lib/quotePdf";

function OpenQuote({ id }: { id: string }) {
  return (
    <Button variant="outline" size="sm" render={<Link to={erpQuotePath(id)} />}>
      Abrir
    </Button>
  );
}

function quoteCount(count: number): string {
  return count === 1 ? "1 orçamento" : `${count} orçamentos`;
}

export function OrcamentosPage() {
  const [entries, setEntries] = useState<QuoteIndexEntry[] | null>(null);
  const [cloud, setCloud] = useState<QuoteCloudState>("local");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [month, setMonth] = useState("Todos os meses");

  useEffect(() => {
    let stop = false;
    void loadQuoteIndex()
      .then((rows) => {
        if (stop) return;
        setEntries(rows);
        setCloud(quoteCloudState());
      })
      .catch((err: unknown) => {
        if (!stop) setError(err instanceof Error ? err.message : "Não foi possível ler os orçamentos.");
      });
    return () => {
      stop = true;
    };
  }, []);

  if (error) {
    return <p className="text-sm text-destructive">{error}</p>;
  }
  if (!entries) {
    return <p className="text-sm text-muted-foreground">Carregando orçamentos…</p>;
  }

  const months = groupQuoteIndex(entries, "", "").monthOptions;
  const monthKey = months.find((option) => option.label === month)?.key ?? "";
  const view = groupQuoteIndex(entries, query, monthKey);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Por mês</CardTitle>
          <CardDescription>
            {cloud === "banco"
              ? `${quoteCount(entries.length)} na conta do ERP, pela data de criação. Só abrir não muda essa data.`
              : cloud === "sem-tabela"
                ? `${quoteCount(entries.length)} neste navegador. Aplique supabase/erp_quotes.sql para gravar na conta.`
                : `${quoteCount(entries.length)} neste navegador, pela data de criação. Só abrir não muda essa data.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="busca-cliente">Cliente</Label>
            <Input
              id="busca-cliente"
              value={query}
              placeholder="Nome do cliente"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5 sm:w-64">
            <Label htmlFor="mes-orcamento">Mês</Label>
            <Select value={month} onValueChange={(value) => setMonth(value || "Todos os meses")}>
              <SelectTrigger id="mes-orcamento" className="w-full">
                <SelectValue placeholder="Todos os meses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Todos os meses">Todos os meses</SelectItem>
                {months.map((option) => (
                  <SelectItem key={option.key} value={option.label}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {cloud === "banco" ? "Nenhum orçamento na conta." : "Nenhum orçamento salvo neste navegador."}
        </p>
      ) : view.groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum orçamento com esse cliente nesse mês.</p>
      ) : (
        view.groups.map((group) => (
          <Card key={group.key}>
            <CardHeader>
              <CardTitle>{group.label}</CardTitle>
              <CardDescription>{group.hint || quoteCount(group.items.length)}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y md:hidden">
                {group.items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{item.cliente}</p>
                      {item.numero ? <p className="text-xs text-muted-foreground">{item.numero}</p> : null}
                      <p className="text-sm text-muted-foreground">{formatCreationDay(item.createdAt, item.dateOrigin)}</p>
                    </div>
                    <p className="text-sm font-medium">{formatBRL(item.total)}</p>
                    <OpenQuote id={item.id} />
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Cliente</TableHead>
                      <TableHead>Criado em</TableHead>
                      <TableHead className="text-right">Valor</TableHead>
                      <TableHead className="w-24 text-right"> </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <span className="font-medium">{item.cliente}</span>
                          {item.numero ? (
                            <span className="mt-0.5 block text-xs text-muted-foreground">{item.numero}</span>
                          ) : null}
                        </TableCell>
                        <TableCell>{formatCreationDay(item.createdAt, item.dateOrigin)}</TableCell>
                        <TableCell className="text-right font-medium">{formatBRL(item.total)}</TableCell>
                        <TableCell className="text-right">
                          <OpenQuote id={item.id} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
