#!/usr/bin/env python3
"""
Maquetador Editorial — Servidor local sin dependencias externas (Python 3 stdlib).
Sirve la interfaz web en http://127.0.0.1:8765 y opera directamente sobre ./libros/.
"""

from __future__ import annotations

import datetime
import json
import mimetypes
import os
import re
import shutil
import struct
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LIBROS_DIR = ROOT / "libros"
PLANTILLAS_DIR = ROOT / "plantillas"
UI_DIR = ROOT / "ui"
CONFIG_PATH = ROOT / "config.local.json"

DEFAULT_AUTHOR = "Sandra Rein"
DEFAULT_LANG = "es"
PORT = int(os.environ.get("MAQUETADOR_PORT", "8765"))

REV_INSTRUCTIONS = {
    "ortotipografia": "Realiza una revisión ortotipográfica en español (rayas de diálogo —, cierre de incisos, comillas «», cursivas, espacios y saltos de escena).",
    "ortografia": "Realiza una revisión de ortografía y erratas en español (tildes, concordancia, puntuación y posibles typos).",
    "referencias": "Revisa nombres propios, personajes reales o famosos, topónimos/lugares, fechas y referencias históricas o culturales.",
    "estilo": "Realiza una revisión de estilo literario (ritmo, repeticiones léxicas cercanas, muletillas y sugerencias de mejora).",
}


def load_ai_config() -> dict:
    defaults = {
        "provider": "prompt",
        "gemini_api_key": "",
        "gemini_model": "gemini-3.5-flash-lite",
        "claude_api_key": "",
        "claude_model": "claude-3-5-sonnet-latest",
    }
    if not CONFIG_PATH.exists():
        return defaults
    try:
        saved = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        defaults.update({k: v for k, v in saved.items() if k in defaults})
    except Exception:
        pass
    return defaults


def save_ai_config(payload: dict) -> dict:
    cfg = load_ai_config()
    if payload.get("provider") in ("prompt", "gemini", "claude"):
        cfg["provider"] = payload["provider"]
    for key in ("gemini_model", "claude_model"):
        if payload.get(key):
            cfg[key] = str(payload[key]).strip()
    for key in ("gemini_api_key", "claude_api_key"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip() and not val.startswith("•"):
            cfg[key] = val.strip()
        elif val == "__CLEAR__":
            cfg[key] = ""
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return cfg


def public_ai_config(cfg: dict) -> dict:
    return {
        "provider": cfg["provider"],
        "gemini_model": cfg["gemini_model"],
        "claude_model": cfg["claude_model"],
        "has_gemini_key": bool(cfg["gemini_api_key"]),
        "has_claude_key": bool(cfg["claude_api_key"]),
    }


def list_gemini_models(api_key: str) -> list[str]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models?key={urllib.parse.quote(api_key)}"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = []
        for m in data.get("models", []):
            methods = m.get("supportedGenerationMethods", [])
            name = m.get("name", "")
            if "generateContent" in methods and name.startswith("models/gemini"):
                models.append(name.split("/", 1)[1])
        return sorted(models)
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"Error listando modelos Gemini ({e.code}): {detail}")


def call_gemini(api_key: str, model: str, prompt: str) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={urllib.parse.quote(api_key)}"
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2},
    }).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data["candidates"][0]["content"]["parts"][0]["text"]
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"Error Gemini ({e.code}): {detail}")


