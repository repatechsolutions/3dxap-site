import { expect, test, type Locator, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
});

test("calculadora: apagar até vazio e digitar sem o zero voltar", async ({ page }) => {
  await enterErp(page);
  await page.goto("/erp/calculadora");
  await expect(page.getByRole("heading", { name: "A peça" })).toBeVisible();

  const quantidade = page.getByLabel("Quantidade");
  const peso = page.getByLabel("Peso (g)");
  const horas = page.getByLabel("Tempo no fatiador (h)");

  await expect(quantidade).toHaveValue("1");
  await clearAndType(quantidade, "5", "calculadora-quantidade");
  await expect(quantidade).toHaveAttribute("inputmode", "decimal");
  await quantidade.scrollIntoViewIfNeeded();
  await page.screenshot({ path: proofPath("calculadora-quantidade-5.png") });

  await expect(peso).toHaveValue("0");
  await peso.click();
  await expectSelectionCoversValue(peso);
  await peso.press("5");
  await expect(peso).toHaveValue("5");

  await clearAndType(horas, "1,5");
  await horas.blur();
  await expect(horas).toHaveValue("1,5");
  await expect(page.getByRole("cell", { name: /1,5 h/ })).toBeVisible();
});

test("orçamento: apagar a qtd e o desconto e digitar sem o zero voltar", async ({ page }) => {
  await enterErp(page);
  await page.goto("/erp/orcamentos/novo");
  const qtd = page.getByLabel("Qtd");
  const desconto = page.getByLabel("Desc. %");
  const valor = page.getByLabel("Valor unit. (R$)");
  const validade = page.getByLabel("Validade (dias)");

  await expect(qtd).toBeVisible();
  await expect(qtd).toHaveValue("1");
  await clearAndType(qtd, "4", "orcamento-qtd");
  await expect(qtd).toHaveAttribute("inputmode", "numeric");
  await qtd.scrollIntoViewIfNeeded();
  await page.screenshot({ path: proofPath("orcamento-qtd-4.png") });

  await expect(desconto).toHaveValue("0");
  await clearAndType(desconto, "10");

  await valor.click();
  await expectSelectionCoversValue(valor);
  await valor.press("5");
  await expect(valor).toHaveValue("5");
  await valor.fill("12,5");
  await expect(valor).toHaveValue("12,5");
  await valor.blur();
  await expect(valor).toHaveValue("12,50");

  await validade.click();
  await validade.fill("");
  await expect(validade).toHaveValue("");
  await validade.blur();
  await expect(validade).toHaveValue("1");
});

async function enterErp(page: Page) {
  await page.goto("/erp/login");
  await expect(page.getByText("Nada é gravado na nuvem.")).toBeVisible();
  await page.getByLabel("E-mail").fill("pcristinapacheco@gmail.com");
  await page.getByLabel("Senha").fill("local-only");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("mock-banner")).toBeVisible();
}

async function clearAndType(input: Locator, typed: string, shot?: string) {
  await input.click();
  await input.fill("");
  await expect(input).toHaveValue("");
  if (shot) await input.screenshot({ path: proofPath(`${shot}-vazio.png`) });
  await input.pressSequentially(typed);
  await expect(input).toHaveValue(typed);
  if (shot) await input.screenshot({ path: proofPath(`${shot}-digitado.png`) });
}

async function expectSelectionCoversValue(input: Locator) {
  await expect.poll(async () => input.evaluate((el: HTMLInputElement) => {
    return el.selectionStart === 0 && el.selectionEnd === el.value.length && el.value.length > 0;
  })).toBe(true);
}

function proofPath(name: string): string {
  return `e2e/proof/${name}`;
}
