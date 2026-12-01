# Aethera AI — Capstone Faculty Pitch & Evidence Summary

## Problem Statement
Cloud browser agents often upload full-page screenshots and raw DOM text to remote LLMs, leaking Aadhaar/PAN numbers, credentials, internal coordinates, and operator PII.

## Architecture ("On-device Visual Perception for Light-weight Browser Agents")
1. **Local DOM + Visual Perception**: Regex/checksum PII detector + shadow-DOM sanitizer + offscreen YOLOX-nano ONNX detector black out sensitive regions locally before anything leaves Chrome.
2. **Minimal Sanitized Egress**: Only redacted layout nodes + coordinates + redacted instruction travel over `egressGuard.ts` to FastAPI `/plan` (cloud OpenAI-compatible or on-prem Ollama/vLLM Llama-3).
3. **Validated Local Execution**: Shared `action.schema.json` enforced on both backend and extension; risky actions require human confirmation; offline rule planner provides fallback.

## Verified Evidence vs. Unverified / Synthetic Scope
| Component | Verified Evidence | Scope / Caveats |
|---|---|---|
| Action synthesizer & shadow DOM | Live in Chrome (`open telemetry then search for bus`) | Mock ISRO dashboard |
| PII engine & DOM sanitizer | 100% recall/precision on 31-span self-written benchmark + 15 DOM leak tests; live preview masked 2 DOM + 2 vision regions | Small self-written test set |
| YOLOX-nano detector (0.90M params) | Synthetic test AP 0.946 (dashboard), 0.901 (generic); PII recall 0.997 / 0.969 | Synthetic Playwright dataset (1,500 imgs); real-world generalization unproven |
| Browser ONNX speed (user MacBook Chrome) | WebGPU fp16: 14.7 ms median forward pass; WASM fp32: 104.1 ms median forward pass | Single-machine forward pass excluding PNG decode; fp16 vs fp32 |
| Name model (`name_net.onnx`, 1.1M) | 0.894 recall, 0.15 clean FP on held-out synthetic fixture | Misses 5%/10% FP target; ships OFF by default |
| Planner backend, Voice, HUD, E2E | Built with unit tests & schema validation | Backend pytest, live LLM, Playwright E2E, and Whisper-tiny weights not yet executed in this environment |

## Honest Positioning
Aethera AI is a privacy-first capstone prototype built toward enterprise security practices (restrictive CSP, single egress module, schema validation, human-in-the-loop confirmation, no logged request bodies). It is **not** production-certified and requires an independent security review before production deployment.
