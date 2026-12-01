/**
 * Playwright E2E test with unpacked Chrome extension loaded against mock-isro.
 * Requires Playwright + Chromium installed locally (npm i -D playwright).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extDist = path.join(root, "extension/dist");
const mockDir = path.join(root, "mock-isro");

const MIME = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

function startMockServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      const filePath = path.join(mockDir, urlPath === "/" ? "index.html" : urlPath);
      if (!filePath.startsWith(mockDir) || !fs.existsSync(filePath)) {
        res.writeHead(404).end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function main() {
  const { chromium } = await import("playwright");
  const { server, port } = await startMockServer();
  const userDataDir = fs.mkdtempSync(path.join(root, ".tmp-pw-"));

  try {
    const context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        `--disable-extensions-except=${extDist}`,
        `--load-extension=${extDist}`,
      ],
    });

    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker");
    const extId = new URL(sw.url()).host;

    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/index.html`);

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

    await panel.getByPlaceholder("e.g. open telemetry then search bus").fill("open telemetry then search bus");
    await panel.getByRole("button", { name: "Run" }).click();
    await panel.waitForTimeout(1500);

    const logText = await panel.locator("pre").last().innerText();
    if (!logText.includes("TYPE_INTO -> OK")) {
      throw new Error(`Expected TYPE_INTO -> OK in sidepanel log, got:\n${logText}`);
    }
    console.log("E2E PASS: 2-step task executed on mock-isro with unpacked extension.");
    await context.close();
  } finally {
    server.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
