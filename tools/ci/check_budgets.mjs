#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dist = path.join(root, "extension/dist");

function dirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    total += e.isDirectory() ? dirSizeBytes(full) : fs.statSync(full).size;
  }
  return total;
}

function fileKB(rel) {
  const p = path.join(dist, rel);
  if (!fs.existsSync(p)) throw new Error(`Missing build artifact: ${p}`);
  return Math.round((fs.statSync(p).size / 1024) * 10) / 10;
}

const checks = [
  ["background.js", fileKB("background.js"), 150],
  ["content.js", fileKB("content.js"), 150],
  ["sidepanel.js", fileKB("sidepanel.js"), 300],
  ["offscreen.js", fileKB("offscreen.js"), 100],
];

let failed = false;
for (const [name, actualKB, maxKB] of checks) {
  const ok = actualKB <= maxKB;
  console.log(`${ok ? "OK" : "FAIL"} ${name}: ${actualKB} KB (budget <= ${maxKB} KB)`);
  if (!ok) failed = true;
}

const ortMB = Math.round((dirSizeBytes(path.join(dist, "ort")) / (1024 * 1024)) * 100) / 100;
const ortBudgetMB = 30;
const ortOk = ortMB <= ortBudgetMB;
console.log(`${ortOk ? "OK" : "FAIL"} dist/ort: ${ortMB} MB (budget <= ${ortBudgetMB} MB)`);
if (!ortOk) failed = true;

const manifest = JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8"));
const csp = manifest?.content_security_policy?.extension_pages ?? "";
if (!csp.includes("connect-src 'self'")) {
  console.error("FAIL manifest.json missing restrictive connect-src CSP");
  failed = true;
} else {
  console.log("OK manifest.json connect-src CSP present");
}

if (failed) process.exit(1);
