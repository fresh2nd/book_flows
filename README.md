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

1. **00 · Diseño y ficha**: tarjeta de libro con portada EPUB, **8 temas editoriales en 1 clic** (*Romántica Contemporánea*, *Romántica Doble POV*, *Saga / Romantasy*, *Íntimo / Epistolar*, *Novela Clásica*, *Fantasía / Histórica*, *Contemporánea*, *Thriller / Ágil*), selector rápido de separador de escenas, 3 acordeones limpios (formato/KDP, tipografía, preliminares/ISBN) y **vista previa de página en vivo** que actualiza el PDF automáticamente al guardar.
2. **01 · Manuscrito y capítulos**: subida opcional ya al crear el libro (`.docx`, `.odt`, `.rtf`, `.md`, `.txt`, `.epub` o **Google Docs**), limpieza automática de caracteres de Word/Pandoc, **índice interactivo de capítulos** con palabras, páginas estimadas y alertas de estructura, más **editor limpio con buscador (`Ctrl+F`)**.
3. **02 · Revisión editorial (IA)**: botón único **Analizar libro completo** (*Ortotipografía*, *Ortografía*, *Referencias y nombres*, *Estilo*) con Gemini o Claude, tarjetas con dif visual, **Aprobar**, **Descartar / Restaurar**, **Ir al texto** y aplicación inteligente al manuscrito.
4. **03 · Maquetación (Papel y Digital)**: barra lateral con pestañas *Capítulos* (clic para saltar a la página exacta del PDF o al editor) e *Ilustraciones* (DPI reales y `Ctrl+V`), **Vista previa**, **Miniaturas**, **Editor Papel (`main.typ`)**, **Edición Digital independiente (`epub.md`)** y botón **+ Bloque** (*Bocadillo*, *Post-it*, *Carta*, *Recorte*, *Cita*) con destino **Solo papel (PDF)** o **Papel + Digital (adaptado a Kindle)**.
5. **04 · Galeradas PDF / EPUB y KDP**: visor a doble página offline (`PDF.js`) con barra flotante, **Notas de galeradas**, pestaña **Pre-flight KDP** con calculadora de lomo y cubierta, y exportación nativa (**Exportar PDF…**, **Exportar EPUB…**, **Abrir PDF**).
6. **Asistente editorial IA y Ajustes unificados**: chat lateral siempre accesible desde la barra superior (cambios de estilo, bloques, ilustraciones y *Deshacer* en 1 clic) y panel de **Ajustes** con 3 temas visuales (*Galería Suiza*, *Taller Clásico*, *Estudio Nocturno*), API de IA, biblioteca/carpetas y diagnóstico.

### Atajos de teclado
- `Ctrl+F` — Buscar en el editor limpio de Manuscrito.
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
