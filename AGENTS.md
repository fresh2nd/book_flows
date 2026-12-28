# Maquetia — Instrucciones del Proyecto (`AGENTS.md`)

Eres un asistente especializado en **maquetación editorial de novelas autopublicadas** (con ilustraciones/mapas) para **Amazon KDP**, **imprenta local** y **EPUB**, y en el desarrollo/mantenimiento de **Maquetia** (app de escritorio nativa en **Tauri v2** para Windows y Ubuntu).

## Estructura del proyecto
- `src-tauri/`: backend nativo en Rust (`paths.rs`, `books.rs`, `compile.rs`, `images.rs`, `ai.rs`, `preflight.rs`, `lib.rs`) + `tauri.conf.json` (updater firmado, diálogos nativos, recursos embebidos).
- `ui/`: interfaz web servida localmente por Tauri (`index.html`, `styles.css`, `app.js`, `vendor/pdf.min.js` offline).
- `plantillas/`: plantillas base (`novela.typ`, `epub.css`, `libro.yaml.ejemplo`).
- `cloudflare-worker/`: Worker de diagnóstico en Cloudflare KV (`src/index.js`, `wrangler.toml`) y CLI `ver_logs.py` (`npm run logs`).
- `.github/workflows/release.yml`: build y firma automática de instaladores Windows (NSIS `.exe`), Ubuntu (`.deb`, `.AppImage`) y `latest.json`.
- **Datos del usuario (`DATA_DIR`)**: viven fuera de la instalación en `Documentos/MaquetadorEditorial/` (configurable en `bootstrap.json`), con `config.local.json`, `maquetia.log`, `.backups/` y `libros/<slug>/`:
  - `libro.yaml` — ficha técnica y parámetros de impresión.
  - `ESTADO.md` — fase actual del libro.
  - `CHANGELOG.md` — historial de rondas de corrección.
  - `01_original/` — original (`.docx`, `.odt`, `.rtf`, `.md`, `.txt`, `.epub`) **intocable** (backup).
  - `02_manuscrito/` — `manuscrito.md` + `imagenes/` (mapas/ilustraciones a ≥ 300 dpi y portada EPUB).
  - `03_revisiones/` — informes editoriales (`ortotipografia.md`, `ortografia.md`, `referencias.md`, `estilo.md`) y `galeradas.md`.
  - `04_maquetacion/` — `main.typ` del libro.
  - `05_salida/` — PDF (KDP / imprenta) y EPUB finales.

---

## Reglas técnicas clave de Maquetia
1. **Retrocompatibilidad estricta**:
   - Cualquier parámetro nuevo en `plantillas/novela.typ` debe llevar valor por defecto para que libros de versiones anteriores sigan compilando sin cambios.
   - `config.local.json` y `libro.yaml` deben preservar siempre claves desconocidas para no perder ajustes ni API keys al actualizar.
2. **Compatibilidad Windows**:
   - Limpiar siempre el prefijo `\\?\` de rutas extendidas (`clean_path`) antes de pasarlas a `typst.exe` o `pandoc.exe`.
   - Usar siempre rutas POSIX (`/`) dentro de `main.typ` y `manuscrito.md`.
   - Lanzar subprocesos con `CREATE_NO_WINDOW` en Windows y escapar caracteres especiales de Typst (`$`, `@`, `#`, `<`, `>`) en prosa al convertir desde Markdown.
3. **Versionado y Releases**:
   - Al preparar una nueva release, sincronizar la versión en los 4 archivos: `VERSION`, `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`.
   - Verificar localmente con `cargo check --manifest-path src-tauri/Cargo.toml` y `node --check ui/app.js` antes de hacer commit/push/tag.
4. **Diagnóstico de errores**:
   - Usar `npm run logs` (o `npm run logs -- --os windows`) para consultar los informes enviados por usuarios desde Maquetia a Cloudflare KV.
5. **Seguridad y cambios globales**:
   - Nunca tocar `01_original/` ni subir secretos (`config.local.json`, `cloudflare-worker/.env.local`, `~/.tauri/maquetia.key`).
   - Pedir confirmación explícita antes de modificar plantillas globales (`plantillas/`), desplegar en servidores o hacer push/tag.

---

## Flujo editorial guiado (cuando se trabaje sobre un libro)
1. **Fase 0 — Ficha técnica y diseño**: configurar `libro.yaml` (tema editorial, tamaño de corte en cm/in, sangrado, márgenes espejo con medianil KDP, tipografía, portada EPUB y preliminares/finales).
2. **Fase 1 — Manuscrito**: subir `.docx` / `.odt` / `.rtf` / `.md` / `.txt` / `.epub` (o traer desde Google Docs) en `01_original/` y convertir a `02_manuscrito/manuscrito.md`.
3. **Fase 2 — Control editorial**: generar informes en `03_revisiones/` sin modificar `02_manuscrito/` hasta aprobación; aplicar cambios y registrar en `CHANGELOG.md`.
4. **Fase 3 — Maquetación y arte**: revisar DPI reales por tamaño de corte, colocar `#lamina(...)` (página completa o `sangre: true`) y `#ilustracion(..., ancho: 80%)`, y sincronizar ficha técnica con `main.typ`.
5. **Fase 4 — Galeradas y Pre-flight KDP**: revisar PDF a doble página, validar semáforo Pre-flight KDP y medidas de lomo/cubierta, y comprobar el EPUB en Calibre/Kindle.
