import { StockError } from "./types";

export const RECOVERY_STORAGE_KEY = "3dxap-erp-recovery";
export const MIN_PASSWORD_LENGTH = 8;

export const recoveryCopy = {
  short: "A senha precisa ter pelo menos 8 caracteres.",
  mismatch: "A confirmação não é igual à senha.",
  saveFailed: "Não foi possível salvar a senha. Peça um novo link.",
  forgotSent: "Se este e-mail puder entrar no ERP, enviamos um link para criar ou trocar a senha.",
  forgotFailed: "Não foi possível enviar o link agora. Tente de novo em alguns minutos.",
  forgotEmail: "Informe o e-mail para receber o link.",
  forgotMock: "Sem Supabase neste ambiente. Nenhum e-mail foi enviado.",
} as const;

export type PasswordIssue = "short" | "mismatch";
export type SessionPhase = "anonymous" | "recovery" | "operator";
export type ForgotResult = "sent" | "mock" | "failed";

export type KeyValue = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type AuthCallResult = {
  error: { message: string } | null;
};

export function passwordIssue(password: string, confirm: string): PasswordIssue | null {
  if (password.length < MIN_PASSWORD_LENGTH) return "short";
  if (password !== confirm) return "mismatch";
  return null;
}

export function passwordIssueMessage(issue: PasswordIssue): string {
  if (issue === "short") return recoveryCopy.short;
  return recoveryCopy.mismatch;
}

export function forgotPasswordMessage(result: ForgotResult): string {
  if (result === "mock") return recoveryCopy.forgotMock;
  if (result === "failed") return recoveryCopy.forgotFailed;
  return recoveryCopy.forgotSent;
}

export function passwordResetRedirect(origin: string): string {
  return `${origin}/erp/nova-senha`;
}

export function locationMarksRecovery(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  const hash = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : "");
  const type = url.searchParams.get("type") ?? hash.get("type");
  return type === "recovery";
}

export function recoveryMarked(storage: KeyValue): boolean {
  return storage.getItem(RECOVERY_STORAGE_KEY) === "1";
}

export function markRecovery(storage: KeyValue): void {
  storage.setItem(RECOVERY_STORAGE_KEY, "1");
}

export function clearRecoveryMark(storage: KeyValue): void {
  storage.removeItem(RECOVERY_STORAGE_KEY);
}

export function absorbRecovery(storage: KeyValue, href: string): boolean {
  if (locationMarksRecovery(href)) markRecovery(storage);
  return recoveryMarked(storage);
}

export function sessionDecision(input: {
  event: string | null;
  hasSession: boolean;
  recoveryMarked: boolean;
}): SessionPhase {
  if (input.event === "PASSWORD_RECOVERY" || input.recoveryMarked) return "recovery";
  if (!input.hasSession) return "anonymous";
  return "operator";
}

export function authRedirect(
  phase: SessionPhase,
  surface: "login" | "shell",
): "/erp/nova-senha" | "/erp/estoque" | "/erp/login" | null {
  if (surface === "login") {
    if (phase === "recovery") return "/erp/nova-senha";
    if (phase === "operator") return "/erp/estoque";
    return null;
  }
  if (phase === "recovery") return "/erp/nova-senha";
  if (phase === "anonymous") return "/erp/login";
  return null;
}

export async function requestPasswordReset(
  email: string,
  origin: string,
  send: (email: string, redirectTo: string) => Promise<AuthCallResult>,
): Promise<"sent" | "failed"> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return "failed";
  const { error } = await send(normalized, passwordResetRedirect(origin));
  if (error) return "failed";
  return "sent";
}

export async function commitPassword(
  password: string,
  update: (password: string) => Promise<AuthCallResult>,
  storage: KeyValue,
): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new StockError("password_rejected");
  const { error } = await update(password);
  if (error) throw new StockError("password_rejected");
  clearRecoveryMark(storage);
}
