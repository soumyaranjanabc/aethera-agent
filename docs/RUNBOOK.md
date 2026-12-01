# Aethera AI — Operations Runbook

## 1. Local Extension Build & Test
- `cd extension && npm ci`
- `npm run typecheck`
- `npm test`
- `npm run build`
- `node ../tools/ci/check_budgets.mjs`
- Load unpacked extension from `extension/dist/` in `chrome://extensions` (Developer mode).

## 2. Model Distribution (Git-Ignored Weights)
Large `.onnx` binaries live in `ml/models/` and are git-ignored:
- `ml/models/aethera_det.onnx` (fp32 YOLOX-nano, WASM fallback)
- `ml/models/aethera_det_fp16.onnx` (fp16 YOLOX-nano, WebGPU)
- `ml/models/name_net.onnx` (optional Conv1D name detector, OFF by default)

Share models via Google Drive / GitHub Release assets / Git LFS, place them in `ml/models/`, and re-run `npm run build` in `extension/`.

## 3. Running the Planner Backend
1. Create `.venv` (Python 3.11–3.12 recommended for binary wheels) and install `backend/requirements.txt`:
   `pip install -r backend/requirements.txt`
2. Configure environment variables (copy `backend/.env.example` to `backend/.env`, set `AETHERA_API_KEYS` and `AETHERA_PROVIDER=fake|openai|ollama|vllm`).
3. Start server:
   `PYTHONPATH=backend uvicorn app.main:app --host 127.0.0.1 --port 8000`
4. Or run via Docker Compose:
   `cd backend && docker compose up --build`
5. Run backend test suite:
   `pytest backend/tests -v`

## 4. Incident / Fail-Closed Behavior
- **Vision model unavailable**: Extension refuses to output unredacted previews. Operators can either restore `ml/models/*.onnx` and rebuild, or explicitly uncheck YOLOX Vision in the side panel (leaving DOM PII masking active).
- **Backend unreachable / rate-limited**: Extension falls back to the local deterministic rule planner if `fallbackToLocal` is enabled.
- **Suspicious action / prompt injection**: `riskPolicy.ts` prompts the user for explicit approval before executing sensitive actions.
