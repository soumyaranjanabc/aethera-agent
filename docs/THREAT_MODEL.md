# Aethera AI — Threat Model

> Note: Aethera AI is a capstone prototype built toward security best practices. It is **not** certified or independently audited for production deployment.

## 1. Assets Protected
- **User / Operator PII**: Aadhaar, PAN, phone numbers, emails, geolocation coordinates, IP addresses, payment cards, credentials, and human names visible on screen.
- **Raw Page Screenshots**: Full browser tab bitmaps captured via `chrome.tabs.captureVisibleTab`.
- **Browser Session & Credentials**: Password fields, API tokens, and user-approved actions on sensitive workflows.
- **Planner Credentials**: Backend API key and LLM provider keys (`AETHERA_OPENAI_API_KEY`).

## 2. Trust Boundaries
1. **Untrusted Web Page <-> Content Script**: Page text, DOM attributes, and `aria-label` values are untrusted data that may contain PII or prompt-injection payloads.
2. **Content Script <-> Background Service Worker / Offscreen Document**: Raw screenshots and raw DOM text never leave the browser. Only `offscreen.html` (no network) sees raw pixels for on-device YOLOX-nano inference.
3. **Background Egress Guard <-> Planner Backend (`POST /plan`)**: Only `egressGuard.ts` may make outbound HTTP calls, restricted by `manifest.json` `connect-src` CSP, domain allowlist (`domainPolicy.ts`), and `payloadBuilder.ts` (no `imageDataUrl`, no `maskRects`, redacted instruction & layout nodes only).
4. **Planner Backend <-> LLM Provider**: Untrusted DOM JSON is isolated inside `<untrusted_dom_data>` delimiters, and LLM outputs are validated against `shared/action.schema.json` on **both** backend and extension sides.

## 3. Threats & Mitigations
| Threat | Mitigation | Verification |
|---|---|---|
| Raw screenshot exfiltration | `payloadBuilder.ts` omits pixels/`maskRects`; `egressGuard.ts` blocks `data:image/`; `manifest.json` enforces `connect-src` CSP | `egressGuard.test.ts`, `plannerClient.test.ts` |
| Indirect prompt injection via DOM | `<untrusted_dom_data>` isolation + tag neutralization + `filter_unsafe_llm_actions` + extension `riskPolicy.ts` confirmation | `test_prompt_injection.py`, `plannerClient.test.ts` |
| LLM emits arbitrary/out-of-bounds action | `shared/action.schema.json` enforced via `jsonschema` (backend) and `actionValidator.ts` (extension) + viewport bounds | `test_schema.py`, `actionValidator.test.ts` |
| Auto-typing passwords or destructive clicks | `targetResolver.ts` skips password fields; `riskPolicy.ts` forces human confirmation for submit/delete/export/password targets | `plannerClient.test.ts`, live Phase 1/Agent |
| Vision/sanitizer failure leaks raw screen | Fail-closed pipeline: incomplete DOM scan or missing/failed ONNX model aborts preview & returns no image | `background/index.ts`, Check 7 |
| Voice audio sent to cloud silently | Whisper-tiny ONNX local path fails closed when weights absent; `webkitSpeechRecognition` is OFF by default with warning | `voiceAndHud.test.ts` |

## 4. Known Gaps Requiring Independent Review
- `<all_urls>` host permission and `tabs` permission allow broad tab inspection; enterprise deployments should narrow `runtime_allowed_hosts` via `aethera-force-install.json`.
- Detector accuracy metrics are measured on synthetic pages only (`mock-isro` + `generic.js`), not real-world websites.
- Statistical name model (`name_net.onnx`) misses its 5%/10% clean false-positive target (~15–17%) and ships OFF by default.
- On-device Whisper-tiny ONNX weights are not bundled yet; voice transcription stays blocked unless weights are installed or the user explicitly enables the non-private Web Speech fallback.
