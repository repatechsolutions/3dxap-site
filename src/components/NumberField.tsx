import { useEffect, useRef, useState } from "react";
import { formatMoneyInput, parseMoneyInput } from "../lib/quotePdf";

type Kind = "decimal" | "money";

export function NumberField({
  value,
  onValue,
  emptyAs = 0,
  min,
  max,
  inputMode = "decimal",
  kind = "decimal",
  className,
  title,
}: {
  value: number;
  onValue: (value: number) => void;
  emptyAs?: number;
  min?: number;
  max?: number;
  inputMode?: "decimal" | "numeric";
  kind?: Kind;
  className?: string;
  title?: string;
}) {
  const focused = useRef(false);
  const [text, setText] = useState(() => display(value, kind));

  useEffect(() => {
    if (focused.current) return;
    setText(display(value, kind));
  }, [value, kind]);

  function commit(raw: string): number {
    const parsed = kind === "money" ? readMoney(raw) : readDecimal(raw);
    const next = clamp(parsed == null ? emptyAs : parsed, min, max);
    onValue(next);
    return next;
  }

  return (
    <input
      type="text"
      inputMode={inputMode}
      autoComplete="off"
      value={text}
      title={title}
      className={className}
      onFocus={(event) => {
        focused.current = true;
        const input = event.currentTarget;
        requestAnimationFrame(() => {
          if (document.activeElement === input) selectAll(input);
        });
      }}
      onChange={(event) => {
        const raw = kind === "money" ? sanitizeMoney(event.target.value) : sanitizeDecimal(event.target.value);
        setText(raw);
        commit(raw);
      }}
      onBlur={(event) => {
        focused.current = false;
        const raw = kind === "money" ? sanitizeMoney(event.currentTarget.value) : sanitizeDecimal(event.currentTarget.value);
        setText(display(commit(raw), kind));
      }}
    />
  );
}

function selectAll(input: HTMLInputElement) {
  input.setSelectionRange(0, input.value.length);
}

function clamp(value: number, min?: number, max?: number): number {
  let next = value;
  if (min != null) next = Math.max(min, next);
  if (max != null) next = Math.min(max, next);
  return next;
}

function display(value: number, kind: Kind): string {
  if (!Number.isFinite(value)) return kind === "money" ? formatMoneyInput(0) : "0";
  if (kind === "money") return formatMoneyInput(value);
  return String(value).replace(".", ",");
}

function readDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "-" || trimmed === "." || trimmed === "," || trimmed === "-." || trimmed === "-,") {
    return null;
  }
  const normalized = trimmed.replace(",", ".");
  if (!/^-?\d*\.?\d*$/.test(normalized)) return null;
  const probe = normalized.endsWith(".") ? normalized.slice(0, -1) : normalized;
  if (probe === "" || probe === "-") return null;
  const n = Number(probe);
  return Number.isFinite(n) ? n : null;
}

function readMoney(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "-" || trimmed === "," || trimmed === "-,") return null;
  const source = trimmed.endsWith(",") ? trimmed.slice(0, -1) : trimmed;
  if (source === "" || source === "-") return null;
  const n = parseMoneyInput(source);
  return Number.isFinite(n) ? n : null;
}

function sanitizeDecimal(raw: string): string {
  const negative = raw.startsWith("-");
  let sep = "";
  let body = "";
  for (const ch of raw.slice(negative ? 1 : 0)) {
    if (ch >= "0" && ch <= "9") {
      body += ch;
      continue;
    }
    if ((ch === "," || ch === ".") && sep === "") {
      sep = ch;
      body += ch;
    }
  }
  const cleaned = stripLeadingZeros(body);
  if (cleaned === "") return negative ? "-" : "";
  return `${negative ? "-" : ""}${cleaned}`;
}

function sanitizeMoney(raw: string): string {
  const negative = raw.startsWith("-");
  let comma = false;
  let body = "";
  for (const ch of raw.slice(negative ? 1 : 0)) {
    if ((ch >= "0" && ch <= "9") || ch === ".") {
      body += ch;
      continue;
    }
    if (ch === "," && !comma) {
      comma = true;
      body += ch;
    }
  }
  const commaAt = body.indexOf(",");
  const head = commaAt === -1 ? body : body.slice(0, commaAt);
  const tail = commaAt === -1 ? "" : body.slice(commaAt);
  const cleanedHead = head.includes(".") ? head : stripLeadingZeros(head);
  const cleaned = `${cleanedHead}${tail}`;
  if (cleaned === "") return negative ? "-" : "";
  return `${negative ? "-" : ""}${cleaned}`;
}

function stripLeadingZeros(text: string): string {
  const sepAt = text.search(/[.,]/);
  const head = sepAt === -1 ? text : text.slice(0, sepAt);
  const tail = sepAt === -1 ? "" : text.slice(sepAt);
  if (head === "") return text;
  return `${head.replace(/^0+(?=\d)/, "")}${tail}`;
}
