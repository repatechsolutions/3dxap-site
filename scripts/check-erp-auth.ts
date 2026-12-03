import {
  absorbRecovery,
  authRedirect,
  clearRecoveryMark,
  commitPassword,
  forgotPasswordMessage,
  locationMarksRecovery,
  markRecovery,
  passwordIssue,
  passwordIssueMessage,
  passwordResetRedirect,
  recoveryCopy,
  recoveryMarked,
  requestPasswordReset,
  sessionDecision,
  type KeyValue,
} from "../src/lib/erp/recovery.ts";
import { StockError } from "../src/lib/erp/types.ts";

let failed = 0;

function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`ok  ${name}`);
    return;
  }
  failed += 1;
  console.error(`FAIL ${name} ${detail}`);
}

function storage(): KeyValue {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

check("senha curta", passwordIssue("1234567", "1234567") === "short");
check("senha de 8", passwordIssue("12345678", "12345678") === null);
check("confirmação diferente", passwordIssue("12345678", "12345679") === "mismatch");
check("curta vence a confirmação", passwordIssue("1234567", "outra") === "short");
check("texto da senha curta", passwordIssueMessage("short") === recoveryCopy.short);
check("texto da confirmação", passwordIssueMessage("mismatch") === recoveryCopy.mismatch);

for (const origin of ["https://www.3dxap.com.br", "https://3dxap.com.br", "http://localhost:5173"]) {
  check(`redirect ${origin}`, passwordResetRedirect(origin) === `${origin}/erp/nova-senha`);
}

const recoveryHash = "https://www.3dxap.com.br/erp#access_token=abc&refresh_token=def&type=recovery";
const loginHash = "https://3dxap.com.br/erp/login#type=recovery";
check("hash no /erp marca recuperação", locationMarksRecovery(recoveryHash));
check("hash no /erp/login marca recuperação", locationMarksRecovery(loginHash));
check("query type=recovery marca", locationMarksRecovery("http://localhost:5173/erp/nova-senha?type=recovery"));
check("link mágico não marca", !locationMarksRecovery("https://www.3dxap.com.br/erp#access_token=abc&type=magiclink"));
check("código PKCE sozinho não marca", !locationMarksRecovery("https://www.3dxap.com.br/erp?code=abc"));

const marked = storage();
check("absorb grava a marca", absorbRecovery(marked, recoveryHash) && recoveryMarked(marked));
const clean = storage();
check("absorb de link mágico não grava", !absorbRecovery(clean, "https://www.3dxap.com.br/erp#type=magiclink"));
markRecovery(clean);
check("marca antiga permanece", absorbRecovery(clean, "https://www.3dxap.com.br/erp") && recoveryMarked(clean));
clearRecoveryMark(clean);
check("limpar a marca", !recoveryMarked(clean));

check(
  "PASSWORD_RECOVERY não é operador",
  sessionDecision({ event: "PASSWORD_RECOVERY", hasSession: true, recoveryMarked: false }) === "recovery",
);
check(
  "INITIAL_SESSION com marca não é operador",
  sessionDecision({ event: "INITIAL_SESSION", hasSession: true, recoveryMarked: true }) === "recovery",
);
check(
  "SIGNED_IN com marca não é operador",
  sessionDecision({ event: "SIGNED_IN", hasSession: true, recoveryMarked: true }) === "recovery",
);
check(
  "SIGNED_IN sem marca é operador",
  sessionDecision({ event: "SIGNED_IN", hasSession: true, recoveryMarked: false }) === "operator",
);
check(
  "sem sessão e sem marca é anônimo",
  sessionDecision({ event: "SIGNED_OUT", hasSession: false, recoveryMarked: false }) === "anonymous",
);
check(
  "marca sem sessão continua recuperação",
  sessionDecision({ event: null, hasSession: false, recoveryMarked: true }) === "recovery",
);

check("login com recuperação vai para nova senha", authRedirect("recovery", "login") === "/erp/nova-senha");
check("shell com recuperação vai para nova senha", authRedirect("recovery", "shell") === "/erp/nova-senha");
check("shell anônimo vai para o login", authRedirect("anonymous", "shell") === "/erp/login");
check("shell operador fica no ERP", authRedirect("operator", "shell") === null);
check("login operador vai ao estoque", authRedirect("operator", "login") === "/erp/estoque");
check("login anônimo fica no formulário", authRedirect("anonymous", "login") === null);

check("mensagem neutra", forgotPasswordMessage("sent") === recoveryCopy.forgotSent);
check("falha não confirma o e-mail", forgotPasswordMessage("failed") === recoveryCopy.forgotFailed);
check("mock não diz que enviou", forgotPasswordMessage("mock") === recoveryCopy.forgotMock);
check("neutra não nega o cadastro", !recoveryCopy.forgotSent.toLowerCase().includes("não encontr"));

let sentTo = "";
const sent = await requestPasswordReset(
  "  Paula@Example.com ",
  "https://www.3dxap.com.br",
  async (email, redirectTo) => {
    sentTo = `${email} -> ${redirectTo}`;
    return { error: null };
  },
);
check(
  "reset envia o redirect da nova senha",
  sent === "sent" && sentTo === "paula@example.com -> https://www.3dxap.com.br/erp/nova-senha",
);

let sendCalls = 0;
const empty = await requestPasswordReset("", "http://localhost:5173", async () => {
  sendCalls += 1;
  return { error: null };
});
check("e-mail vazio não chama o envio", empty === "failed" && sendCalls === 0);

const failedReset = await requestPasswordReset("paula@example.com", "http://localhost:5173", async () => ({
  error: { message: "rate limit" },
}));
check("erro de envio vira falha neutra", failedReset === "failed");

const saved = storage();
markRecovery(saved);
let updated = "";
await commitPassword("12345678", async (password) => {
  updated = password;
  return { error: null };
}, saved);
check("updateUser recebe a senha e libera o ERP", updated === "12345678" && !recoveryMarked(saved));

const kept = storage();
markRecovery(kept);
let rejectedCall = false;
try {
  await commitPassword("12345678", async () => {
    rejectedCall = true;
    return { error: { message: "weak" } };
  }, kept);
  check("erro de update lança", false);
} catch (error) {
  check(
    "erro de update mantém a recuperação",
    rejectedCall && recoveryMarked(kept) && error instanceof StockError && error.code === "password_rejected",
  );
}

const blocked = storage();
markRecovery(blocked);
let shortCall = false;
try {
  await commitPassword("1234567", async () => {
    shortCall = true;
    return { error: null };
  }, blocked);
  check("senha curta lança", false);
} catch (error) {
  check(
    "senha curta não chama updateUser",
    !shortCall && recoveryMarked(blocked) && error instanceof StockError && error.code === "password_rejected",
  );
}

if (failed > 0) {
  console.error(`${failed} falha(s)`);
  process.exit(1);
}
console.log("auth ok");
