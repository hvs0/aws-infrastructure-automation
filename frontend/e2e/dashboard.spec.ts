import { test, expect, type Page, type Request, type Response } from "@playwright/test";

// The live inventory API. Overridable so the suite can point at another stack.
const API_URL = (process.env.API_URL ?? "https://ftro3n42237manjcpfz5k6lgxy0ollqs.lambda-url.ap-southeast-1.on.aws").replace(/\/$/, "");
const INVENTORY_URL = `${API_URL}/inventory`;

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "e2e/screenshots";
const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

const PAGES = [
  { path: "/", slug: "overview", nav: "Overview" },
  { path: "/inventory", slug: "inventory", nav: "Inventory" },
  { path: "/architecture", slug: "architecture", nav: "Architecture" },
  { path: "/terraform", slug: "terraform", nav: "Terraform status" },
] as const;

const TYPE_LABELS: Record<string, string> = {
  vpc: "VPCs",
  subnet: "Subnets",
  ec2: "EC2 instances",
  "security-group": "Security groups",
  ecr: "ECR repositories",
  lambda: "Lambda functions",
  "http-api": "HTTP APIs",
};

interface ApiResource {
  type: string;
  id: string;
  name: string;
  detail: string;
  state: string;
  managedByTerraform: boolean | null;
  vpcId?: string;
  subnetId?: string;
}

interface ApiInventory {
  counts: Record<string, number>;
  terraform: { managed: number; unmanaged: number; unknown: number; coverage: number };
  resources: ApiResource[];
  region: string;
  projectTag: string;
}

// Fetched from Node, not the browser, so the expected values never depend on the page under test.
let api: ApiInventory;

test.beforeAll(async ({ request }) => {
  const res = await request.get(INVENTORY_URL);
  expect(res.status(), "GET /inventory must return 200").toBe(200);
  api = (await res.json()) as ApiInventory;
});

function observe(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failures: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("requestfailed", (req: Request) => failures.push(`${req.method()} ${req.url()} ${req.failure()?.errorText ?? ""}`));
  page.on("response", (res: Response) => {
    if (res.status() >= 400) failures.push(`HTTP ${res.status()} ${res.request().method()} ${res.url()}`);
  });
  return { consoleErrors, pageErrors, failures };
}

function countInventoryRequests(page: Page) {
  let hits = 0;
  page.on("request", (req) => {
    if (req.url() === INVENTORY_URL) hits += 1;
  });
  return () => hits;
}

// Waits until the app has left its loading state and rendered data or an error.
async function waitForSettled(page: Page) {
  await expect(page.locator('[role="status"]')).toHaveCount(0);
}

function cardValue(page: Page, label: RegExp) {
  return page
    .locator(".card", { has: page.locator(".card-label", { hasText: label }) })
    .locator(".card-value");
}

// The resource table is the one with an "ID" column. The storage, IAM and log tables do not have one.
function tableRows(page: Page) {
  return page
    .locator("table", { has: page.getByRole("columnheader", { name: "ID", exact: true }) })
    .locator("tbody tr");
}

function matchesSearch(r: ApiResource, q: string) {
  return `${r.name} ${r.id} ${r.detail}`.toLowerCase().includes(q.trim().toLowerCase());
}

test.describe("Overview", () => {
  test("total and per-type counts match GET /inventory", async ({ page }) => {
    await page.goto("/");
    await waitForSettled(page);

    const total = Object.values(api.counts).reduce((a, b) => a + b, 0);
    await expect(cardValue(page, /^Total resources$/)).toHaveText(String(total));

    for (const [type, count] of Object.entries(api.counts)) {
      const bar = page
        .locator('ul[aria-label="Resource counts by type"] li')
        .filter({ has: page.locator(".bar-label", { hasText: new RegExp(`^${TYPE_LABELS[type] ?? type}$`) }) })
        .locator(".bar-value");
      await expect(bar, `bar for ${type}`).toHaveText(String(count));
    }
  });

  test("terraform cards match GET /inventory", async ({ page }) => {
    await page.goto("/");
    await waitForSettled(page);
    await expect(cardValue(page, /^Terraform-managed$/)).toHaveText(String(api.terraform.managed));
    await expect(cardValue(page, /^Not Terraform-managed$/)).toHaveText(String(api.terraform.unmanaged));
    await expect(cardValue(page, /^Terraform coverage$/)).toHaveText(`${Math.round(api.terraform.coverage * 100)}%`);
  });
});

