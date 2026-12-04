import { devices, expect, test, type Page } from "@playwright/test";

const WINDOWS_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const IPHONE = devices["iPhone 13"];
const PIXEL = devices["Pixel 7"];

type ShareWindow = Window & { __shareCalls: number };

async function stubShare(page: Page, outcome: "ok" | "cancel" | "deny" | "boom") {
  await page.addInitScript((mode) => {
    const host = window as ShareWindow;
    host.__shareCalls = 0;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      writable: true,
      value: async () => {
        host.__shareCalls += 1;
        if (mode === "cancel") throw new DOMException("The user aborted a request.", "AbortError");
        if (mode === "deny") throw new DOMException("Permission denied.", "NotAllowedError");
        if (mode === "boom") throw new Error("falha interna");
      },
    });
    Object.defineProperty(navigator, "canShare", {
      configurable: true,
      writable: true,
      value: () => true,
    });
  }, outcome);
}

async function openQuote(page: Page) {
  const elgin: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes(":9109")) elgin.push(request.url());
  });
  await page.route(/supabase\.co/, (route) => route.abort());
  await page.goto("/erp/login");
  await expect(page.getByText("Nada é gravado na nuvem.")).toBeVisible();
  await page.getByLabel("E-mail").fill("pcristinapacheco@gmail.com");
  await page.getByLabel("Senha").fill("local-only");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("mock-banner")).toBeVisible();
  await page.goto("/erp/orcamentos/novo");
  await page.getByPlaceholder("Ex.: Rede Tintou").fill("Rede Tintou");
  await page.getByPlaceholder("Ex.: Tintinhos (Chaveiro)").fill("Chaveiro");
  return elgin;
}

async function shareProbe(page: Page) {
  return page.evaluate(() => {
    const hints = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
    return {
      calls: (window as ShareWindow).__shareCalls ?? 0,
      coarse: window.matchMedia("(pointer: coarse)").matches,
      mobile: hints.userAgentData?.mobile ?? null,
      ua: navigator.userAgent,
    };
  });
}

function watchDownload(page: Page) {
  let name = "";
  page.on("download", (download) => {
    name = download.suggestedFilename();
  });
  return () => name;
}

async function finishPdf(page: Page) {
  const button = page.getByRole("button", { name: "Gerar PDF" });
  await button.click();
  await expect(button).toBeEnabled({ timeout: 90_000 });
  return page.getByRole("status").innerText();
}

test.describe("computador com navigator.share", () => {
  test.use({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    userAgent: WINDOWS_CHROME,
  });

  test("Gerar PDF baixa Orcamento-3DXAP-Rede-Tintou.pdf e não chama share", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "ok");
    const elgin = await openQuote(page);
    const filename = watchDownload(page);
    const status = await finishPdf(page);
    const probe = await shareProbe(page);
    expect(probe.coarse, JSON.stringify(probe)).toBe(false);
    expect(probe.calls, `${status} ${JSON.stringify(probe)}`).toBe(0);
    expect(status).toContain("PDF baixado.");
    expect(filename()).toBe("Orcamento-3DXAP-Rede-Tintou.pdf");
    expect(elgin).toEqual([]);
  });
});

function mobileUse(device: typeof PIXEL) {
  return {
    userAgent: device.userAgent,
    viewport: device.viewport,
    deviceScaleFactor: device.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    locale: "pt-BR" as const,
  };
}

test.describe("Android", () => {
  test.use(mobileUse(PIXEL));

  test("Gerar PDF chama navigator.share", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "ok");
    const elgin = await openQuote(page);
    const status = await finishPdf(page);
    const probe = await shareProbe(page);
    expect(probe.coarse, JSON.stringify(probe)).toBe(true);
    expect(probe.calls, `${status} ${JSON.stringify(probe)}`).toBe(1);
    expect(status).toContain("PDF pronto para compartilhar.");
    expect(elgin).toEqual([]);
  });

  test("cancelar o compartilhar baixa o PDF", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "cancel");
    await openQuote(page);
    const filename = watchDownload(page);
    const status = await finishPdf(page);
    expect(status).toContain("PDF baixado.");
    expect(filename()).toBe("Orcamento-3DXAP-Rede-Tintou.pdf");
  });

  test("falha do compartilhar sem erro grave baixa o PDF", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "deny");
    await openQuote(page);
    const filename = watchDownload(page);
    const status = await finishPdf(page);
    expect(status).toContain("PDF baixado.");
    expect(filename()).toBe("Orcamento-3DXAP-Rede-Tintou.pdf");
  });

  test("erro grave no compartilhar avisa e não baixa", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "boom");
    await openQuote(page);
    const filename = watchDownload(page);
    const status = await finishPdf(page);
    expect(status).toContain("Erro ao gerar PDF: falha interna");
    expect(filename()).toBe("");
  });
});

test.describe("iPhone", () => {
  test.use(mobileUse(IPHONE));

  test("Gerar PDF chama navigator.share", async ({ page }) => {
    test.setTimeout(120_000);
    await stubShare(page, "ok");
    const elgin = await openQuote(page);
    const status = await finishPdf(page);
    const probe = await shareProbe(page);
    expect(probe.coarse, JSON.stringify(probe)).toBe(true);
    expect(/iPhone|iPad|Mobile/.test(probe.ua), JSON.stringify(probe)).toBe(true);
    expect(probe.calls, `${status} ${JSON.stringify(probe)}`).toBe(1);
    expect(status).toContain("PDF pronto para compartilhar.");
    expect(elgin).toEqual([]);
  });
});
