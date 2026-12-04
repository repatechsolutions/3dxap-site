import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Link, Navigate, useLocation, useMatch, useSearchParams } from "react-router-dom";
import { AppSidebar } from "@/components/app-sidebar";
import { QuoteBuilder } from "@/components/QuoteBuilder";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { signOut, usesMemoryAuth, watchSession, type SessionSnapshot } from "@/lib/erp/auth";
import { ERP_CALCULATOR, ERP_QUOTE_NEW, ERP_QUOTES } from "@/lib/erp/paths";
import { authRedirect } from "@/lib/erp/recovery";
import type { ErpUser } from "@/lib/erp/types";
import { CalculatorPage } from "../CalculatorPage";
import { EstoquePage } from "./EstoquePage";
import { OrcamentosPage } from "./OrcamentosPage";

type ErpView =
  | { kind: "estoque" }
  | { kind: "orcamentos" }
  | { kind: "orcamento"; id: string | null }
  | { kind: "calculadora" };

type Screen = { title: string; action?: ReactNode; page: ReactNode };

function useErpView(): ErpView {
  const { pathname } = useLocation();
  const calculator = useMatch(ERP_CALCULATOR);
  const novo = useMatch(ERP_QUOTE_NEW);
  const quote = useMatch(`${ERP_QUOTES}/:id`);
  if (calculator) return { kind: "calculadora" };
  if (novo) return { kind: "orcamento", id: null };
  if (quote?.params.id) return { kind: "orcamento", id: quote.params.id };
  if (pathname.startsWith(ERP_QUOTES)) return { kind: "orcamentos" };
  return { kind: "estoque" };
}

function ErpQuoteEditor({ id }: { id: string | null }) {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState("");
  const ready = params.get("orcamento") === id;

  useEffect(() => {
    if (ready) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set("orcamento", id);
        else next.delete("orcamento");
        return next;
      },
      { replace: true },
    );
  }, [id, ready, setParams]);

  if (!ready) return null;
  return (
    <div className="flex flex-col gap-3">
      {status ? (
        <p role="status" className="text-sm font-medium text-muted-foreground">
          {status}
        </p>
      ) : null}
      <QuoteBuilder onStatus={setStatus} />
    </div>
  );
}

function screenFor(
  view: ErpView,
  user: ErpUser,
  createOpen: boolean,
  setCreateOpen: (open: boolean) => void,
): Screen {
  switch (view.kind) {
    case "estoque":
      return {
        title: "Estoque",
        action: <Button size="sm" onClick={() => setCreateOpen(true)}>+ Novo produto</Button>,
        page: <EstoquePage user={user} createOpen={createOpen} onCreateOpenChange={setCreateOpen} />,
      };
    case "orcamentos":
      return {
        title: "Orçamentos",
        action: (
          <Button size="sm" render={<Link to={ERP_QUOTE_NEW} />}>
            Novo orçamento
          </Button>
        ),
        page: <OrcamentosPage />,
      };
    case "orcamento":
      return {
        title: "Orçamentos",
        action: (
          <Button size="sm" variant="outline" render={<Link to={ERP_QUOTES} />}>
            Voltar à lista
          </Button>
        ),
        page: <ErpQuoteEditor key={view.id ?? "novo"} id={view.id} />,
      };
    case "calculadora":
      return { title: "Calculadora", page: <CalculatorPage embedded /> };
  }
}

export function ErpShell() {
  const [session, setSession] = useState<SessionSnapshot | undefined>(undefined);
  const [createOpen, setCreateOpen] = useState(false);
  const view = useErpView();

  useEffect(() => watchSession(setSession), []);

  if (session === undefined) {
    return <div className="erp grid min-h-svh place-items-center text-sm text-muted-foreground">Carregando…</div>;
  }
  if (session.phase !== "operator") {
    return <Navigate to={authRedirect(session.phase, "shell") ?? "/erp/login"} replace />;
  }
  const user = session.user;
  const screen = screenFor(view, user, createOpen, setCreateOpen);

  return (
    <div className="erp">
      <TooltipProvider>
        <SidebarProvider
          style={{
            "--sidebar-width": "calc(var(--spacing) * 72)",
            "--header-height": "calc(var(--spacing) * 12)",
          } as CSSProperties}
        >
          <AppSidebar user={user} onSignOut={() => void signOut()} />
          <SidebarInset>
            <SiteHeader title={screen.title} action={screen.action} />
            <div className="flex flex-1 flex-col gap-4 px-4 py-4 md:py-6 lg:px-6">
              {usesMemoryAuth() ? (
                <p className="rounded-lg border bg-card px-3 py-2 text-sm text-muted-foreground" data-testid="mock-banner">
                  Sem Supabase neste ambiente. Login e estoque ficam só neste navegador.
                </p>
              ) : null}
              {screen.page}
            </div>
          </SidebarInset>
        </SidebarProvider>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </div>
  );
}