test.describe("Inventory filters", () => {
  test("type filter ec2 shows only EC2 rows", async ({ page }) => {
    await page.goto("/inventory");
    await waitForSettled(page);
    await page.locator(".filters select").first().selectOption("ec2");

    const expected = api.resources.filter((r) => r.type === "ec2").length;
    await expect(tableRows(page)).toHaveCount(expected);
    for (const cell of await tableRows(page).locator("td:first-child").allTextContents()) {
      expect(cell).toBe("ec2");
    }
  });

  test("Terraform filter: managed and not managed", async ({ page }) => {
    await page.goto("/inventory");
    await waitForSettled(page);
    const mgmt = page.locator(".filters select").nth(1);

    await mgmt.selectOption("managed");
    await expect(tableRows(page)).toHaveCount(api.terraform.managed);
    await expect(tableRows(page).locator("td:last-child .pill.ok")).toHaveCount(api.terraform.managed);

    await mgmt.selectOption("unmanaged");
    await expect(tableRows(page)).toHaveCount(api.terraform.unmanaged);
    await expect(tableRows(page).locator("td:last-child .pill.warn")).toHaveCount(api.terraform.unmanaged);
  });

  test("search matches a live resource", async ({ page }) => {
    const needle = api.resources.find((r) => r.type === "vpc")!.name;
    await page.goto("/inventory");
    await waitForSettled(page);
    await page.locator('.filters input[type="search"]').fill(needle);

    const expected = api.resources.filter((r) => matchesSearch(r, needle)).length;
    expect(expected).toBeGreaterThan(0);
    await expect(tableRows(page)).toHaveCount(expected);
    await expect(page.getByText(`Showing ${expected} of ${api.resources.length} resources`)).toBeVisible();
  });

  test("search with no match shows the empty message", async ({ page }) => {
    await page.goto("/inventory");
    await waitForSettled(page);
    await page.locator('.filters input[type="search"]').fill("zz-no-such-resource-0000");

    await expect(page.getByText("No resources match these filters.")).toBeVisible();
    await expect(tableRows(page)).toHaveCount(0);
  });

  test("Clear resets type, Terraform and search", async ({ page }) => {
    await page.goto("/inventory");
    await waitForSettled(page);
    const [typeSel, mgmtSel] = [page.locator(".filters select").nth(0), page.locator(".filters select").nth(1)];
    const search = page.locator('.filters input[type="search"]');

    await typeSel.selectOption("ec2");
    await mgmtSel.selectOption("managed");
    await search.fill("orders");
    await expect(tableRows(page)).not.toHaveCount(api.resources.length);

    await page.getByRole("button", { name: "Clear" }).click();

    await expect(typeSel).toHaveValue("all");
    await expect(mgmtSel).toHaveValue("all");
    await expect(search).toHaveValue("");
    await expect(tableRows(page)).toHaveCount(api.resources.length);
    await expect(page.getByText(`Showing ${api.resources.length} of ${api.resources.length} resources`)).toBeVisible();
  });
});

test.describe("Architecture", () => {
  test("SVG diagram renders and includes each VPC name from the API", async ({ page }) => {
    await page.goto("/architecture");
    await waitForSettled(page);
    const svg = page.getByRole("img", { name: "AWS network architecture diagram" });
    await expect(svg).toBeVisible();
    await expect(svg.locator("rect.vpc-box")).toHaveCount(api.counts.vpc);
    for (const vpc of api.resources.filter((r) => r.type === "vpc")) {
      await expect(svg).toContainText(vpc.name);
    }
  });
});

test.describe("Terraform status", () => {
  test("managed and unmanaged counts match GET /inventory", async ({ page }) => {
    await page.goto("/terraform");
    await waitForSettled(page);

    const managed = api.resources.filter((r) => r.managedByTerraform === true).length;
    const unmanaged = api.resources.filter((r) => r.managedByTerraform === false).length;
    const untagged = api.resources.filter((r) => r.managedByTerraform === null).length;
    expect(managed).toBe(api.terraform.managed);
    expect(unmanaged).toBe(api.terraform.unmanaged);
    expect(untagged).toBe(api.terraform.unknown);

    await expect(cardValue(page, /^Managed by Terraform$/)).toHaveText(String(api.terraform.managed));
    await expect(cardValue(page, /^Not managed \(drift risk\)$/)).toHaveText(String(api.terraform.unmanaged));
    await expect(cardValue(page, /^Type not checked for tags$/)).toHaveText(String(api.terraform.unknown));
    await expect(page.locator(".list li")).toHaveCount(api.terraform.unmanaged);
  });

  test("coverage on the page equals API terraform.coverage", async ({ page }) => {
    await page.goto("/terraform");
    await waitForSettled(page);
    const expectedPct = `${Math.round(api.terraform.coverage * 100)}%`;
    await expect(cardValue(page, /^Coverage of taggable resources$/)).toHaveText(expectedPct);
    await expect(page.getByRole("meter", { name: "Terraform coverage" })).toHaveAttribute(
      "aria-valuenow",
      String(Math.round(api.terraform.coverage * 100)),
    );
  });
});

