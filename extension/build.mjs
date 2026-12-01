// import { build, context } from "esbuild";
// import { cpSync, rmSync, mkdirSync } from "node:fs";

// const watch = process.argv.includes("--watch");

// rmSync("dist", { recursive: true, force: true });
// mkdirSync("dist", { recursive: true });
// cpSync("public", "dist", { recursive: true });

// const common = {
//   bundle: true,
//   sourcemap: true,
//   target: "chrome114",
//   logLevel: "info",
//   jsx: "automatic",
//   minify: !watch,
//   outdir: "dist",
//   define: {
//     "process.env.NODE_ENV": JSON.stringify(watch ? "development" : "production"),
//   },
// };

// // Background = ES module (manifest sets "type": "module").
// // Content script + side panel = IIFE (content scripts cannot be ES modules).
// const targets = [
//   { entryPoints: { background: "src/background/index.ts" }, format: "esm" },
//   { entryPoints: { content: "src/content/index.ts" }, format: "iife" },
//   { entryPoints: { sidepanel: "src/sidepanel/main.tsx" }, format: "iife" },
// ];

// if (watch) {
//   for (const t of targets) {
//     const ctx = await context({ ...common, ...t });
//     await ctx.watch();
//   }
//   console.log("Watching for changes... (click reload in chrome://extensions after rebuilds)");
// } else {
//   await Promise.all(targets.map((t) => build({ ...common, ...t })));
//   console.log("Build complete -> dist/");
// }




import { build, context } from "esbuild";
import { cpSync, rmSync, mkdirSync, existsSync, readdirSync } from "node:fs";

const watch = process.argv.includes("--watch");

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("public", "dist", { recursive: true });

// ONNX Runtime Web: only the files Chrome actually loads (ort.webgpu.min.js + asyncify.mjs/.wasm)
const ortSrc = "node_modules/onnxruntime-web/dist";
const ortNeeded = [
  "ort.webgpu.min.js",
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
];
mkdirSync("dist/ort", { recursive: true });
if (existsSync(ortSrc)) {
  for (const f of ortNeeded) {
    if (existsSync(`${ortSrc}/${f}`)) cpSync(`${ortSrc}/${f}`, `dist/ort/${f}`);
    else console.warn(`WARNING: missing ORT asset ${ortSrc}/${f}`);
  }
}
if (!existsSync("dist/ort/ort.webgpu.min.js")) {
  console.warn("WARNING: ort.webgpu.min.js not found. Run: npm install -D onnxruntime-web");
}

// Models are git-ignored (shared via Drive). A missing model makes vision fail closed.
mkdirSync("dist/models", { recursive: true });
for (const m of ["aethera_det.onnx", "aethera_det_fp16.onnx", "name_net.onnx"]) {
  const p = `../ml/models/${m}`;
  if (existsSync(p)) cpSync(p, `dist/models/${m}`);
  else console.warn(`WARNING: ${p} is missing; that model will fail closed if enabled`);
}

const common = {
  bundle: true,
  sourcemap: true,
  target: "chrome116",
  logLevel: "info",
  jsx: "automatic",
  minify: !watch,
  outdir: "dist",
  define: {
    "process.env.NODE_ENV": JSON.stringify(watch ? "development" : "production"),
  },
};

// Background = ES module (manifest sets "type": "module").
// Content script, side panel and offscreen document = IIFE.
const targets = [
  { entryPoints: { background: "src/background/index.ts" }, format: "esm" },
  { entryPoints: { content: "src/content/index.ts" }, format: "iife" },
  { entryPoints: { sidepanel: "src/sidepanel/main.tsx" }, format: "iife" },
  { entryPoints: { offscreen: "src/vision/offscreen.ts" }, format: "iife" },
];

if (watch) {
  for (const t of targets) {
    const ctx = await context({ ...common, ...t });
    await ctx.watch();
  }
  console.log("Watching for changes... (click reload in chrome://extensions after rebuilds)");
} else {
  await Promise.all(targets.map((t) => build({ ...common, ...t })));
  console.log("Build complete -> dist/");
}