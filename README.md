# Maquetia — Tu taller de libros

Aplicación de escritorio nativa (**Tauri v2**, Windows y Ubuntu) para maquetar novelas autopublicadas con mapas e ilustraciones listas para **Amazon KDP**, **imprenta local** y **EPUB**, generando **PDF impreso** (`Typst`) y **EPUB** (`Pandoc`) sin instalar dependencias externas.

---

## 1. Descarga e instalación (usuarios finales)

Descarga el instalador de la última versión en **[GitHub Releases](https://github.com/fresh2nd/book_flows/releases)**:

- **Windows**: `Maquetia_X.Y.Z_x64-setup.exe` (incluye `typst.exe`, `pandoc.exe` y fuentes *EB Garamond*; no requiere permisos de administrador).
- **Ubuntu / Debian**: `Maquetia_X.Y.Z_amd64.deb` o `.AppImage`.

### Actualizaciones automáticas y seguridad de datos
- **Tus libros, imágenes y API keys nunca se borran al actualizar**: viven en `Documentos/MaquetadorEditorial/` (o la carpeta que elijas en *Archivos y ajustes*, p. ej. Google Drive / OneDrive), completamente separados de la instalación.
- Antes de aplicar una actualización (firmada criptográficamente con `tauri-plugin-updater`), Maquetia guarda una copia de seguridad automática en `.backups/`.

---

## 2. Flujo de trabajo en Maquetia

1. **00 · Ficha técnica y diseño**: metadatos, **4 temas editoriales en 1 clic** (*Novela Clásica*, *Fantasía / Histórica*, *Contemporánea*, *Thriller / Ágil*), tamaño de corte KDP/imprenta (cm e in), sangrado (*bleed*) real, márgenes espejo con **asistente de medianil KDP**, tipografía, estilo de capítulos, separadores de escena, cabeceras, **portada EPUB** y páginas preliminares/finales (créditos/ISBN, dedicatoria, epígrafe, agradecimientos, biografía).
2. **01 · Manuscrito**: arrastra tu novela en **`.docx`, `.odt`, `.rtf`, `.md`, `.txt` o `.epub`** (importación automática en 1 paso) o pega el enlace de **Google Docs** para traerla en 1 clic. El original queda intacto en `01_original/`.
3. **02 · Revisión editorial (IA)**: revisiones de *Ortotipografía*, *Ortografía*, *Referencias y nombres* y *Estilo* mediante tu API key local de **Gemini** (gratuita) o **Claude**, con aprobación individual y aplicación por lotes en `02_manuscrito/manuscrito.md`.
4. **03 · Maquetación**: índice visual del libro (preliminares, capítulos e imágenes), galería con **DPI reales** para el tamaño de corte elegido, subida por selector / *drag & drop* / `Ctrl+V`, **vista previa del PDF** integrada y pestaña *Editor avanzado* (`main.typ`) con barra rápida.
5. **04 · Galeradas PDF / EPUB y KDP**: visor a doble página offline (`PDF.js`), navegación con `←` / `→` y salto a página, botón **+ Imagen** (inserta láminas a página completa, **a sangre completa** o ilustraciones en bloque y sincroniza con EPUB), **Notas de galeradas**, pestaña **Pre-flight KDP** con **calculadora de lomo y cubierta**, y exportación nativa (**Exportar PDF…**, **Exportar EPUB…**, **Abrir PDF**).

### Atajos de teclado
- `Ctrl+S` — Guardar cambios en la fase activa.
- `Ctrl+G` — Generar / Actualizar PDF y EPUB.
- `Ctrl+N` — Nuevo libro.
- `←` / `→` y `Ctrl++` / `Ctrl+-` — Navegar y hacer zoom en Galeradas.

---

## 3. Estructura del repositorio

```text
book_flows/
├── src-tauri/                # Backend nativo en Rust (Tauri v2)
│   ├── tauri.conf.json       # Configuración de ventana, bundle y updater firmado
│   ├── icons/                # Iconos nativos (.ico, .png, .icns)
│   └── src/
│       ├── lib.rs            # Comandos invoke y telemetría de errores
│       ├── paths.rs          # DATA_DIR, bootstrap.json, sync plantillas, backups
│       ├── books.rs          # Libros, libro.yaml, sync main.typ, estructura, galeradas
│       ├── compile.rs        # Typst + Pandoc embebidos, multiformato y Google Docs
│       ├── images.rs         # Subida, sanitización Windows, DPI reales, inserción
│       ├── ai.rs             # config.local.json, Gemini/Claude API y revisiones
│       └── preflight.rs      # Conteo real de páginas PDF, semáforo KDP y cubierta
├── ui/                       # Interfaz HTML/CSS/JS + vendor/pdf.min.js (offline)
├── plantillas/
│   ├── novela.typ            # Plantilla Typst retrocompatible (bleed, estilos, #lamina, #ilustracion)
│   ├── epub.css              # Estilos limpios para Kindle / Kobo
│   └── libro.yaml.ejemplo    # Ficha técnica base
├── cloudflare-worker/        # Worker + KV (MAQUETIA_LOGS) y CLI para ver informes de error
├── .github/workflows/        # release.yml (builds firmados Windows + Ubuntu con tauri-action)
├── VERSION                   # Versión actual
├── AGENTS.md                 # Instrucciones y reglas para el asistente IA
└── README.md                 # Esta guía
```

---

## 4. Desarrollo local y diagnóstico

### Compilar o probar en local (Ubuntu / Windows)
Requisitos: Rust (`cargo`), Node.js 20+, `typst` y `pandoc` en `PATH` (en Ubuntu también `libwebkit2gtk-4.1-dev` y `libgtk-3-dev`).

```bash
npm install
npx tauri dev        # Abrir Maquetia en modo desarrollo
npx tauri build      # Generar instalador local (.deb / .AppImage / .exe)
```

### Consultar informes de error (Cloudflare KV)
Cuando un usuario pulsa **Enviar informe de error** en Maquetia, el error técnico (sin contenido del libro) se guarda en Cloudflare KV (`maquetia-logs.visparra.workers.dev`). Para ver los últimos informes desde este repositorio:

```bash
npm run logs                     # Últimos 10 informes
npm run logs -- --os windows     # Filtrar por Windows
npm run logs -- -n 25            # Últimos 25
```

### Publicar una nueva versión
1. Actualizar la versión en `VERSION`, `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`.
2. Hacer commit, push a `main` y subir el tag `vX.Y.Z`:
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z" && git push origin vX.Y.Z
   ```
3. GitHub Actions compila, firma con `TAURI_SIGNING_PRIVATE_KEY` y publica `.exe`, `.deb`, `.AppImage` y `latest.json` en Releases.
