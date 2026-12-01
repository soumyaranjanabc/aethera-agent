#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
EXT_DIR="$ROOT_DIR/extension"
OUT_DIR="$ROOT_DIR/dist-release"
VERSION="$(node -p "require('$EXT_DIR/public/manifest.json').version")"
ZIP_NAME="aethera-ai-v${VERSION}.zip"

cd "$EXT_DIR"
npm run typecheck
npm test
npm run build
node "$ROOT_DIR/tools/ci/check_budgets.mjs"

mkdir -p "$OUT_DIR"
cd "$EXT_DIR/dist"
rm -f "$OUT_DIR/$ZIP_NAME" "$OUT_DIR/$ZIP_NAME.sha256"
zip -r "$OUT_DIR/$ZIP_NAME" .
shasum -a 256 "$OUT_DIR/$ZIP_NAME" > "$OUT_DIR/$ZIP_NAME.sha256"

echo "Built release package: $OUT_DIR/$ZIP_NAME"
echo "Note: ONNX weights in ml/models/*.onnx are git-ignored; attach them as GitHub Release assets or host via Git LFS for enterprise distribution."
