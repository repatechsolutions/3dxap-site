import { useEffect, useState, type CSSProperties } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { signOut, usesMemoryAuth, watchSession, type SessionSnapshot } from "@/lib/erp/auth";
import { authRedirect } from "@/lib/erp/recovery";
import { EstoquePage } from "./EstoquePage";
import { OrcamentosPage } from "./OrcamentosPage";

export function ErpShell() {
  const [session, setSession] = useState<SessionSnapshot | undefined>(undefined);
  const [createOpen, setCreateOpen] = useState(false);
  const orcamentos = useLocation().pathname.startsWith("/erp/orcamentos");

  useEffect(() => watchSession(setSession), []);

  if (session === undefined) {
    return <div className="erp grid min-h-svh place-items-center text-sm text-muted-foreground">Carregando…</div>;
  }
  if (session.phase !== "operator") {
    return <Navigate to={authRedirect(session.phase, "shell") ?? "/erp/login"} replace />;
  }
  const user = session.user;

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
            <SiteHeader
              title={orcamentos ? "Orçamentos" : "Estoque"}
              action={
                orcamentos ? (
                  <Button size="sm" render={<Link to="/admin?tab=quotes" />}>
                    Novo orçamento
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => setCreateOpen(true)}>+ Novo produto</Button>
                )
              }
            />
            <div className="flex flex-1 flex-col gap-4 px-4 py-4 md:py-6 lg:px-6">
              {usesMemoryAuth() ? (
                <p className="rounded-lg border bg-card px-3 py-2 text-sm text-muted-foreground" data-testid="mock-banner">
                  Sem Supabase neste ambiente. Login e estoque ficam só neste navegador.
                </p>
              ) : null}
              {orcamentos ? (
                <OrcamentosPage />
              ) : (
                <EstoquePage user={user} createOpen={createOpen} onCreateOpenChange={setCreateOpen} />
              )}
            </div>
          </SidebarInset>
        </SidebarProvider>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </div>
  );
}
