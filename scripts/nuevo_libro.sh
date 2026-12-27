#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Uso: $0 <slug-del-libro>"
  exit 1
fi

SLUG="$1"
BASE="libros/$SLUG"

if [ -d "$BASE" ]; then
  echo "Error: ya existe $BASE"
  exit 1
fi

mkdir -p "$BASE"/{01_original,02_manuscrito/imagenes,03_revisiones,04_maquetacion,05_salida}
cp plantillas/libro.yaml.ejemplo "$BASE/libro.yaml"

cat > "$BASE/ESTADO.md" <<EOF
# Estado — $SLUG

- **Fase actual**: Fase 0 — Alta y ficha técnica
- **Última actualización**: $(date +%d/%m/%Y)

## Checklist de fases
- [x] Carpeta del libro creada
- [ ] Ficha técnica completada (\`libro.yaml\`)
- [ ] Original \`.docx\` guardado en \`01_original/\`
- [ ] Ingesta a Markdown en \`02_manuscrito/\`
- [ ] Revisión editorial (opcional) en \`03_revisiones/\`
- [ ] Maquetación y arte revisados
- [ ] PDF y EPUB compilados en \`05_salida/\`
EOF

cat > "$BASE/CHANGELOG.md" <<EOF
# Changelog — $SLUG

## $(date +%d/%m/%Y)
- Alta inicial del proyecto.
EOF

echo "Libro creado en $BASE"
