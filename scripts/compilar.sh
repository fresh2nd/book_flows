#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Uso: $0 <slug-del-libro>"
  exit 1
fi

SLUG="$1"
BASE="libros/$SLUG"
MANUSCRITO="$BASE/02_manuscrito/manuscrito.md"

if [ ! -f "$MANUSCRITO" ]; then
  echo "Error: no existe $MANUSCRITO"
  exit 1
fi

mkdir -p "$BASE/05_salida"

# 1. Compilar EPUB con Pandoc
if command -v pandoc >/dev/null 2>&1; then
  TITULO=$(grep -E '^titulo:' "$BASE/libro.yaml" | sed -E 's/^titulo:[[:space:]]*"?([^"]*)"?[[:space:]]*$/\1/' || true)
  AUTOR=$(grep -E '^autor:' "$BASE/libro.yaml" | sed -E 's/^autor:[[:space:]]*"?([^"]*)"?[[:space:]]*$/\1/' || true)
  IDIOMA=$(grep -E '^idioma:' "$BASE/libro.yaml" | sed -E 's/^idioma:[[:space:]]*"?([^"]*)"?[[:space:]]*$/\1/' || true)
  META_ARGS=()
  [ -n "$TITULO" ] && META_ARGS+=(--metadata "title=$TITULO")
  [ -n "$AUTOR" ] && META_ARGS+=(--metadata "author=$AUTOR")
  [ -n "$IDIOMA" ] && META_ARGS+=(--metadata "lang=$IDIOMA")

  pandoc "$MANUSCRITO" \
    --from=gfm \
    --to=epub3 \
    --css=plantillas/epub.css \
    --toc \
    --toc-depth=1 \
    --resource-path="$BASE/02_manuscrito" \
    "${META_ARGS[@]}" \
    -o "$BASE/05_salida/${SLUG}.epub"
  echo "EPUB generado: $BASE/05_salida/${SLUG}.epub"
else
  echo "Aviso: pandoc no está instalado; se omite EPUB."
fi

# 2. Compilar PDF con Typst (si existe main.typ en 04_maquetacion/)
if command -v typst >/dev/null 2>&1; then
  if [ -f "$BASE/04_maquetacion/main.typ" ]; then
    typst compile --root . "$BASE/04_maquetacion/main.typ" "$BASE/05_salida/${SLUG}.pdf"
    echo "PDF generado: $BASE/05_salida/${SLUG}.pdf"
  else
    echo "Aviso: falta $BASE/04_maquetacion/main.typ para compilar PDF con Typst."
  fi
else
  echo "Aviso: typst no está instalado; se omite PDF."
fi