test.describe("Deep links and navigation", () => {
  for (const p of PAGES) {
    test(`direct load of ${p.path} returns 200 and activates its tab`, async ({ page }) => {
      const response = await page.goto(p.path);
      expect(response?.status(), `status for ${p.path}`).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: "AWS Infrastructure Dashboard" })).toBeVisible();
      await expect(page.getByRole("link", { name: p.nav, exact: true })).toHaveClass(/active/);
    });
  }
});

test.describe("Refresh", () => {
  test("Refresh button issues a new GET /inventory request", async ({ page }) => {
    const hits = countInventoryRequests(page);
    await page.goto("/");
    await waitForSettled(page);
    const before = hits();

    const refresh = page.getByRole("button", { name: "Refresh" });
    await expect(refresh).toBeEnabled();
    await refresh.click();

    await expect.poll(hits).toBeGreaterThan(before);
  });
});

test.describe("Console and network health", () => {
  for (const p of PAGES) {
    test(`no console errors, page errors or failed requests on ${p.path}`, async ({ page }) => {
      const seen = observe(page);
      await page.goto(p.path);
      await waitForSettled(page);
      await page.waitForLoadState("networkidle");
      expect(seen.pageErrors, "uncaught page errors").toEqual([]);
      expect(seen.consoleErrors, "console errors").toEqual([]);
      expect(seen.failures, "failed or 4xx/5xx requests").toEqual([]);
    });
  }
});

test.describe("Responsive at 390px", () => {
  for (const p of PAGES) {
    test(`no horizontal page overflow on ${p.path}`, async ({ page }) => {
      await page.setViewportSize(MOBILE);
      await page.goto(p.path);
      await waitForSettled(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, "scrollWidth minus clientWidth").toBeLessThanOrEqual(0);
    });
  }
});

test.describe("Screenshots", () => {
  for (const p of PAGES) {
    test(`capture desktop and mobile screenshots of ${p.slug}`, async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto(p.path);
      await waitForSettled(page);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/${p.slug}-desktop.png`, fullPage: true });

      await page.setViewportSize(MOBILE);
      await waitForSettled(page);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/${p.slug}-mobile.png`, fullPage: true });
    });
  }
});

test.describe("Unavailable and empty API responses", () => {
  test("HTTP 500 shows the error state with Try again, and Try again retries", async ({ page }) => {
    let failing = true;
    let hits = 0;
    await page.route(
      (url) => url.href === INVENTORY_URL,
      (route) => {
        hits += 1;
        if (failing) {
          return route.fulfill({
            status: 500,
            contentType: "application/json",
            headers: { "Access-Control-Allow-Origin": "*" },
            body: JSON.stringify({ error: "Injected failure for test" }),
          });
        }
        return route.continue();
      },
    );

    await page.goto("/inventory");
    await expect(page.getByRole("heading", { name: "Could not load inventory" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Injected failure for test")).toBeVisible();
    const tryAgain = page.getByRole("button", { name: "Try again" });
    await expect(tryAgain).toBeVisible();

    const before = hits;
    await tryAgain.click();
    await expect.poll(() => hits).toBeGreaterThan(before);
    await expect(page.getByRole("heading", { name: "Could not load inventory" })).toBeVisible();

    failing = false;
    await tryAgain.click();
    await expect(page.getByText(`Showing ${api.resources.length} of ${api.resources.length} resources`)).toBeVisible({
      timeout: 30_000,
    });
  });

  test("empty resources array shows the empty message on Inventory and Overview", async ({ page }) => {
    const empty = {
      region: api.region,
      generatedAt: new Date().toISOString(),
      projectTag: api.projectTag,
      counts: {},
      terraform: { managed: 0, unmanaged: 0, unknown: 0, coverage: 0 },
      resources: [],
    };
    await page.route(
      (url) => url.href === INVENTORY_URL,
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: JSON.stringify(empty),
        }),
    );

    await page.goto("/inventory");
    await expect(page.getByText("No resources to list.")).toBeVisible({ timeout: 30_000 });

    await page.goto("/");
    await expect(page.getByText("No AWS resources were found in this region.")).toBeVisible({ timeout: 30_000 });
  });
});
