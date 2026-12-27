# Maquetador Editorial

Herramienta y flujo guiado para maquetar novelas autopublicadas (con mapas e ilustraciones) listas para **Amazon KDP** e **imprenta local**, generando **PDF impreso** (`Typst`) y **EPUB** (`Pandoc`) a partir de un manuscrito en **Google Docs**.

---

## 1. Estructura del proyecto

```text
maquetador/
├── AGENTS.md                 # Instrucciones de la gema y flujo guiado para la IA
├── README.md                 # Esta guía
├── plantillas/
│   ├── novela.typ            # Plantilla Typst (márgenes espejo, cabeceras, mapas)
│   ├── epub.css              # Estilos limpios para Kindle / Kobo
│   └── libro.yaml.ejemplo    # Ficha técnica base de cada libro
├── scripts/
│   ├── nuevo_libro.sh        # Da de alta la carpeta de un libro nuevo
│   ├── importar_docx.sh      # Convierte el .docx de Google Docs a Markdown + imágenes
│   └── compilar.sh           # Genera PDF y EPUB en 05_salida/
└── libros/                   # Un directorio aislado por cada libro
    └── <slug-del-libro>/
        ├── libro.yaml        # Metadatos y configuración de impresión
        ├── ESTADO.md         # Fase actual del libro
        ├── CHANGELOG.md      # Registro de rondas de corrección
        ├── 01_original/      # .docx de Google Docs (INTOCABLE, backup)
        ├── 02_manuscrito/    # Markdown limpio + imagenes/ (mapas a 300 dpi)
        ├── 03_revisiones/    # Informes de ortografía, estilo, ortotipografía...
        ├── 04_maquetacion/   # Ajustes/plantilla Typst propios de este libro
        └── 05_salida/        # PDF y EPUB finales listos para revisión o subida
```

---

## 2. El flujo de trabajo

1. **Fase 0 — Alta y ficha técnica**: se crea la carpeta del libro y se rellena `libro.yaml` (título, autor, tamaño de corte, sangrado, plataforma).
2. **Fase 1 — Ingesta desde Google Docs**: descargas el documento como `.docx`, lo guardas en `01_original/` y lo conviertes a Markdown limpio extrayendo las imágenes.
3. **Fase 2 — Control editorial *(opcional/extensible)***: revisiones de ortografía, ortotipografía (`—`, `«»`) o estilo guardadas en `03_revisiones/` sin tocar el manuscrito hasta aprobar los cambios.
4. **Fase 3 — Maquetación y arte**: verificación de mapas/ilustraciones (≥ 300 dpi), márgenes espejo, medianil (lomo) y sangrado (bleed).
5. **Fase 4 — Exportación y QA**: compilación a **PDF** y **EPUB** en `05_salida/` y revisión visual (capítulos en página impar, numeración, TOC e imágenes).
6. **Rondas de corrección**: cada cambio posterior se aplica de forma controlada en `02_manuscrito/`, `04_maquetacion/` o `libro.yaml` (nunca en `01_original/`), se anota en `CHANGELOG.md` y se recompila.

---

## 3. Cómo usarlo

### Con asistente IA (flujo guiado)
Abre esta carpeta en tu editor/asistente y escribe:
- Para empezar: **`quiero empezar un libro nuevo`**
- Para corregir: **`quiero hacer correcciones en <nombre-del-libro>`**

El asistente leerá `AGENTS.md` y te guiará paso a paso.

### Por línea de comandos (Linux / macOS / Git Bash en Windows)

```bash
# 1. Crear un libro nuevo
./scripts/nuevo_libro.sh mi-novela

# 2. Guardar el .docx exportado de Google Docs en:
#    libros/mi-novela/01_original/

# 3. Convertir .docx a Markdown y extraer imágenes
./scripts/importar_docx.sh mi-novela

# 4. Compilar EPUB (y PDF si existe libros/mi-novela/04_maquetacion/main.typ)
./scripts/compilar.sh mi-novela
```

Los archivos finales aparecerán en `libros/mi-novela/05_salida/`.

---

## 4. Qué instalar en otro PC

Solo necesitas dos herramientas gratuitas: **Pandoc** y **Typst**.

### Windows (recomendado: `winget` en PowerShell)
```powershell
winget install --id JohnMacFarlane.Pandoc -e
winget install --id Typst.Typst -e
```
*(Cierra y vuelve a abrir la terminal tras instalar.)*

Para ejecutar los scripts `.sh` en Windows puedes usar **Git Bash** (incluido al instalar [Git for Windows](https://git-scm.com/download/win)) o **WSL**. Si prefieres no usar scripts, también puedes ejecutar `pandoc` y `typst` directamente en PowerShell:

```powershell
# Convertir .docx a Markdown
pandoc libros\mi-novela\01_original\libro.docx --from=docx --to=gfm --wrap=none --extract-media=libros\mi-novela\02_manuscrito -o libros\mi-novela\02_manuscrito\manuscrito.md

# Generar EPUB
pandoc libros\mi-novela\02_manuscrito\manuscrito.md --from=gfm --to=epub3 --css=plantillas\epub.css --toc --toc-depth=1 --resource-path=libros\mi-novela\02_manuscrito --metadata-file=libros\mi-novela\libro.yaml -o libros\mi-novela\05_salida\mi-novela.epub

# Generar PDF
typst compile --root . libros\mi-novela\04_maquetacion\main.typ libros\mi-novela\05_salida\mi-novela.pdf
```

### Linux (Ubuntu / Debian)
```bash
sudo apt update && sudo apt install -y pandoc fonts-ebgaramond
curl -fsSL https://github.com/typst/typst/releases/latest/download/typst-x86_64-unknown-linux-musl.tar.xz | tar -xJ -C /tmp && sudo mv /tmp/typst-x86_64-unknown-linux-musl/typst /usr/local/bin/
```

### macOS (Homebrew)
```bash
brew install pandoc typst
```

### Comprobar instalación
```bash
pandoc --version && typst --version
```

> **Tipografías:** `Typst` ya incluye **Libertinus Serif** integrada, así que no es obligatorio instalar fuentes extra para empezar.
