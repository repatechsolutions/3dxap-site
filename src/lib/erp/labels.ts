import { ean13Svg } from "./ean13";

export type LabelSizeId = "100x35" | "100x150" | "40x25" | "50x30";

export type LabelSize = {
  id: LabelSizeId;
  label: string;
  w: number;
  h: number;
  cols: number;
  rows: number;
  caption: string;
  /** Largura fixa do código de barras em mm. Sem isso, ocupa 96% da célula. */
  barsWidthMm?: number;
  /** Altura usada para distribuir as linhas. Padrão: 150 mm (folha inteira). */
  usableHeightMm?: number;
};

/** Um produto na folha, com quantas etiquetas dele devem sair. */
export type LabelEntry = {
  name: string;
  barcode: string;
  copies: number;
};

export const MAX_LABELS_PER_PRINT = 200;

export const LABEL_SIZES: LabelSize[] = [
  {
    id: "100x35",
    label: "4 por etiqueta",
    w: 100,
    h: 35,
    cols: 1,
    rows: 4,
    caption: "Quatro códigos por etiqueta 10×15 da Elgin L42 Pro. Pode misturar produtos.",
    // 117 módulos × 0,375 mm = 3 pontos por módulo a 203 dpi (barras nítidas).
    barsWidthMm: 43.875,
    // A etiqueta tem ~147 mm úteis entre as tarjas; não encostar no fim.
    usableHeightMm: 146,
  },
  {
    id: "100x150",
    label: "100 × 150 mm",
    w: 100,
    h: 150,
    cols: 1,
    rows: 1,
    caption: "Uma etiqueta por folha, no papel 10×15 da Elgin L42 Pro.",
  },
  {
    id: "40x25",
    label: "40 × 25 mm",
    w: 40,
    h: 25,
    cols: 2,
    rows: 5,
    caption: "Grade de 10 etiquetas na folha 100×150 mm.",
  },
  {
    id: "50x30",
    label: "50 × 30 mm",
    w: 50,
    h: 30,
    cols: 2,
    rows: 4,
    caption: "Grade de 8 etiquetas na folha 100×150 mm.",
  },
];

export function labelSize(id: LabelSizeId): LabelSize {
  const found = LABEL_SIZES.find((size) => size.id === id);
  if (!found) return LABEL_SIZES[0];
  return found;
}

export function labelsPerSheet(size: LabelSize): number {
  return size.cols * size.rows;
}

function cleanCopies(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/** Total de etiquetas pedidas, já limitado ao máximo por impressão. */
export function labelTotal(entries: LabelEntry[]): number {
  const total = entries.reduce((sum, entry) => sum + cleanCopies(entry.copies), 0);
  return Math.min(MAX_LABELS_PER_PRINT, total);
}

export function sheetCount(entries: LabelEntry[], size: LabelSize): number {
  return Math.ceil(labelTotal(entries) / labelsPerSheet(size));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

type Cell = { name: string; svg: string };

function cellsFor(entries: LabelEntry[], size: LabelSize): Cell[] {
  const big = size.id === "100x150";
  const cells: Cell[] = [];
  for (const entry of entries) {
    const copies = cleanCopies(entry.copies);
    if (copies === 0) continue;
    const svg = ean13Svg(entry.barcode, {
      module: big || size.barsWidthMm ? 2.2 : 1.35,
      barHeight: big ? 90 : size.barsWidthMm ? 80 : 48,
    });
    for (let i = 0; i < copies; i += 1) {
      if (cells.length >= MAX_LABELS_PER_PRINT) return cells;
      cells.push({ name: entry.name, svg });
    }
  }
  return cells;
}

/**
 * Monta o HTML de impressão. Cada produto ocupa `copies` células seguidas;
 * as células preenchem a folha 100×150 mm e continuam na próxima folha.
 */
export function labelSheetDocument(input: { entries: LabelEntry[]; size: LabelSize }): string {
  const { size } = input;
  const cells = cellsFor(input.entries, size);
  const perPage = labelsPerSheet(size);
  const gapX = (100 - size.cols * size.w) / (size.cols + 1);
  const gapY = ((size.usableHeightMm ?? 150) - size.rows * size.h) / (size.rows + 1);
  const big = size.id === "100x150";
  const row = Boolean(size.barsWidthMm);
  const nameSize = big ? 18 : row ? 11 : 8;
  const brandSize = big ? 14 : row ? 8 : 7;
  const barsStyle = size.barsWidthMm ? `width:${size.barsWidthMm}mm` : "width:96%";
  const pages: string[] = [];
  for (let start = 0; start < cells.length; start += perPage) {
    const html = cells.slice(start, start + perPage).map((cell, i) => {
      const col = i % size.cols;
      const line = Math.floor(i / size.cols);
      const x = gapX + col * (size.w + gapX);
      const y = gapY + line * (size.h + gapY);
      return `<article class="label" style="left:${x}mm;top:${y}mm;width:${size.w}mm;height:${size.h}mm">
          <div class="brand" style="font-size:${brandSize}pt">3DXAP</div>
          <div class="name" style="font-size:${nameSize}pt">${escapeHtml(cell.name)}</div>
          <div class="bars">${cell.svg.replace("<svg ", `<svg style="${barsStyle};height:auto" `)}</div>
        </article>`;
    });
    pages.push(`<section class="sheet">${html.join("")}</section>`);
  }
  const title = input.entries.length === 1 ? `Etiqueta ${input.entries[0].barcode}` : `Etiquetas 3DXAP (${cells.length})`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<style>
  @page { size: 100mm 150mm; margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .sheet { position: relative; width: 100mm; height: 150mm; page-break-after: always; overflow: hidden; }
  .sheet:last-child { page-break-after: auto; }
  .label { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: space-between; padding: 1.5mm; overflow: hidden; }
  .brand { font-family: "Geist Variable", Arial, sans-serif; font-weight: 600; letter-spacing: 0.08em; }
  .name { font-family: "Geist Variable", Arial, sans-serif; font-weight: 600; text-align: center; line-height: 1.15; max-height: 2.3em; overflow: hidden; }
  .bars { width: 100%; display: flex; justify-content: center; }
</style>
</head>
<body>${pages.join("")}</body>
</html>`;
}

/** Mantido para quem imprime um único produto. */
export function labelDocument(input: {
  name: string;
  barcode: string;
  size: LabelSize;
  copies: number;
}): string {
  const copies = Math.max(1, Math.floor(input.copies));
  return labelSheetDocument({
    entries: [{ name: input.name, barcode: input.barcode, copies }],
    size: input.size,
  });
}

function openPrintWindow(html: string): void {
  // Sem "noopener": com ele o navegador devolve null e não dá para escrever na janela.
  const win = window.open("", "_blank");
  if (!win) throw new Error("popup");
  win.document.open();
  win.document.write(html);
  win.document.close();
  window.setTimeout(() => {
    win.focus();
    win.print();
  }, 200);
}

export function printLabelSheet(input: { entries: LabelEntry[]; size: LabelSize }): void {
  openPrintWindow(labelSheetDocument(input));
}

export function printLabels(input: {
  name: string;
  barcode: string;
  size: LabelSize;
  copies: number;
}): void {
  openPrintWindow(labelDocument(input));
}