def call_claude(api_key: str, model: str, prompt: str) -> str:
    url = "https://api.anthropic.com/v1/messages"
    body = json.dumps({
        "model": model,
        "max_tokens": 4096,
        "temperature": 0.2,
        "messages": [{"role": "user", "content": prompt}],
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return "".join(part.get("text", "") for part in data.get("content", []))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"Error Claude ({e.code}): {detail}")

YAML_KEYS_ORDER = [
    "titulo",
    "subtitulo",
    "autor",
    "idioma",
    "editorial",
    "isbn_papel",
    "isbn_ebook",
    "fecha_publicacion",
    "formato",
    "ancho",
    "alto",
    "sangrado",
    "paginas_estimadas",
    "margen_interior",
    "margen_exterior",
    "margen_superior",
    "margen_inferior",
    "fuente_cuerpo",
    "tamano_cuerpo",
    "interlineado",
    "fuente_titulos",
    "salida_pdf",
    "salida_epub",
]


def slugify(text: str) -> str:
    text = text.strip().lower()
    repl = {"á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u", "ñ": "n"}
    for k, v in repl.items():
        text = text.replace(k, v)
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    return text or "libro-nuevo"


def safe_book_dir(slug: str) -> Path:
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", slug):
        raise ValueError("Slug de libro no válido")
    path = (LIBROS_DIR / slug).resolve()
    if path.parent != LIBROS_DIR.resolve():
        raise ValueError("Ruta fuera de libros/")
    return path


def parse_simple_yaml(path: Path) -> dict[str, str]:
    data: dict[str, str] = {}
    if not path.exists():
        return data
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        key, val = line.split(":", 1)
        key = key.strip()
        val = val.strip()
        if "#" in val and not (val.startswith('"') and val.endswith('"')):
            # Strip inline comments outside quotes
            if val.startswith('"'):
                end_q = val.find('"', 1)
                if end_q != -1:
                    val = val[1:end_q]
            else:
                val = val.split("#", 1)[0].strip()
        elif len(val) >= 2 and val[0] == '"' and val[-1] == '"':
            val = val[1:-1]
        data[key] = val
    return data


def dump_simple_yaml(data: dict[str, str]) -> str:
    lines = ["# Ficha técnica y configuración de maquetación"]
    seen = set()
    for key in YAML_KEYS_ORDER:
        if key in data:
            lines.append(format_yaml_kv(key, data[key]))
            seen.add(key)
    for key, val in data.items():
        if key not in seen:
            lines.append(format_yaml_kv(key, val))
    return "\n".join(lines) + "\n"


def format_yaml_kv(key: str, val: object) -> str:
    if isinstance(val, bool):
        return f"{key}: {'true' if val else 'false'}"
    sval = str(val).strip()
    if sval in ("true", "false") or re.fullmatch(r"\d+", sval):
        return f"{key}: {sval}"
    escaped = sval.replace('"', '\\"')
    return f'{key}: "{escaped}"'


def read_image_dimensions(path: Path) -> tuple[int, int] | None:
    try:
        head = path.read_bytes()[:64]
        if head.startswith(b"\x89PNG\r\n\x1a\n") and len(head) >= 24:
            w, h = struct.unpack(">II", head[16:24])
            return w, h
        if head[:2] == b"\xff\xd8":
            data = path.read_bytes()
            i = 2
            while i < len(data) - 9:
                if data[i] != 0xFF:
                    i += 1
                    continue
                marker = data[i + 1]
                if marker in (0xC0, 0xC1, 0xC2):
                    h, w = struct.unpack(">HH", data[i + 5 : i + 9])
                    return w, h
                seg_len = struct.unpack(">H", data[i + 2 : i + 4])[0]
                i += 2 + seg_len
    except Exception:
        return None
    return None


def read_phase(book_dir: Path) -> str:
    estado = book_dir / "ESTADO.md"
    if estado.exists():
        m = re.search(r"\*\*Fase actual\*\*:\s*(.+)", estado.read_text(encoding="utf-8"))
        if m:
            return m.group(1).strip()
    return "Fase 0 — Alta y ficha técnica"


def append_changelog(book_dir: Path, entry: str) -> None:
    cl = book_dir / "CHANGELOG.md"
    today = datetime.date.today().strftime("%d/%m/%Y")
    header = f"## {today}"
    text = cl.read_text(encoding="utf-8") if cl.exists() else f"# Changelog — {book_dir.name}\n"
    if header in text:
        text = text.rstrip() + f"\n- {entry}\n"
    else:
        text = text.rstrip() + f"\n\n{header}\n- {entry}\n"
    cl.write_text(text, encoding="utf-8")


def list_books() -> list[dict]:
    LIBROS_DIR.mkdir(parents=True, exist_ok=True)
    books = []
    for item in sorted(LIBROS_DIR.iterdir()):
        if not item.is_dir() or item.name.startswith("."):
            continue
        meta = parse_simple_yaml(item / "libro.yaml")
        docx_files = sorted(p.name for p in (item / "01_original").glob("*.docx")) if (item / "01_original").exists() else []
        md_exists = (item / "02_manuscrito" / "manuscrito.md").exists()
        pdf_path = item / "05_salida" / f"{item.name}.pdf"
        pdf_exists = pdf_path.exists()
        epub_exists = (item / "05_salida" / f"{item.name}.epub").exists()
        ultima_compilacion_pdf = ""
        if pdf_exists:
            dt = datetime.datetime.fromtimestamp(pdf_path.stat().st_mtime)
            ultima_compilacion_pdf = dt.strftime("%d/%m/%Y %H:%M")
        rev_dir = item / "03_revisiones"
        rev_done = sum(
            1 for t in ("ortotipografia", "ortografia", "referencias", "estilo")
            if (rev_dir / f"{t}.md").exists() and (rev_dir / f"{t}.md").stat().st_size > 0
        )
        books.append({
            "slug": item.name,
            "titulo": meta.get("titulo") or item.name,
            "subtitulo": meta.get("subtitulo", ""),
            "autor": meta.get("autor") or DEFAULT_AUTHOR,
            "formato": meta.get("formato", "6x9in"),
            "sangrado": meta.get("sangrado", "0.125in"),
            "fuente_cuerpo": meta.get("fuente_cuerpo", "EB Garamond"),
            "tamano_cuerpo": meta.get("tamano_cuerpo", "11pt"),
            "paginas_estimadas": meta.get("paginas_estimadas", ""),
            "fase": read_phase(item),
            "tiene_docx": bool(docx_files),
            "docx_files": docx_files,
            "tiene_manuscrito": md_exists,
            "tiene_pdf": pdf_exists,
            "tiene_epub": epub_exists,
            "ultima_compilacion_pdf": ultima_compilacion_pdf,
            "revisiones_completadas": rev_done,
        })
    return books


def create_book(titulo: str, slug_raw: str | None = None) -> dict:
    slug = slugify(slug_raw or titulo)
    book_dir = safe_book_dir(slug)
    if book_dir.exists():
        raise FileExistsError(f"Ya existe el libro '{slug}'")

    for sub in ("01_original", "02_manuscrito/imagenes", "03_revisiones", "04_maquetacion", "05_salida"):
        (book_dir / sub).mkdir(parents=True, exist_ok=True)

    meta = parse_simple_yaml(PLANTILLAS_DIR / "libro.yaml.ejemplo")
    meta["titulo"] = titulo.strip() or "Título de la Novela"
    meta["autor"] = DEFAULT_AUTHOR
    meta["idioma"] = DEFAULT_LANG
    meta["fecha_publicacion"] = str(datetime.date.today().year)
    (book_dir / "libro.yaml").write_text(dump_simple_yaml(meta), encoding="utf-8")

    today = datetime.date.today().strftime("%d/%m/%Y")
    (book_dir / "ESTADO.md").write_text(
        f"# Estado — {slug}\n\n"
        f"- **Fase actual**: Fase 0 — Alta y ficha técnica\n"
        f"- **Última actualización**: {today}\n\n"
        "## Checklist de fases\n"
        "- [x] Carpeta del libro creada\n"
        "- [ ] Ficha técnica completada (`libro.yaml`)\n"
        "- [ ] Original `.docx` guardado en `01_original/`\n"
        "- [ ] Ingesta a Markdown en `02_manuscrito/`\n"
        "- [ ] Revisión editorial (opcional) en `03_revisiones/`\n"
        "- [ ] Maquetación y arte revisados\n"
        "- [ ] PDF y EPUB compilados en `05_salida/`\n",
        encoding="utf-8",
    )
    (book_dir / "CHANGELOG.md").write_text(
        f"# Changelog — {slug}\n\n## {today}\n- Alta inicial del proyecto.\n",
        encoding="utf-8",
    )
    return {"slug": slug, "titulo": meta["titulo"]}


def import_docx(book_dir: Path) -> dict:
    orig_dir = book_dir / "01_original"
    docx_list = sorted(orig_dir.glob("*.docx"))
    if not docx_list:
        raise FileNotFoundError("No hay ningún archivo .docx en 01_original/")
    if not shutil.which("pandoc"):
        raise RuntimeError("pandoc no está instalado en este equipo.")

    docx = docx_list[0]
    md_dir = book_dir / "02_manuscrito"
    md_dir.mkdir(parents=True, exist_ok=True)
    md_out = md_dir / "manuscrito.md"

    cmd = [
        "pandoc",
        str(docx),
        "--from=docx",
        "--to=gfm",
        "--wrap=none",
        f"--extract-media={md_dir}",
        "-o",
        str(md_out),
    ]
    res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(res.stderr.strip() or "Error al convertir .docx con pandoc")

    media_dir = md_dir / "media"
    img_dir = md_dir / "imagenes"
    img_dir.mkdir(parents=True, exist_ok=True)
    if media_dir.exists():
        for f in media_dir.iterdir():
            if f.is_file():
                shutil.move(str(f), str(img_dir / f.name))
        shutil.rmtree(media_dir, ignore_errors=True)

    text = md_out.read_text(encoding="utf-8")
    rel_media = f"libros/{book_dir.name}/02_manuscrito/media/"
    text = (
        text.replace(rel_media, "imagenes/")
        .replace(media_dir.as_posix() + "/", "imagenes/")
        .replace(str(media_dir) + os.sep, "imagenes/")
        .replace(str(media_dir) + "/", "imagenes/")
    )
    md_out.write_text(text, encoding="utf-8")

    chapters = len(re.findall(r"^#\s+", text, flags=re.MULTILINE))
    images = [p.name for p in sorted(img_dir.iterdir()) if p.is_file()]
    append_changelog(book_dir, f"Importado {docx.name} a Markdown ({chapters} capítulos, {len(images)} imágenes).")
    return {"docx": docx.name, "capitulos": chapters, "imagenes": images}


def ensure_main_typ(book_dir: Path, meta: dict[str, str]) -> Path:
    maquetacion_dir = book_dir / "04_maquetacion"
    maquetacion_dir.mkdir(parents=True, exist_ok=True)
    main_typ = maquetacion_dir / "main.typ"
    if main_typ.exists():
        return main_typ

    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
    body_lines = []
    if md_path.exists():
        for line in md_path.read_text(encoding="utf-8").splitlines():
            if line.startswith("# "):
                body_lines.append("= " + line[2:].strip())
            elif line.startswith("## "):
                body_lines.append("== " + line[3:].strip())
            elif line.strip() in ("***", "---", "* * *"):
                body_lines.append("#escena")
            elif line.strip().startswith("<img "):
                m_src = re.search(r'src="([^"]+)"', line)
                m_alt = re.search(r'alt="([^"]*)"', line)
                if m_src:
                    src = m_src.group(1)
                    fname = Path(src).name
                    src = f"/libros/{book_dir.name}/02_manuscrito/imagenes/{fname}"
                    pie = m_alt.group(1) if m_alt and m_alt.group(1) else ""
                    if pie:
                        body_lines.append(f'#lamina("{src}", pie: [{pie}])')
                    else:
                        body_lines.append(f'#lamina("{src}")')
            else:
                body_lines.append(line)

    def t_str(val: str) -> str:
        return val.replace("\\", "\\\\").replace('"', '\\"')

    content = f'''#import "../../../plantillas/novela.typ": novela, lamina, escena

#show: novela.with(
  titulo: "{t_str(meta.get("titulo", book_dir.name))}",
  subtitulo: "{t_str(meta.get("subtitulo", ""))}",
  autor: "{t_str(meta.get("autor", DEFAULT_AUTHOR))}",
  ancho: {meta.get("ancho", "6in")},
  alto: {meta.get("alto", "9in")},
  margen-interior: {meta.get("margen_interior", "2.2cm")},
  margen-exterior: {meta.get("margen_exterior", "1.8cm")},
  margen-superior: {meta.get("margen_superior", "2.0cm")},
  margen-inferior: {meta.get("margen_inferior", "2.2cm")},
  fuente-cuerpo: "{t_str(meta.get("fuente_cuerpo", "EB Garamond"))}",
  tamano-cuerpo: {meta.get("tamano_cuerpo", "11pt")},
  interlineado: {meta.get("interlineado", "1.35em")},
)

''' + "\n".join(body_lines) + "\n"
    main_typ.write_text(content, encoding="utf-8")
    return main_typ


def compile_book(book_dir: Path) -> dict:
    slug = book_dir.name
    meta = parse_simple_yaml(book_dir / "libro.yaml")
    out_dir = book_dir / "05_salida"
    out_dir.mkdir(parents=True, exist_ok=True)
    logs: list[str] = []
    epub_ok = False
    pdf_ok = False

    manuscrito = book_dir / "02_manuscrito" / "manuscrito.md"
    if manuscrito.exists() and shutil.which("pandoc"):
        epub_out = out_dir / f"{slug}.epub"
        cmd = [
            "pandoc",
            str(manuscrito),
            "--from=gfm",
            "--to=epub3",
            f"--css={PLANTILLAS_DIR / 'epub.css'}",
            "--toc",
            "--toc-depth=1",
            f"--resource-path={book_dir / '02_manuscrito'}",
            "--metadata", f"title={meta.get('titulo', slug)}",
            "--metadata", f"author={meta.get('autor', DEFAULT_AUTHOR)}",
            "--metadata", f"lang={meta.get('idioma', DEFAULT_LANG)}",
            "-o",
            str(epub_out),
        ]
        res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if res.returncode == 0:
            epub_ok = True
            logs.append(f"EPUB generado: 05_salida/{slug}.epub")
        else:
            logs.append(f"Error EPUB: {res.stderr.strip()}")
    else:
        logs.append("EPUB omitido (falta manuscrito.md o pandoc).")

    if shutil.which("typst"):
        main_typ = ensure_main_typ(book_dir, meta)
        pdf_out = out_dir / f"{slug}.pdf"
        cmd = ["typst", "compile", "--root", str(ROOT), str(main_typ), str(pdf_out)]
        res = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
        if res.returncode == 0:
            pdf_ok = True
            logs.append(f"PDF generado: 05_salida/{slug}.pdf")
        else:
            logs.append(f"Error PDF: {res.stderr.strip()}")
    else:
        logs.append("PDF omitido (typst no está instalado).")

    if epub_ok or pdf_ok:
        append_changelog(book_dir, "Compilación desde la interfaz web (PDF/EPUB).")
    return {"epub_ok": epub_ok, "pdf_ok": pdf_ok, "logs": logs}


def parse_revision_markdown(path: Path) -> list[dict]:
    items = []
    if not path.exists():
        return items
    idx = 0
    for line in path.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        m = re.match(r"^(?:[-*]|\d+\.)\s+(?:\[([ xX])\]\s+)?(.+)$", s)
        if not m:
            continue
        idx += 1
        checked = (m.group(1) or "").lower() == "x"
        body = m.group(2).strip()
        # Optional structured pattern: [LOC] original -> sugerencia | motivo
        loc = f"ÍTEM {idx:02d}"
        original = ""
        sugerencia = body
        motivo = ""
        m_loc = re.match(r"^\[([^\]]+)\]\s*(.+)$", body)
        if m_loc:
            loc = m_loc.group(1).strip()
            body = m_loc.group(2).strip()
        if "|" in body:
            left, motivo = [p.strip() for p in body.split("|", 1)]
        else:
            left = body
        if "->" in left:
            original, sugerencia = [p.strip() for p in left.split("->", 1)]
        elif "→" in left:
            original, sugerencia = [p.strip() for p in left.split("→", 1)]
        else:
            sugerencia = left
        items.append({
            "id": f"{path.stem}-{idx}",
            "ubicacion": loc,
            "original": original,
            "sugerencia": sugerencia,
            "motivo": motivo,
            "aprobado": checked,
        })
    return items


def read_galeradas(book_dir: Path) -> list[dict]:
    path = book_dir / "03_revisiones" / "galeradas.md"
    notes = []
    if not path.exists():
        return notes
    for idx, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        m = re.match(r"^-\s+\[([ xX])\]\s+\*\*Pág\.\s*([^*]+)\*\*\s*·\s*([^:]+):\s*(.+)$", line.strip())
        if m:
            notes.append({
                "id": f"n-{idx}",
                "hecho": m.group(1).lower() == "x",
                "pagina": m.group(2).strip(),
                "categoria": m.group(3).strip(),
                "texto": m.group(4).strip(),
            })
    return notes


def write_galeradas(book_dir: Path, notes: list[dict]) -> None:
    rev_dir = book_dir / "03_revisiones"
    rev_dir.mkdir(parents=True, exist_ok=True)
    today = datetime.date.today().strftime("%d/%m/%Y")
    lines = [
        f"# Notas de galeradas — {book_dir.name}",
        "",
        f"> Última actualización: {today}. Cuando quieras aplicar todos los ajustes, escribe `go` en el chat.",
        "",
    ]
    for n in notes:
        mark = "x" if n.get("hecho") else " "
        pag = str(n.get("pagina", "?")).strip() or "?"
        cat = str(n.get("categoria", "Ajuste")).strip() or "Ajuste"
        txt = str(n.get("texto", "")).strip()
        if txt:
            lines.append(f"- [{mark}] **Pág. {pag}** · {cat}: {txt}")
    (rev_dir / "galeradas.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


class MaquetadorHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        # Compact server logs
        sys.stderr.write(f"[maquetador] {self.command} {self.path}\n")

    def send_json(self, payload: object, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path: Path, content_type: str | None = None, download_name: str | None = None) -> None:
        if not path.exists() or not path.is_file():
            self.send_json({"error": "Archivo no encontrado"}, 404)
            return
        data = path.read_bytes()
        if path.suffix.lower() == ".svg":
            ctype = "image/svg+xml"
        else:
            ctype = content_type or mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            self.send_file(UI_DIR / "index.html", "text/html; charset=utf-8")
            return
        if path.startswith("/ui/"):
            rel = path[4:]
            target = (UI_DIR / rel).resolve()
            if target.parent == UI_DIR.resolve():
                self.send_file(target)
                return
            self.send_json({"error": "No permitido"}, 403)
            return

        try:
            if path == "/api/config":
                self.send_json({"config": public_ai_config(load_ai_config())})
                return

            if path == "/api/config/models":
                cfg = load_ai_config()
                if not cfg["gemini_api_key"]:
                    raise RuntimeError("Guarda primero tu API key de Gemini para detectar modelos.")
                self.send_json({"models": list_gemini_models(cfg["gemini_api_key"])})
                return

            if path == "/api/libros":
                self.send_json({
                    "libros": list_books(),
                    "herramientas": {
                        "pandoc": bool(shutil.which("pandoc")),
                        "typst": bool(shutil.which("typst")),
                    },
                    "defaults": {"autor": DEFAULT_AUTHOR, "idioma": DEFAULT_LANG},
                })
                return

            parts = [p for p in path.split("/") if p]
            if len(parts) >= 3 and parts[0] == "api" and parts[1] == "libros":
                slug = urllib.parse.unquote(parts[2])
                book_dir = safe_book_dir(slug)
                if not book_dir.exists():
                    self.send_json({"error": "Libro no encontrado"}, 404)
                    return

                sub = parts[3] if len(parts) >= 4 else ""
                if sub == "ficha":
                    meta = parse_simple_yaml(book_dir / "libro.yaml")
                    meta.setdefault("autor", DEFAULT_AUTHOR)
                    meta.setdefault("idioma", DEFAULT_LANG)
                    self.send_json({"ficha": meta})
                    return

                if sub == "ingesta":
                    docx_files = sorted(p.name for p in (book_dir / "01_original").glob("*.docx")) if (book_dir / "01_original").exists() else []
                    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
                    chapters = 0
                    preview = ""
                    if md_path.exists():
                        txt = md_path.read_text(encoding="utf-8")
                        chapters = len(re.findall(r"^#\s+", txt, flags=re.MULTILINE))
                        preview = txt[:1500]
                    img_dir = book_dir / "02_manuscrito" / "imagenes"
                    imgs = sorted(p.name for p in img_dir.iterdir() if p.is_file()) if img_dir.exists() else []
                    self.send_json({"docx_files": docx_files, "capitulos": chapters, "imagenes": imgs, "preview": preview})
                    return

                if sub == "revisiones":
                    rev_dir = book_dir / "03_revisiones"
                    aprobados_path = rev_dir / "aprobados.json"
                    aplicadas_path = rev_dir / "aplicadas.json"
                    aprobados_map = {}
                    aplicadas_set = set()
                    if aprobados_path.exists():
                        try:
                            aprobados_map = json.loads(aprobados_path.read_text(encoding="utf-8"))
                        except Exception:
                            aprobados_map = {}
                    if aplicadas_path.exists():
                        try:
                            aplicadas_set = set(json.loads(aplicadas_path.read_text(encoding="utf-8")))
                        except Exception:
                            aplicadas_set = set()
                    tipos = ["ortotipografia", "ortografia", "referencias", "estilo"]
                    result = {}
                    for t in tipos:
                        items = parse_revision_markdown(rev_dir / f"{t}.md")
                        for it in items:
                            if it["id"] in aprobados_map:
                                it["aprobado"] = bool(aprobados_map[it["id"]])
                            it["aplicada"] = it["id"] in aplicadas_set
                        result[t] = items
                    self.send_json({"revisiones": result})
                    return

                if sub == "imagenes":
                    img_dir = book_dir / "02_manuscrito" / "imagenes"
                    items = []
                    if img_dir.exists():
                        for p in sorted(img_dir.iterdir()):
                            if not p.is_file():
                                continue
                            dims = read_image_dimensions(p)
                            w, h = dims if dims else (0, 0)
                            items.append({
                                "nombre": p.name,
                                "bytes": p.stat().st_size,
                                "ancho_px": w,
                                "alto_px": h,
                                "apta_300dpi": (w >= 1400 or h >= 1400) if dims else None,
                                "url": f"/api/libros/{slug}/imagen/{urllib.parse.quote(p.name)}",
                            })
                    main_typ_path = book_dir / "04_maquetacion" / "main.typ"
                    self.send_json({
                        "imagenes": items,
                        "main_typ": main_typ_path.read_text(encoding="utf-8") if main_typ_path.exists() else "",
                    })
                    return

                if sub == "imagen" and len(parts) >= 5:
                    fname = Path(urllib.parse.unquote(parts[4])).name
                    self.send_file(book_dir / "02_manuscrito" / "imagenes" / fname)
                    return

                if sub == "galeradas":
                    self.send_json({"notas": read_galeradas(book_dir)})
                    return

                if sub == "changelog":
                    cl = book_dir / "CHANGELOG.md"
                    self.send_json({"contenido": cl.read_text(encoding="utf-8") if cl.exists() else ""})
                    return

                if sub == "pdf":
                    self.send_file(book_dir / "05_salida" / f"{slug}.pdf", "application/pdf")
                    return

                if sub == "epub":
                    self.send_file(book_dir / "05_salida" / f"{slug}.epub", "application/epub+zip", f"{slug}.epub")
                    return

            self.send_json({"error": "Ruta no encontrada"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        parts = [p for p in path.split("/") if p]

        try:
            if path == "/api/config/test":
                cfg = load_ai_config()
                provider = cfg["provider"]
                if provider == "gemini":
                    if not cfg["gemini_api_key"]:
                        raise RuntimeError("Falta la API key de Gemini.")
                    out = call_gemini(cfg["gemini_api_key"], cfg["gemini_model"], "Responde únicamente con: OK")
                    self.send_json({"ok": True, "provider": "gemini", "respuesta": out.strip()[:80]})
                    return
                if provider == "claude":
                    if not cfg["claude_api_key"]:
                        raise RuntimeError("Falta la API key de Claude.")
                    out = call_claude(cfg["claude_api_key"], cfg["claude_model"], "Responde únicamente con: OK")
                    self.send_json({"ok": True, "provider": "claude", "respuesta": out.strip()[:80]})
                    return
                self.send_json({"ok": True, "provider": "prompt", "respuesta": "Modo «Copiar prompt» activo (no requiere API key)."})
                return

            if path == "/api/libros":
                body = self.read_json_body()
                created = create_book(body.get("titulo", ""), body.get("slug"))
                self.send_json(created, 201)
                return

            if len(parts) >= 4 and parts[0] == "api" and parts[1] == "libros":
                slug = urllib.parse.unquote(parts[2])
                book_dir = safe_book_dir(slug)
                if not book_dir.exists():
                    self.send_json({"error": "Libro no encontrado"}, 404)
                    return
                sub = parts[3]

                if sub == "subir-docx":
                    qs = urllib.parse.parse_qs(parsed.query)
                    filename = Path(qs.get("filename", ["manuscrito.docx"])[0]).name
                    if not filename.lower().endswith(".docx"):
                        filename += ".docx"
                    length = int(self.headers.get("Content-Length", "0"))
                    data = self.rfile.read(length)
                    orig_dir = book_dir / "01_original"
                    orig_dir.mkdir(parents=True, exist_ok=True)
                    (orig_dir / filename).write_bytes(data)
                    self.send_json({"ok": True, "filename": filename, "bytes": len(data)})
                    return

                if sub == "importar":
                    self.send_json(import_docx(book_dir))
                    return

                if sub == "compilar":
                    self.send_json(compile_book(book_dir))
                    return

                if sub == "revisiones" and len(parts) >= 5 and parts[4] == "aplicar":
                    rev_dir = book_dir / "03_revisiones"
                    aprobados_path = rev_dir / "aprobados.json"
                    aplicadas_path = rev_dir / "aplicadas.json"
                    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
                    if not md_path.exists():
                        raise FileNotFoundError("No existe 02_manuscrito/manuscrito.md.")
                    if not aprobados_path.exists():
                        raise FileNotFoundError("No existe 03_revisiones/aprobados.json.")
                    aprobados_map = json.loads(aprobados_path.read_text(encoding="utf-8"))
                    aplicadas_list = json.loads(aplicadas_path.read_text(encoding="utf-8")) if aplicadas_path.exists() else []
                    aplicadas_set = set(aplicadas_list)
                    text = md_path.read_text(encoding="utf-8")
                    applied = 0
                    applied_details: list[str] = []
                    manual_items = []
                    pending_approved = []
                    for t in ("ortotipografia", "ortografia", "referencias", "estilo"):
                        for it in parse_revision_markdown(rev_dir / f"{t}.md"):
                            if aprobados_map.get(it["id"]) and it["id"] not in aplicadas_set:
                                pending_approved.append(it)
                    # Procesar en lotes de hasta 5 cambios por llamada
                    batch = pending_approved[:5]
                    for it in batch:
                        orig = it.get("original", "").strip().strip("`")
                        sug = it.get("sugerencia", "").strip().strip("`")
                        if orig and sug and orig in text:
                            text = text.replace(orig, sug)
                            aplicadas_set.add(it["id"])
                            applied += 1
                            applied_details.append(f"[{it['ubicacion']}] `{orig}` → `{sug}`")
                        else:
                            manual_items.append(it)

                    ai_applied = 0
                    cfg = load_ai_config()
                    if manual_items and cfg["provider"] in ("gemini", "claude"):
                        key_field = f"{cfg['provider']}_api_key"
                        if cfg.get(key_field):
                            lista_txt = "\n".join(
                                f"- id={it['id']} [{it['ubicacion']}] {it['original'] + ' -> ' if it['original'] else ''}{it['sugerencia']} | {it['motivo']}"
                                for it in manual_items
                            )
                            ai_prompt = (
                                "Convierte estas correcciones editoriales en un array JSON de reemplazos literales exactos sobre el manuscrito.\n"
                                "Devuelve ÚNICAMENTE JSON válido con este formato (sin explicaciones ni bloques ```):\n"
                                '[{"id":"<id>","original":"<fragmento exacto del manuscrito>","reemplazo":"<texto corregido>"}]\n'
                                "Si una corrección no es aplicable automáticamente, omítela.\n\n"
                                f"CORRECCIONES:\n{lista_txt}\n\n"
                                f"EXTRACTOS DEL MANUSCRITO:\n{text[:180000]}"
                            )
                            if cfg["provider"] == "gemini":
                                raw_json = call_gemini(cfg["gemini_api_key"], cfg["gemini_model"], ai_prompt)
                            else:
                                raw_json = call_claude(cfg["claude_api_key"], cfg["claude_model"], ai_prompt)
                            m_json = re.search(r"\[.*\]", raw_json, flags=re.DOTALL)
                            if m_json:
                                try:
                                    patches = json.loads(m_json.group(0))
                                    applied_ids = set()
                                    for patch in patches:
                                        orig = str(patch.get("original", "")).strip()
                                        rep = str(patch.get("reemplazo", "")).strip()
                                        if orig and rep and orig in text:
                                            text = text.replace(orig, rep)
                                            ai_applied += 1
                                            applied_details.append(f"[IA] `{orig[:60]}` → `{rep[:60]}`")
                                            if patch.get("id"):
                                                applied_ids.add(patch["id"])
                                    for it in list(manual_items):
                                        if it["id"] in applied_ids:
                                            aplicadas_set.add(it["id"])
                                            manual_items.remove(it)
                                except Exception:
                                    pass

                    total_applied = applied + ai_applied
                    if total_applied > 0:
                        md_path.write_text(text, encoding="utf-8")
                        aplicadas_path.write_text(json.dumps(sorted(aplicadas_set), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                        append_changelog(book_dir, f"Aplicadas {total_applied} correcciones aprobadas ({applied} exactas, {ai_applied} con IA):")
                        for detail in applied_details:
                            append_changelog(book_dir, f"  {detail}")
                    self.send_json({"ok": True, "aplicadas": total_applied, "manuales": len(manual_items), "con_ia": ai_applied})
                    return

                if sub == "revisiones" and len(parts) >= 6 and parts[5] == "generar":
                    tipo = parts[4]
                    if tipo not in REV_INSTRUCTIONS:
                        self.send_json({"error": "Tipo de revisión no válido"}, 400)
                        return
                    cfg = load_ai_config()
                    if cfg["provider"] == "prompt":
                        raise RuntimeError("El modo actual es «Copiar prompt». Configura Gemini o Claude en Ajustes IA.")
                    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
                    if not md_path.exists():
                        raise FileNotFoundError("No existe 02_manuscrito/manuscrito.md. Importa primero el .docx.")
                    manuscrito = md_path.read_text(encoding="utf-8")[:60000]
                    prompt = (
                        f"Eres un corrector editorial profesional de novela en español.\n"
                        f"{REV_INSTRUCTIONS[tipo]}\n\n"
                        f"Devuelve ÚNICAMENTE una lista Markdown con este formato exacto por cada hallazgo:\n"
                        f"- [ ] [CAPÍTULO O ZONA] texto original -> sugerencia | motivo breve\n\n"
                        f"No incluyas introducción ni texto extra. Manuscrito:\n\n{manuscrito}"
                    )
                    if cfg["provider"] == "gemini":
                        if not cfg["gemini_api_key"]:
                            raise RuntimeError("Falta la API key de Gemini en Ajustes IA.")
                        result_md = call_gemini(cfg["gemini_api_key"], cfg["gemini_model"], prompt)
                    else:
                        if not cfg["claude_api_key"]:
                            raise RuntimeError("Falta la API key de Claude en Ajustes IA.")
                        result_md = call_claude(cfg["claude_api_key"], cfg["claude_model"], prompt)
                    rev_dir = book_dir / "03_revisiones"
                    rev_dir.mkdir(parents=True, exist_ok=True)
                    header = f"# Revisión de {tipo} — {slug}\n\n> Generada con {cfg['provider']} ({cfg[cfg['provider'] + '_model']}) sin modificar `02_manuscrito/`.\n\n"
                    (rev_dir / f"{tipo}.md").write_text(header + result_md.strip() + "\n", encoding="utf-8")
                    append_changelog(book_dir, f"Generado informe 03_revisiones/{tipo}.md con {cfg['provider']}.")
                    self.send_json({"ok": True, "tipo": tipo, "archivo": f"03_revisiones/{tipo}.md"})
                    return

            self.send_json({"error": "Ruta no encontrada"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)

    def do_PUT(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]

        try:
            if parsed.path == "/api/config":
                cfg = save_ai_config(self.read_json_body())
                self.send_json({"ok": True, "config": public_ai_config(cfg)})
                return

            if len(parts) >= 4 and parts[0] == "api" and parts[1] == "libros":
                slug = urllib.parse.unquote(parts[2])
                book_dir = safe_book_dir(slug)
                if not book_dir.exists():
                    self.send_json({"error": "Libro no encontrado"}, 404)
                    return
                sub = parts[3]
                body = self.read_json_body()

                if sub == "ficha":
                    ficha = body.get("ficha", {})
                    (book_dir / "libro.yaml").write_text(dump_simple_yaml(ficha), encoding="utf-8")
                    append_changelog(book_dir, "Actualizada ficha técnica (libro.yaml).")
                    self.send_json({"ok": True})
                    return

                if sub == "revisiones":
                    aprobados = body.get("aprobados", {})
                    rev_dir = book_dir / "03_revisiones"
                    rev_dir.mkdir(parents=True, exist_ok=True)
                    (rev_dir / "aprobados.json").write_text(
                        json.dumps(aprobados, ensure_ascii=False, indent=2) + "\n",
                        encoding="utf-8",
                    )
                    self.send_json({"ok": True})
                    return

                if sub == "main-typ":
                    maquetacion_dir = book_dir / "04_maquetacion"
                    maquetacion_dir.mkdir(parents=True, exist_ok=True)
                    (maquetacion_dir / "main.typ").write_text(body.get("contenido", ""), encoding="utf-8")
                    self.send_json({"ok": True})
                    return

                if sub == "galeradas":
                    write_galeradas(book_dir, body.get("notas", []))
                    self.send_json({"ok": True})
                    return

            self.send_json({"error": "Ruta no encontrada"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)


def main() -> None:
    open_browser = "--no-browser" not in sys.argv
    url = f"http://127.0.0.1:{PORT}"
    server = ThreadingHTTPServer(("127.0.0.1", PORT), MaquetadorHandler)
    print(f"Maquetador Editorial activo en {url} (Ctrl+C para detener)")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
        server.server_close()


if __name__ == "__main__":
    main()
