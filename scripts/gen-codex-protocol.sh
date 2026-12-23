#!/usr/bin/env bash
set -euo pipefail

CODEX_BIN="${CODEX_BIN:-$(command -v codex || echo "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex")}"

if [ ! -x "$CODEX_BIN" ]; then
  echo "codex binary not found at: $CODEX_BIN" >&2
  exit 1
fi

OUT_DIR="src/engines/codex/protocol"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
"$CODEX_BIN" app-server generate-ts --out "$OUT_DIR"
echo "Generated Codex app-server TypeScript bindings into $OUT_DIR"
