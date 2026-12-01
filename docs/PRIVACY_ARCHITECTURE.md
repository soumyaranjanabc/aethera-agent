# Aethera AI — Privacy Architecture

## Core Invariant
**Pixels and unredacted PII never leave the user's machine.**

## On-Device Pipeline
1. **DOM Sanitization (`extension/src/sanitizer/`)**:
   - Deterministic detectors (Verhoeff Aadhaar, Luhn card, PAN, IFSC, phone, email, IP, coordinates, credential patterns) + DOM heuristics (`password`, `autocomplete`, `data-aethera-redact`, opaque `<iframe>`, `<canvas>` blackout).
   - Open shadow DOM is traversed; `<script>` and `<style>` are skipped.
   - Fails closed if `maxVisits` is exceeded (`complete: false`).
   - Optional statistical name model (`name_net.onnx`, OFF by default) runs via two-pass recording on non-interactive text only inside `offscreen.html`.
2. **Visual Perception (`extension/src/vision/`)**:
   - `offscreen.html` runs YOLOX-nano (`aethera_det_fp16.onnx` on WebGPU or `aethera_det.onnx` on WASM) via ONNX Runtime Web 1.31.1 (`numThreads=1`, `proxy=false`, no network access).
   - Class-aware NMS preserves `pii` boxes even when overlapping `input` boxes.
   - Missing or failing vision model fails closed: no preview image is released.
3. **Egress & Planning (`extension/src/background/` + `backend/`)**:
   - `payloadBuilder.ts` redacts the user instruction too, drops `maskRects` and `imageDataUrl`, and produces only `{ instruction, snapshot: { page, viewport, nodes }, history }`.
   - `egressGuard.ts` is the sole outbound HTTP caller, restricted by `manifest.json` `connect-src` CSP and `domainPolicy.ts` origin allowlist.
   - `backend/` logs structured JSON metadata only (`request_id`, `status_code`, `latency_ms`, `node_count`, `action_count`) — request bodies, instructions, DOM text, and keys are never logged.
4. **Local Validation & Execution (`extension/src/content/`)**:
   - Planner JSON is validated against `shared/action.schema.json` and viewport bounds.
   - `riskPolicy.ts` gates `submit`, `delete`, `export`, and password-related actions behind explicit human approval in the side panel.
   - Actions execute locally via synthetic pointer/keyboard/input events.
