#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VERSION="$(tr -d '[:space:]' < "$ROOT_DIR/VERSION")"
PKG_NAME="maquetador-editorial"
ARCH="amd64"
BUILD_ROOT="$ROOT_DIR/build/deb_${PKG_NAME}_${VERSION}_${ARCH}"
DIST_APP="$ROOT_DIR/dist/MaquetadorEditorial"
OUT_DEB="$ROOT_DIR/dist/${PKG_NAME}_${VERSION}_${ARCH}.deb"

if [ ! -d "$DIST_APP" ]; then
  echo "Error: ejecuta primero pyinstaller packaging/maquetador.spec"
  exit 1
fi

rm -rf "$BUILD_ROOT"
mkdir -p "$BUILD_ROOT/DEBIAN" \
         "$BUILD_ROOT/opt/$PKG_NAME" \
         "$BUILD_ROOT/usr/bin" \
         "$BUILD_ROOT/usr/share/applications" \
         "$BUILD_ROOT/usr/share/icons/hicolor/scalable/apps"

cp -a "$DIST_APP/." "$BUILD_ROOT/opt/$PKG_NAME/"

# Si no se empaquetaron binarios en packaging/bin, copiar typst/pandoc del sistema si existen
mkdir -p "$BUILD_ROOT/opt/$PKG_NAME/_internal/bin"
for tool in typst pandoc; do
  if [ ! -f "$BUILD_ROOT/opt/$PKG_NAME/_internal/bin/$tool" ] && command -v "$tool" >/dev/null 2>&1; then
    cp -L "$(command -v "$tool")" "$BUILD_ROOT/opt/$PKG_NAME/_internal/bin/$tool"
    chmod +x "$BUILD_ROOT/opt/$PKG_NAME/_internal/bin/$tool"
  fi
done

cat > "$BUILD_ROOT/usr/bin/$PKG_NAME" <<'EOF'
#!/usr/bin/env bash
exec /opt/maquetador-editorial/MaquetadorEditorial "$@"
EOF
chmod +x "$BUILD_ROOT/usr/bin/$PKG_NAME"

cp "$ROOT_DIR/ui/favicon.svg" "$BUILD_ROOT/usr/share/icons/hicolor/scalable/apps/$PKG_NAME.svg"

cat > "$BUILD_ROOT/usr/share/applications/$PKG_NAME.desktop" <<EOF
[Desktop Entry]
Name=Maquetador Editorial
Comment=Maquetación editorial de novelas a PDF (Typst) y EPUB (Pandoc)
Exec=/usr/bin/$PKG_NAME
Icon=$PKG_NAME
Terminal=false
Type=Application
Categories=Office;Publishing;
EOF

cat > "$BUILD_ROOT/DEBIAN/control" <<EOF
Package: $PKG_NAME
Version: $VERSION
Section: editors
Priority: optional
Architecture: $ARCH
Maintainer: Sandra Rein <noreply@example.com>
Description: Maquetador Editorial de novelas para KDP e imprenta
 Aplicación de escritorio local para maquetar novelas con Typst y Pandoc,
 gestionar revisiones editoriales, insertar ilustraciones y revisar galeradas.
EOF

dpkg-deb --build --root-owner-group "$BUILD_ROOT" "$OUT_DEB"
echo "Paquete generado: $OUT_DEB"
