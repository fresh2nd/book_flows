#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Uso: $0 <slug-del-libro>"
  exit 1
fi

SLUG="$1"
BASE="libros/$SLUG"
DOCX=$(find "$BASE/01_original" -maxdepth 1 -name "*.docx" | head -n 1 || true)

if [ -z "$DOCX" ]; then
  echo "Error: no se encontró ningún .docx en $BASE/01_original/"
  exit 1
fi

if ! command -v pandoc >/dev/null 2>&1; then
  echo "Error: pandoc no está instalado. Instálalo primero."
  exit 1
fi

pandoc "$DOCX" \
  --from=docx \
  --to=gfm \
  --wrap=none \
  --extract-media="$BASE/02_manuscrito" \
  -o "$BASE/02_manuscrito/manuscrito.md"

if [ -d "$BASE/02_manuscrito/media" ]; then
  mkdir -p "$BASE/02_manuscrito/imagenes"
  mv "$BASE/02_manuscrito/media/"* "$BASE/02_manuscrito/imagenes/" 2>/dev/null || true
  rmdir "$BASE/02_manuscrito/media" 2>/dev/null || true
  sed -i "s|$BASE/02_manuscrito/media/|imagenes/|g" "$BASE/02_manuscrito/manuscrito.md"
fi

echo "Convertido: $DOCX -> $BASE/02_manuscrito/manuscrito.md"
