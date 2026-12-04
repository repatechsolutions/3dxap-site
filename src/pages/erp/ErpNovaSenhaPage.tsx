import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authMessage, captureAuthRedirect, signOut, updatePassword } from "@/lib/erp/auth";
import { passwordIssue, passwordIssueMessage, recoveryCopy } from "@/lib/erp/recovery";
import { StockError } from "@/lib/erp/types";

export function ErpNovaSenhaPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => captureAuthRedirect(), []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const issue = passwordIssue(password, confirm);
    if (issue) {
      setError(passwordIssueMessage(issue));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await updatePassword(password);
      navigate("/erp/estoque", { replace: true });
    } catch (err) {
      if (err instanceof StockError && err.code === "not_ready") setError(authMessage(err));
      else setError(recoveryCopy.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    await signOut();
    navigate("/erp/login", { replace: true });
  }

  return (
    <div className="erp flex min-h-svh flex-col items-center justify-center gap-6 bg-erp-muted p-6 md:p-10">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link to="/" className="flex items-center gap-2 self-center font-medium">
          <img src="/logo-3dxap-erp.png" alt="" className="size-8 rounded-md" />
          3DXAP
        </Link>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader className="text-center">
              <CardTitle className="text-xl">Nova senha</CardTitle>
              <CardDescription>Crie ou troque a senha de acesso ao ERP.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={onSubmit}>
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="nova-senha">Nova senha</FieldLabel>
                    <Input
                      id="nova-senha"
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="confirmar-senha">Confirmar senha</FieldLabel>
                    <Input
                      id="confirmar-senha"
                      type="password"
                      autoComplete="new-password"
                      value={confirm}
                      onChange={(event) => setConfirm(event.target.value)}
                    />
                  </Field>
                  {error ? <p className="text-sm text-destructive">{error}</p> : null}
                  <Field>
                    <Button type="submit" disabled={busy}>Salvar senha</Button>
                  </Field>
                  <Field>
                    <Button type="button" variant="link" className="h-auto px-0" disabled={busy} onClick={() => void leave()}>
                      Voltar ao login
                    </Button>
                  </Field>
                </FieldGroup>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
