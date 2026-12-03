import { getSupabase, hasCloudBackend } from "../store";
import { isListedOperator, operatorName } from "./operators";
import {
  absorbRecovery,
  clearRecoveryMark,
  commitPassword,
  markRecovery,
  recoveryMarked,
  requestPasswordReset,
  sessionDecision,
  type SessionPhase,
} from "./recovery";
import { StockError, type ErpUser } from "./types";

const MOCK_SESSION = "3dxap-erp-mock-email";

export type SessionSnapshot =
  | { phase: "anonymous" }
  | { phase: "recovery" }
  | { phase: "operator"; user: ErpUser };

const listeners = new Set<(snapshot: SessionSnapshot) => void>();

export function usesMemoryAuth(): boolean {
  return !hasCloudBackend;
}

function readMock(): ErpUser | null {
  const email = sessionStorage.getItem(MOCK_SESSION);
  if (!email) return null;
  return { email, name: operatorName(email) };
}

function emit(snapshot: SessionSnapshot) {
  for (const listener of listeners) listener(snapshot);
}

function snapshotFor(phase: SessionPhase, user: ErpUser | null): SessionSnapshot {
  if (phase === "recovery") return { phase: "recovery" };
  if (phase === "operator" && user) return { phase: "operator", user };
  return { phase: "anonymous" };
}

function memorySnapshot(): SessionSnapshot {
  const phase = sessionDecision({
    event: null,
    hasSession: Boolean(readMock()),
    recoveryMarked: recoveryMarked(sessionStorage),
  });
  return snapshotFor(phase, readMock());
}

async function assertOperator(): Promise<ErpUser> {
  const client = getSupabase();
  if (!client) throw new StockError("not_ready");
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError || !userData.user?.email) {
    await client.auth.signOut();
    throw new StockError("not_operator");
  }
  const { data, error } = await client.rpc("erp_is_operator");
  if (error) {
    await client.auth.signOut();
    if (/erp_is_operator|schema cache|PGRST202/i.test(error.message)) {
      throw new StockError("not_ready");
    }
    throw new StockError("not_operator");
  }
  if (data !== true) {
    await client.auth.signOut();
    throw new StockError("not_operator");
  }
  return { email: userData.user.email, name: operatorName(userData.user.email) };
}

export async function signInWithPassword(email: string, password: string): Promise<ErpUser> {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !password) throw new StockError("not_operator");
  if (usesMemoryAuth()) {
    if (!isListedOperator(normalized)) throw new StockError("not_operator");
    const user = { email: normalized, name: operatorName(normalized) };
    sessionStorage.setItem(MOCK_SESSION, normalized);
    clearRecoveryMark(sessionStorage);
    emit({ phase: "operator", user });
    return user;
  }
  const client = getSupabase();
  if (!client) throw new StockError("not_ready");
  const { error } = await client.auth.signInWithPassword({ email: normalized, password });
  if (error) throw new StockError("not_operator");
  clearRecoveryMark(sessionStorage);
  const user = await assertOperator();
  emit({ phase: "operator", user });
  return user;
}

export async function sendMagicLink(email: string): Promise<"sent" | "mock"> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new StockError("not_operator");
  if (usesMemoryAuth()) {
    if (!isListedOperator(normalized)) throw new StockError("not_operator");
    const user = { email: normalized, name: operatorName(normalized) };
    sessionStorage.setItem(MOCK_SESSION, normalized);
    clearRecoveryMark(sessionStorage);
    emit({ phase: "operator", user });
    return "mock";
  }
  const client = getSupabase();
  if (!client) throw new StockError("not_ready");
  const { error } = await client.auth.signInWithOtp({
    email: normalized,
    options: { emailRedirectTo: `${window.location.origin}/erp` },
  });
  if (error) throw new StockError("not_operator");
  return "sent";
}

export async function sendPasswordReset(email: string): Promise<"sent" | "mock" | "failed"> {
  if (usesMemoryAuth()) return "mock";
  const client = getSupabase();
  if (!client) throw new StockError("not_ready");
  try {
    return await requestPasswordReset(email, window.location.origin, (normalized, redirectTo) =>
      client.auth.resetPasswordForEmail(normalized, { redirectTo }),
    );
  } catch {
    return "failed";
  }
}

export async function updatePassword(password: string): Promise<void> {
  if (usesMemoryAuth()) {
    await commitPassword(password, async () => ({ error: null }), sessionStorage);
    return;
  }
  const client = getSupabase();
  if (!client) throw new StockError("not_ready");
  await commitPassword(password, (next) => client.auth.updateUser({ password: next }), sessionStorage);
}

export async function signOut(): Promise<void> {
  clearRecoveryMark(sessionStorage);
  if (usesMemoryAuth()) {
    sessionStorage.removeItem(MOCK_SESSION);
    emit({ phase: "anonymous" });
    return;
  }
  const client = getSupabase();
  if (client) await client.auth.signOut();
  emit({ phase: "anonymous" });
}

export function captureAuthRedirect(): () => void {
  return watchSession(() => undefined);
}

export function watchSession(cb: (snapshot: SessionSnapshot) => void): () => void {
  absorbRecovery(sessionStorage, window.location.href);
  if (usesMemoryAuth()) {
    cb(memorySnapshot());
    listeners.add(cb);
    return () => listeners.delete(cb);
  }
  const client = getSupabase();
  if (!client) {
    cb({ phase: "anonymous" });
    return () => undefined;
  }
  let stop = false;
  const publish = async (event: string | null, session: { user?: unknown } | null) => {
    if (stop) return;
    if (event === "PASSWORD_RECOVERY") markRecovery(sessionStorage);
    const phase = sessionDecision({
      event,
      hasSession: Boolean(session),
      recoveryMarked: recoveryMarked(sessionStorage),
    });
    if (phase !== "operator") {
      cb(snapshotFor(phase, null));
      return;
    }
    try {
      const user = await assertOperator();
      if (stop || recoveryMarked(sessionStorage)) {
        if (!stop) cb({ phase: "recovery" });
        return;
      }
      cb({ phase: "operator", user });
    } catch {
      if (!stop) cb({ phase: "anonymous" });
    }
  };
  const { data: sub } = client.auth.onAuthStateChange((event, session) => {
    void publish(event, session);
  });
  void client.auth.getSession().then(({ data }) => publish(null, data.session));
  return () => {
    stop = true;
    sub.subscription.unsubscribe();
  };
}

export function authMessage(error: unknown): string {
  if (error instanceof StockError && error.code === "not_ready") {
    return "O Supabase ainda não tem a função de acesso. Aplique supabase/erp_stock.sql.";
  }
  if (error instanceof StockError && error.code === "not_operator") {
    return "Este e-mail não está autorizado, ou a senha não confere.";
  }
  return "Não foi possível entrar.";
}
