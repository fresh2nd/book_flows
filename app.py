#!/usr/bin/env python3
"""
Maquetador Editorial — Servidor local sin dependencias externas (Python 3 stdlib).
Sirve la interfaz web en http://127.0.0.1:8765 y opera directamente sobre ./libros/.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import mimetypes
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))


def _resolve_app_dir() -> Path:
    if IS_FROZEN:
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass and (Path(meipass) / "ui").exists():
            return Path(meipass).resolve()
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


def _bootstrap_config_path() -> Path:
    if os.name == "nt":
        base = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming")))
        return base / "MaquetadorEditorial" / "bootstrap.json"
    return Path.home() / ".config" / "maquetador-editorial" / "bootstrap.json"


def _load_bootstrap_data_dir() -> Path | None:
    p = _bootstrap_config_path()
    if not p.exists():
        return None
    try:
        raw = json.loads(p.read_text(encoding="utf-8")).get("data_dir", "").strip()
        if raw:
            return Path(raw).expanduser().resolve()
    except Exception:
        pass
    return None


def _resolve_data_dir(app_dir: Path) -> Path:
    env_dir = os.environ.get("MAQUETADOR_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    saved = _load_bootstrap_data_dir()
    if saved is not None:
        return saved
    if IS_FROZEN:
        home = Path.home()
        docs = home / ("Documentos" if (home / "Documentos").exists() else "Documents")
        return (docs / "MaquetadorEditorial").resolve()
    return app_dir


def set_custom_data_dir(new_dir_str: str) -> Path:
    global DATA_DIR, ROOT, LIBROS_DIR, CONFIG_PATH
    cleaned = (new_dir_str or "").strip()
    bp = _bootstrap_config_path()
    if not cleaned:
        # Restaurar por defecto
        if bp.exists():
            bp.unlink()
        target = _resolve_data_dir(APP_DIR)
    else:
        target = Path(cleaned).expanduser().resolve()
        target.mkdir(parents=True, exist_ok=True)
        bp.parent.mkdir(parents=True, exist_ok=True)
        bp.write_text(json.dumps({"data_dir": str(target)}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    DATA_DIR = target
    ROOT = DATA_DIR
    LIBROS_DIR = DATA_DIR / "libros"
    CONFIG_PATH = DATA_DIR / "config.local.json"
    LIBROS_DIR.mkdir(parents=True, exist_ok=True)
    sync_plantillas()
    return DATA_DIR


APP_DIR = _resolve_app_dir()
DATA_DIR = _resolve_data_dir(APP_DIR)
ROOT = DATA_DIR
LIBROS_DIR = DATA_DIR / "libros"
PLANTILLAS_DIR = APP_DIR / "plantillas"
UI_DIR = APP_DIR / "ui"
FONTS_DIR = APP_DIR / "fonts"
CONFIG_PATH = DATA_DIR / "config.local.json"
VERSION_FILE = APP_DIR / "VERSION"
APP_VERSION = VERSION_FILE.read_text(encoding="utf-8").strip() if VERSION_FILE.exists() else "1.0.0"
DEFAULT_RELEASES_REPO = os.environ.get("MAQUETADOR_RELEASES_REPO", "fresh2nd/book_flows")

DEFAULT_AUTHOR = "Sandra Rein"
DEFAULT_LANG = "es"
PORT = int(os.environ.get("MAQUETADOR_PORT", "8765"))

ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".svg"}
MAX_IMAGE_BYTES = 25 * 1024 * 1024


def find_tool(name: str) -> str | None:
    exe = f"{name}.exe" if os.name == "nt" else name
    candidates = [APP_DIR / "bin" / exe]
    if IS_FROZEN:
        candidates.append(Path(sys.executable).resolve().parent / "bin" / exe)
    for c in candidates:
        if c.exists() and c.is_file():
            return str(c)
    return shutil.which(name)


def sync_plantillas() -> Path:
    """Sincroniza plantillas dentro de DATA_DIR para que Typst --root DATA_DIR funcione en cualquier disco."""
    if DATA_DIR == APP_DIR:
        return PLANTILLAS_DIR
    target = DATA_DIR / "plantillas"
    target.mkdir(parents=True, exist_ok=True)
    if PLANTILLAS_DIR.exists():
        for src in PLANTILLAS_DIR.iterdir():
            if src.is_file():
                dst = target / src.name
                try:
                    shutil.copy2(src, dst)
                except Exception:
                    pass
    return target

REV_INSTRUCTIONS = {
    "ortotipografia": "Realiza una revisión ortotipográfica en español (rayas de diálogo —, cierre de incisos, comillas «», cursivas, espacios y saltos de escena).",
    "ortografia": "Realiza una revisión de ortografía y erratas en español (tildes, concordancia, puntuación y posibles typos).",
    "referencias": "Revisa nombres propios, personajes reales o famosos, topónimos/lugares, fechas y referencias históricas o culturales.",
    "estilo": "Realiza una revisión de estilo literario (ritmo, repeticiones léxicas cercanas, muletillas y sugerencias de mejora).",
}


def load_ai_config() -> dict:
    defaults = {
        "provider": "gemini",
        "gemini_api_key": "",
        "gemini_model": "gemini-3.5-flash-lite",
        "claude_api_key": "",
        "claude_model": "claude-3-5-sonnet-latest",
        "releases_repo": DEFAULT_RELEASES_REPO,
        "last_seen_version": "",
    }
    if not CONFIG_PATH.exists():
        return defaults
    try:
        saved = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
        if isinstance(saved, dict):
            merged = dict(defaults)
            merged.update(saved)
            if merged.get("provider") not in ("gemini", "claude"):
                merged["provider"] = "gemini"
            return merged
    except Exception:
        pass
    return defaults


def create_upgrade_backup(tag: str) -> Path | None:
    """Crea una copia de seguridad ligera de config.local.json, libro.yaml y main.typ antes de migrar/actualizar."""
    has_data = CONFIG_PATH.exists() or (LIBROS_DIR.exists() and any(LIBROS_DIR.iterdir()))
    if not has_data:
        return None
    ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    safe_tag = re.sub(r"[^a-zA-Z0-9._-]+", "-", tag).strip("-") or "backup"
    bdir = DATA_DIR / ".backups" / f"{safe_tag}_{ts}"
    bdir.mkdir(parents=True, exist_ok=True)
    if CONFIG_PATH.exists():
        shutil.copy2(CONFIG_PATH, bdir / "config.local.json")
    if LIBROS_DIR.exists():
        for item in LIBROS_DIR.iterdir():
            if not item.is_dir() or item.name.startswith("."):
                continue
            for rel in ("libro.yaml", "04_maquetacion/main.typ"):
                src = item / rel
                if src.exists() and src.is_file():
                    dst = bdir / "libros" / item.name / rel
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dst)
    return bdir


def run_startup_migration_guard() -> None:
    cfg = load_ai_config()
    prev = str(cfg.get("last_seen_version", "")).strip()
    if prev != APP_VERSION:
        if prev:
            try:
                create_upgrade_backup(f"auto-{prev}-to-{APP_VERSION}")
            except Exception:
                pass
        cfg["last_seen_version"] = APP_VERSION
        try:
            CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
            CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except Exception:
            pass


def save_ai_config(payload: dict) -> dict:
    cfg = load_ai_config()
    if payload.get("provider") in ("gemini", "claude"):
        cfg["provider"] = payload["provider"]
    for key in ("gemini_model", "claude_model", "releases_repo"):
        if payload.get(key):
            cfg[key] = str(payload[key]).strip()
    for key in ("gemini_api_key", "claude_api_key"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip() and not val.startswith("•"):
            cfg[key] = val.strip()
        elif val == "__CLEAR__":
            cfg[key] = ""
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return cfg


def public_ai_config(cfg: dict) -> dict:
    return {
        "provider": cfg["provider"],
        "gemini_model": cfg["gemini_model"],
        "claude_model": cfg["claude_model"],
        "has_gemini_key": bool(cfg["gemini_api_key"]),
        "has_claude_key": bool(cfg["claude_api_key"]),
        "releases_repo": cfg.get("releases_repo", DEFAULT_RELEASES_REPO),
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
    "sangria",
    "estilo_capitulo",
    "separador_escena",
    "estilo_cabecera",
    "capitular",
    "tema_editorial",
    "portada",
    "fuente_titulos",
    "mostrar_creditos",
    "dedicatoria",
    "epigrafe",
    "agradecimientos",
    "biografia_autor",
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
            val = val[1:-1].replace("\\n", "\n").replace('\\"', '"').replace("\\\\", "\\")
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
    escaped = sval.replace("\\", "\\\\").replace('"', '\\"').replace("\r\n", "\n").replace("\n", "\\n")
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
        if head[:4] == b"RIFF" and head[8:12] == b"WEBP" and len(head) >= 30:
            chunk = head[12:16]
            if chunk == b"VP8X":
                w = int.from_bytes(head[24:27], "little") + 1
                h = int.from_bytes(head[27:30], "little") + 1
                return w, h
            if chunk == b"VP8 ":
                w, h = struct.unpack("<HH", head[26:30])
                return w & 0x3FFF, h & 0x3FFF
            if chunk == b"VP8L":
                bits = struct.unpack("<I", head[21:25])[0]
                w = (bits & 0x3FFF) + 1
                h = ((bits >> 14) & 0x3FFF) + 1
                return w, h
    except Exception:
        return None
    return None


def sanitize_image_filename(raw_name: str, img_dir: Path) -> str:
    # Soporta rutas con / o \ (clientes Windows)
    base = re.split(r"[/\\]", raw_name or "")[-1].strip()
    p = Path(base)
    ext = p.suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise ValueError(f"Formato no permitido ({ext or 'sin extensión'}). Usa PNG, JPG, WebP o SVG.")
    stem = slugify(p.stem) or "imagen"
    candidate = f"{stem}{ext}"
    counter = 2
    while (img_dir / candidate).exists():
        candidate = f"{stem}-{counter}{ext}"
        counter += 1
    return candidate


def list_book_sections(book_dir: Path) -> list[dict]:
    main_typ = book_dir / "04_maquetacion" / "main.typ"
    sections: list[dict] = []
    if main_typ.exists():
        for idx, line in enumerate(main_typ.read_text(encoding="utf-8").splitlines(), start=1):
            m = re.match(r"^(={1,2})\s+(.+)$", line.strip())
            if m:
                sections.append({"linea": idx, "nivel": len(m.group(1)), "titulo": m.group(2).strip()})
    else:
        md_path = book_dir / "02_manuscrito" / "manuscrito.md"
        if md_path.exists():
            for idx, line in enumerate(md_path.read_text(encoding="utf-8").splitlines(), start=1):
                m = re.match(r"^(#{1,2})\s+(.+)$", line.strip())
                if m:
                    sections.append({"linea": idx, "nivel": len(m.group(1)), "titulo": m.group(2).strip()})
    return sections


def _norm_words(text: str) -> str:
    # Limpia marcado ligero de Typst/Markdown, guiones de partición y espacios
    t = re.sub(r"-\s*\n\s*", "", text)
    t = re.sub(r"[*_`#\[\]\"'«»“”()—–-]", " ", t)
    t = re.sub(r"\s+", " ", t).strip().lower()
    return t


def _find_anchor_line(lines: list[str], anchor_text: str, prefer_end: bool = False) -> int | None:
    """Devuelve el índice de línea (0-based) en `lines` que mejor coincide con `anchor_text`."""
    words = _norm_words(anchor_text).split()
    if len(words) < 3:
        return None

    # Construir ventanas candidatas (desde el final si prefer_end, desde el principio si no)
    windows: list[str] = []
    for win_size in (10, 7, 5, 4):
        if len(words) < win_size:
            continue
        if prefer_end:
            for offset in range(0, min(len(words) - win_size + 1, 18), 2):
                end = len(words) - offset
                windows.append(" ".join(words[end - win_size : end]))
        else:
            for offset in range(0, min(len(words) - win_size + 1, 18), 2):
                windows.append(" ".join(words[offset : offset + win_size]))

    norm_lines = [_norm_words(l) for l in lines]
    for needle in windows:
        if len(needle) < 12:
            continue
        # Buscar en línea individual o unión de 2 líneas consecutivas
        for i, nl in enumerate(norm_lines):
            if not nl:
                continue
            if needle in nl:
                return i
            if i + 1 < len(norm_lines) and norm_lines[i + 1]:
                combined = nl + " " + norm_lines[i + 1]
                if needle in combined:
                    return (i + 1) if prefer_end else i
    return None


def _ensure_ilustracion_import(typ_text: str) -> str:
    m = re.search(r'(#import\s+"[^"]*novela\.typ"\s*:\s*)([^\n]+)', typ_text)
    if not m:
        return typ_text
    imports = [s.strip() for s in m.group(2).split(",") if s.strip()]
    if "ilustracion" not in imports:
        imports.append("ilustracion")
        replacement = m.group(1) + ", ".join(imports)
        return typ_text[: m.start()] + replacement + typ_text[m.end() :]
    return typ_text


def insert_image_into_book(book_dir: Path, payload: dict) -> dict:
    slug = book_dir.name
    nombre = Path(re.split(r"[/\\]", str(payload.get("nombre", "")))[-1]).name
    img_path = book_dir / "02_manuscrito" / "imagenes" / nombre
    if not nombre or not img_path.exists():
        raise FileNotFoundError(f"La imagen '{nombre}' no existe en 02_manuscrito/imagenes/.")

    modo = payload.get("modo", "lamina")
    ancho = str(payload.get("ancho", "80%")).strip() or "80%"
    if not re.fullmatch(r"\d{1,3}%", ancho):
        ancho = "80%"
    pie = str(payload.get("pie", "")).strip()
    sangre = bool(payload.get("sangre", False))
    posicion = payload.get("posicion", "despues_pagina")
    ancla_texto = str(payload.get("ancla_texto", "")).strip()
    linea_seccion = payload.get("linea_seccion")
    sincronizar_epub = bool(payload.get("sincronizar_epub", True))
    recompilar = bool(payload.get("recompilar", True))

    meta = parse_simple_yaml(book_dir / "libro.yaml")
    main_typ = ensure_main_typ(book_dir, meta)
    typ_text = main_typ.read_text(encoding="utf-8")
    if modo == "bloque":
        typ_text = _ensure_ilustracion_import(typ_text)

    # Ruta siempre en formato POSIX '/' para Typst en Windows y Linux
    typ_src = f"/libros/{slug}/02_manuscrito/imagenes/{nombre}"
    pie_escaped = pie.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
    if modo == "bloque":
        if pie:
            snippet = f'#ilustracion("{typ_src}", ancho: {ancho}, pie: [{pie_escaped}])'
        else:
            snippet = f'#ilustracion("{typ_src}", ancho: {ancho})'
    else:
        if sangre:
            snippet = f'#lamina("{typ_src}", sangre: true)'
        elif pie:
            snippet = f'#lamina("{typ_src}", pie: [{pie_escaped}])'
        else:
            snippet = f'#lamina("{typ_src}")'

    lines = typ_text.splitlines()
    insert_idx: int | None = None
    section_title = ""

    if posicion == "tras_seccion" and linea_seccion is not None:
        sec_idx = int(linea_seccion) - 1
        if 0 <= sec_idx < len(lines):
            insert_idx = sec_idx + 1
            section_title = re.sub(r"^=+\s*", "", lines[sec_idx]).strip()
    elif posicion in ("antes_pagina", "despues_pagina") and ancla_texto:
        found = _find_anchor_line(lines, ancla_texto, prefer_end=(posicion == "despues_pagina"))
        if found is not None:
            insert_idx = found if posicion == "antes_pagina" else found + 1

    if insert_idx is None:
        return {
            "ok": False,
            "needs_section": True,
            "error": "No se pudo localizar automáticamente el texto de esa página en main.typ. Selecciona un capítulo en «Dónde insertarla».",
        }

    block = ["", snippet, ""]
    new_lines = lines[:insert_idx] + block + lines[insert_idx:]
    main_typ.write_text("\n".join(new_lines) + "\n", encoding="utf-8")

    epub_synced = False
    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
    if sincronizar_epub and md_path.exists():
        md_lines = md_path.read_text(encoding="utf-8").splitlines()
        md_idx: int | None = None
        if section_title:
            norm_sec = _norm_words(section_title)
            for i, ml in enumerate(md_lines):
                if re.match(r"^#{1,2}\s+", ml) and _norm_words(ml) == norm_sec:
                    md_idx = i + 1
                    break
        elif ancla_texto:
            found_md = _find_anchor_line(md_lines, ancla_texto, prefer_end=(posicion == "despues_pagina"))
            if found_md is not None:
                md_idx = found_md if posicion == "antes_pagina" else found_md + 1
        if md_idx is not None:
            md_snippet = f"![{pie}](imagenes/{nombre})"
            new_md = md_lines[:md_idx] + ["", md_snippet, ""] + md_lines[md_idx:]
            md_path.write_text("\n".join(new_md) + "\n", encoding="utf-8")
            epub_synced = True

    append_changelog(
        book_dir,
        f"Insertada imagen `{nombre}` ({modo}) en 04_maquetacion/main.typ"
        + (" y 02_manuscrito/manuscrito.md." if epub_synced else "."),
    )

    comp_res = compile_book(book_dir) if recompilar else None
    return {
        "ok": True,
        "linea": insert_idx + 1,
        "snippet": snippet,
        "epub_sincronizado": epub_synced,
        "compilacion": comp_res,
    }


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
    pandoc_bin = find_tool("pandoc")
    if not pandoc_bin:
        raise RuntimeError("pandoc no está instalado en este equipo.")

    docx = docx_list[0]
    md_dir = book_dir / "02_manuscrito"
    md_dir.mkdir(parents=True, exist_ok=True)
    md_out = md_dir / "manuscrito.md"

    cmd = [
        pandoc_bin,
        str(docx),
        "--from=docx",
        "--to=gfm",
        "--wrap=none",
        f"--extract-media={md_dir}",
        "-o",
        str(md_out),
    ]
    res = subprocess.run(cmd, cwd=DATA_DIR, capture_output=True, text=True, encoding="utf-8", errors="replace")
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


def parse_length_inches(val: str, default: float = 6.0) -> float:
    s = str(val or "").strip().lower()
    m = re.match(r"^([0-9]+(?:\.[0-9]+)?)\s*(in|cm|mm)?$", s)
    if not m:
        return default
    num = float(m.group(1))
    unit = m.group(2) or "cm"
    if unit == "in":
        return num
    if unit == "mm":
        return num / 25.4
    return num / 2.54


def count_pdf_pages(pdf_path: Path) -> int | None:
    """Cuenta las páginas de un PDF sin dependencias externas."""
    if not pdf_path.exists():
        return None
    try:
        raw = pdf_path.read_bytes()
        # Typst genera un árbol /Type /Pages con /Count N
        counts = [int(m.group(1)) for m in re.finditer(rb"/Type\s*/Pages\b[^>]*/Count\s+(\d+)", raw)]
        if counts:
            return max(counts)
        pages = len(re.findall(rb"/Type\s*/Page\b(?!s)", raw))
        return pages if pages > 0 else None
    except Exception:
        return None


def list_book_structure(book_dir: Path, meta: dict[str, str]) -> list[dict]:
    """Devuelve la estructura visual del libro (preliminares, capítulos e imágenes en orden)."""
    items: list[dict] = [{"tipo": "preliminar", "titulo": "Portadilla interior", "linea": None}]
    if str(meta.get("mostrar_creditos", "true")).lower() != "false":
        items.append({"tipo": "preliminar", "titulo": "Créditos / ISBN", "linea": None})
    if meta.get("dedicatoria"):
        items.append({"tipo": "preliminar", "titulo": "Dedicatoria", "linea": None})
    if meta.get("epigrafe"):
        items.append({"tipo": "preliminar", "titulo": "Epígrafe", "linea": None})

    main_typ = book_dir / "04_maquetacion" / "main.typ"
    if main_typ.exists():
        for idx, line in enumerate(main_typ.read_text(encoding="utf-8").splitlines(), start=1):
            s = line.strip()
            m_h = re.match(r"^(={1,2})\s+(.+)$", s)
            if m_h:
                items.append({"tipo": "capitulo" if len(m_h.group(1)) == 1 else "subtitulo", "titulo": m_h.group(2).strip(), "linea": idx})
                continue
            m_im = re.match(r'^#(lamina|ilustracion)\("([^"]+)"', s)
            if m_im:
                fname = Path(re.split(r"[/\\]", m_im.group(2))[-1]).name
                items.append({"tipo": "imagen", "titulo": f"{'Lámina' if m_im.group(1) == 'lamina' else 'Ilustración'}: {fname}", "nombre": fname, "linea": idx})
    else:
        for sec in list_book_sections(book_dir):
            items.append({"tipo": "capitulo" if sec["nivel"] == 1 else "subtitulo", "titulo": sec["titulo"], "linea": sec["linea"]})

    if meta.get("agradecimientos"):
        items.append({"tipo": "final", "titulo": "Agradecimientos", "linea": None})
    if meta.get("biografia_autor"):
        items.append({"tipo": "final", "titulo": "Sobre el autor", "linea": None})
    return items


def build_preflight_report(book_dir: Path) -> dict:
    slug = book_dir.name
    meta = parse_simple_yaml(book_dir / "libro.yaml")
    pdf_path = book_dir / "05_salida" / f"{slug}.pdf"
    epub_path = book_dir / "05_salida" / f"{slug}.epub"
    checks: list[dict] = []

    trim_w_in = parse_length_inches(meta.get("ancho", "6in"), 6.0)
    trim_h_in = parse_length_inches(meta.get("alto", "9in"), 9.0)
    bleed_in = parse_length_inches(meta.get("sangrado", "0mm"), 0.0)
    interior_cm = parse_length_inches(meta.get("margen_interior", "2.2cm"), 2.2 / 2.54) * 2.54

    real_pages = count_pdf_pages(pdf_path)
    est_pages = int(meta["paginas_estimadas"]) if str(meta.get("paginas_estimadas", "")).isdigit() else None
    pages_used = real_pages or est_pages or 0

    # 1. PDF y EPUB compilados
    if pdf_path.exists():
        checks.append({
            "nivel": "ok",
            "titulo": f"PDF listo ({real_pages or '?'} páginas reales)",
            "detalle": f"Corte {trim_w_in*2.54:.1f} × {trim_h_in*2.54:.1f} cm ({trim_w_in:.2f} × {trim_h_in:.2f} in) · Sangrado {bleed_in*25.4:.1f} mm.",
        })
    else:
        checks.append({"nivel": "error", "titulo": "Falta compilar el PDF", "detalle": "Pulsa «Compilar» para generar 05_salida/*.pdf."})

    if epub_path.exists():
        checks.append({"nivel": "ok", "titulo": "EPUB generado", "detalle": f"05_salida/{slug}.epub listo para revisar en Calibre o Kindle."})
    else:
        checks.append({"nivel": "warn", "titulo": "EPUB aún no compilado", "detalle": "Compila para generar el archivo digital."})

    # 2. Margen interior vs KDP mínimo real
    if pages_used >= 24:
        if pages_used > 700:
            min_cm = 2.22
        elif pages_used > 500:
            min_cm = 1.91
        elif pages_used > 300:
            min_cm = 1.59
        elif pages_used > 150:
            min_cm = 1.27
        else:
            min_cm = 0.95
        if interior_cm >= min_cm:
            checks.append({"nivel": "ok", "titulo": f"Margen interior apto para KDP ({interior_cm:.2f} cm)", "detalle": f"Mínimo KDP para {pages_used} páginas: {min_cm} cm."})
        else:
            checks.append({"nivel": "error", "titulo": f"Margen interior insuficiente ({interior_cm:.2f} cm)", "detalle": f"Amazon KDP exige al menos {min_cm} cm para {pages_used} páginas."})

    # 3. Portada EPUB
    portada = meta.get("portada", "").strip()
    if portada and (book_dir / "02_manuscrito" / "imagenes" / portada).exists():
        checks.append({"nivel": "ok", "titulo": "Portada EPUB configurada", "detalle": f"Se incrusta `{portada}` en el EPUB."})
    else:
        checks.append({"nivel": "warn", "titulo": "Sin portada EPUB", "detalle": "Puedes subir una portada en Ficha técnica (Fase 00) para incluirla en el EPUB."})

    # 4. Resolución DPI real de las imágenes
    img_dir = book_dir / "02_manuscrito" / "imagenes"
    low_dpi: list[str] = []
    total_imgs = 0
    if img_dir.exists():
        for p in sorted(img_dir.iterdir()):
            if not p.is_file() or p.name == portada:
                continue
            total_imgs += 1
            dims = read_image_dimensions(p)
            if dims:
                w, h = dims
                dpi = round(min(w / max(trim_w_in, 1.0), h / max(trim_h_in, 1.0)))
                if dpi < 280:
                    low_dpi.append(f"{p.name} (~{dpi} dpi)")
    if total_imgs == 0:
        checks.append({"nivel": "ok", "titulo": "Sin ilustraciones interiores", "detalle": "Libro de solo texto."})
    elif not low_dpi:
        checks.append({"nivel": "ok", "titulo": f"Imágenes listas para imprenta ({total_imgs})", "detalle": "Todas cumplen resolución adecuada para el tamaño de corte."})
    else:
        checks.append({"nivel": "warn", "titulo": f"Revisar resolución en {len(low_dpi)} imagen(es)", "detalle": "Objetivo ≥ 300 dpi a página completa: " + ", ".join(low_dpi[:4])})

    # Calculadora de cubierta KDP (portada + lomo + contraportada + 3.175mm bleed por cada lado)
    cubierta = None
    if pages_used >= 24:
        bleed_cover_mm = 3.175
        trim_w_mm = trim_w_in * 25.4
        trim_h_mm = trim_h_in * 25.4
        spine_crema_mm = pages_used * 0.0635
        spine_blanco_mm = pages_used * 0.0572
        full_h_mm = trim_h_mm + 2 * bleed_cover_mm
        full_w_crema_mm = 2 * trim_w_mm + spine_crema_mm + 2 * bleed_cover_mm
        full_w_blanco_mm = 2 * trim_w_mm + spine_blanco_mm + 2 * bleed_cover_mm
        cubierta = {
            "paginas": pages_used,
            "es_real": bool(real_pages),
            "lomo_crema_mm": round(spine_crema_mm, 1),
            "lomo_blanco_mm": round(spine_blanco_mm, 1),
            "ancho_crema_mm": round(full_w_crema_mm, 1),
            "ancho_blanco_mm": round(full_w_blanco_mm, 1),
            "alto_mm": round(full_h_mm, 1),
            "ancho_crema_in": round(full_w_crema_mm / 25.4, 3),
            "alto_in": round(full_h_mm / 25.4, 3),
        }

    return {"checks": checks, "cubierta": cubierta, "paginas_reales": real_pages}


def build_novela_show_block(book_dir: Path, meta: dict[str, str]) -> str:
    def t_str(val: str) -> str:
        return str(val or "").replace("\\", "\\\\").replace('"', '\\"').replace("\r\n", "\n").replace("\n", "\\n")

    mostrar_cred = str(meta.get("mostrar_creditos", "true")).lower() != "false"
    capitular = str(meta.get("capitular", "false")).lower() == "true"
    estilo_cap = str(meta.get("estilo_capitulo", "clasico")).strip() or "clasico"
    if estilo_cap not in ("clasico", "minimalista", "ornamental"):
        estilo_cap = "clasico"
    estilo_cab = str(meta.get("estilo_cabecera", "clasica")).strip() or "clasica"
    if estilo_cab not in ("clasica", "minimalista", "ninguna"):
        estilo_cab = "clasica"
    sep_escena = str(meta.get("separador_escena", "* * *")).strip() or "* * *"
    sangrado = str(meta.get("sangrado", "0mm")).strip() or "0mm"
    sangria = str(meta.get("sangria", "1.2em")).strip() or "1.2em"

    return (
        "#show: novela.with(\n"
        f'  titulo: "{t_str(meta.get("titulo", book_dir.name))}",\n'
        f'  subtitulo: "{t_str(meta.get("subtitulo", ""))}",\n'
        f'  autor: "{t_str(meta.get("autor", DEFAULT_AUTHOR))}",\n'
        f'  editorial: "{t_str(meta.get("editorial", ""))}",\n'
        f'  isbn-papel: "{t_str(meta.get("isbn_papel", ""))}",\n'
        f'  fecha-publicacion: "{t_str(meta.get("fecha_publicacion", ""))}",\n'
        f'  ancho: {meta.get("ancho", "6in")},\n'
        f'  alto: {meta.get("alto", "9in")},\n'
        f'  sangrado: {sangrado},\n'
        f'  margen-interior: {meta.get("margen_interior", "2.2cm")},\n'
        f'  margen-exterior: {meta.get("margen_exterior", "1.8cm")},\n'
        f'  margen-superior: {meta.get("margen_superior", "2.0cm")},\n'
        f'  margen-inferior: {meta.get("margen_inferior", "2.2cm")},\n'
        f'  fuente-cuerpo: "{t_str(meta.get("fuente_cuerpo", "EB Garamond"))}",\n'
        f'  tamano-cuerpo: {meta.get("tamano_cuerpo", "11pt")},\n'
        f'  interlineado: {meta.get("interlineado", "1.35em")},\n'
        f'  sangria: {sangria},\n'
        f'  estilo-capitulo: "{estilo_cap}",\n'
        f'  separador-escena: "{t_str(sep_escena)}",\n'
        f'  estilo-cabecera: "{estilo_cab}",\n'
        f'  capitular: {"true" if capitular else "false"},\n'
        f'  mostrar-creditos: {"true" if mostrar_cred else "false"},\n'
        f'  dedicatoria: "{t_str(meta.get("dedicatoria", ""))}",\n'
        f'  epigrafe: "{t_str(meta.get("epigrafe", ""))}",\n'
        f'  agradecimientos: "{t_str(meta.get("agradecimientos", ""))}",\n'
        f'  biografia-autor: "{t_str(meta.get("biografia_autor", ""))}",\n'
        ")"
    )


def ensure_main_typ(book_dir: Path, meta: dict[str, str], force: bool = False) -> Path:
    maquetacion_dir = book_dir / "04_maquetacion"
    maquetacion_dir.mkdir(parents=True, exist_ok=True)
    main_typ = maquetacion_dir / "main.typ"
    if main_typ.exists() and not force:
        return main_typ
    if main_typ.exists() and force:
        try:
            shutil.copy2(main_typ, maquetacion_dir / "main.typ.bak")
        except Exception:
            pass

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
                    fname = Path(re.split(r"[/\\]", src)[-1]).name
                    src = f"/libros/{book_dir.name}/02_manuscrito/imagenes/{fname}"
                    pie = m_alt.group(1) if m_alt and m_alt.group(1) else ""
                    if pie:
                        body_lines.append(f'#lamina("{src}", pie: [{pie}])')
                    else:
                        body_lines.append(f'#lamina("{src}")')
            elif re.match(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$", line.strip()):
                m_md = re.match(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$", line.strip())
                pie = m_md.group(1).strip()
                fname = Path(re.split(r"[/\\]", m_md.group(2).strip())[-1]).name
                src = f"/libros/{book_dir.name}/02_manuscrito/imagenes/{fname}"
                if pie:
                    body_lines.append(f'#lamina("{src}", pie: [{pie}])')
                else:
                    body_lines.append(f'#lamina("{src}")')
            else:
                body_lines.append(line)

    content = (
        '#import "../../../plantillas/novela.typ": novela, lamina, ilustracion, escena\n\n'
        + build_novela_show_block(book_dir, meta)
        + "\n\n"
        + "\n".join(body_lines)
        + "\n"
    )
    main_typ.write_text(content, encoding="utf-8")
    return main_typ


def compile_book(book_dir: Path) -> dict:
    slug = book_dir.name
    meta = parse_simple_yaml(book_dir / "libro.yaml")
    out_dir = book_dir / "05_salida"
    out_dir.mkdir(parents=True, exist_ok=True)
    sync_plantillas()
    logs: list[str] = []
    epub_ok = False
    pdf_ok = False

    pandoc_bin = find_tool("pandoc")
    manuscrito = book_dir / "02_manuscrito" / "manuscrito.md"
    if manuscrito.exists() and pandoc_bin:
        epub_out = out_dir / f"{slug}.epub"
        cmd = [
            pandoc_bin,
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
        ]
        portada = meta.get("portada", "").strip()
        if portada:
            portada_path = book_dir / "02_manuscrito" / "imagenes" / portada
            if portada_path.exists():
                cmd.extend(["--epub-cover-image", str(portada_path)])
        cmd.extend(["-o", str(epub_out)])
        try:
            res = subprocess.run(cmd, cwd=DATA_DIR, capture_output=True, text=True, encoding="utf-8", errors="replace")
            if res.returncode == 0:
                epub_ok = True
                logs.append(f"EPUB generado: 05_salida/{slug}.epub")
            else:
                logs.append(f"Error EPUB: {res.stderr.strip()}")
        except PermissionError:
            logs.append("Error EPUB: el archivo está abierto en otro programa. Ciérralo e inténtalo de nuevo.")
    else:
        logs.append("EPUB omitido (falta manuscrito.md o pandoc).")

    typst_bin = find_tool("typst")
    if typst_bin:
        main_typ = ensure_main_typ(book_dir, meta)
        # Retrocompatibilidad: asegurar que #import incluya ilustracion sin tocar el cuerpo
        try:
            old_typ = main_typ.read_text(encoding="utf-8")
            upgraded_typ = _ensure_ilustracion_import(old_typ)
            if upgraded_typ != old_typ:
                main_typ.write_text(upgraded_typ, encoding="utf-8")
        except Exception:
            pass
        pdf_out = out_dir / f"{slug}.pdf"
        cmd = [typst_bin, "compile", "--root", str(DATA_DIR)]
        if FONTS_DIR.exists():
            cmd.extend(["--font-path", str(FONTS_DIR)])
        cmd.extend([str(main_typ), str(pdf_out)])
        try:
            res = subprocess.run(cmd, cwd=DATA_DIR, capture_output=True, text=True, encoding="utf-8", errors="replace")
            if res.returncode == 0:
                pdf_ok = True
                logs.append(f"PDF generado: 05_salida/{slug}.pdf")
            else:
                err_txt = res.stderr.strip()
                if "Access is denied" in err_txt or "permission denied" in err_txt.lower() or "being used by another process" in err_txt.lower():
                    logs.append("Error PDF: cierra el PDF en visores externos (Adobe Reader, etc.) e inténtalo de nuevo.")
                else:
                    logs.append(f"Error PDF: {err_txt}")
        except PermissionError:
            logs.append("Error PDF: el archivo está abierto en otro programa. Ciérralo e inténtalo de nuevo.")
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


def sync_ficha_to_main_typ(book_dir: Path, meta: dict[str, str]) -> bool:
    """Actualiza el bloque #show: novela.with(...) en main.typ si ya existe, sin tocar el cuerpo ni láminas."""
    main_typ = book_dir / "04_maquetacion" / "main.typ"
    if not main_typ.exists():
        return False
    text = main_typ.read_text(encoding="utf-8")
    new_show = build_novela_show_block(book_dir, meta)
    updated, count = re.subn(r"#show:\s*novela\.with\([\s\S]*?\n\)", new_show, text, count=1)
    if count > 0 and updated != text:
        main_typ.write_text(updated, encoding="utf-8")
        return True
    return False


def import_from_google_docs(book_dir: Path, raw_url: str) -> dict:
    """Descarga un Google Doc público/compartido como .docx en 01_original/ y lo importa a Markdown."""
    url = (raw_url or "").strip()
    if not url:
        raise ValueError("Pega primero un enlace de Google Docs o Google Drive.")

    m_doc = re.search(r"docs\.google\.com/document/d/([a-zA-Z0-9_-]+)", url)
    m_file = re.search(r"drive\.google\.com/file/d/([a-zA-Z0-9_-]+)", url)
    m_open = re.search(r"drive\.google\.com/open\?id=([a-zA-Z0-9_-]+)", url)

    if m_doc:
        doc_id = m_doc.group(1)
        export_url = f"https://docs.google.com/document/d/{doc_id}/export?format=docx"
    elif m_file or m_open:
        doc_id = (m_file or m_open).group(1)
        export_url = f"https://drive.google.com/uc?export=download&id={doc_id}"
    else:
        raise ValueError(
            "El enlace no parece ser de un documento de Google Docs ni de un archivo de Drive. "
            "Abre el documento en Google Docs y copia su enlace desde la barra del navegador."
        )

    req = urllib.request.Request(
        export_url,
        headers={"User-Agent": f"MaquetadorEditorial/{APP_VERSION}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = resp.read()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            return {
                "ok": False,
                "needs_permission": True,
                "doc_url": url,
                "error": "No se puede descargar porque el documento es privado o requiere inicio de sesión en Google.",
            }
        raise RuntimeError(f"Error al descargar desde Google Drive (HTTP {e.code}).")
    except Exception as e:
        raise RuntimeError(f"No se pudo conectar con Google Drive: {e}")

    # Los archivos .docx son contenedores ZIP (empiezan por PK\x03\x04)
    if not data.startswith(b"PK\x03\x04"):
        return {
            "ok": False,
            "needs_permission": True,
            "doc_url": url,
            "error": "Google devolvió una página de acceso en lugar del documento .docx (el archivo es privado).",
        }

    orig_dir = book_dir / "01_original"
    orig_dir.mkdir(parents=True, exist_ok=True)
    fname = f"{book_dir.name}-gdocs.docx"
    (orig_dir / fname).write_bytes(data)

    # Guardar enlace en libro.yaml
    meta = parse_simple_yaml(book_dir / "libro.yaml")
    meta["drive_url"] = url
    (book_dir / "libro.yaml").write_text(dump_simple_yaml(meta), encoding="utf-8")

    # Importar a Markdown automáticamente
    imp = import_docx(book_dir)
    return {"ok": True, "filename": fname, "bytes": len(data), **imp}


def get_paths_info(slug: str | None = None) -> dict:
    info: dict = {
        "data_dir": str(DATA_DIR),
        "app_dir": str(APP_DIR),
        "libros_dir": str(LIBROS_DIR),
        "config_path": str(CONFIG_PATH),
        "log_path": str(DATA_DIR / "maquetador.log"),
        "version": APP_VERSION,
        "modo": "instalado" if IS_FROZEN else "desarrollo",
        "libro": None,
    }
    if slug:
        book_dir = safe_book_dir(slug)
        if book_dir.exists():
            def folder_entry(rel: str, label: str, desc: str) -> dict:
                p = book_dir / rel
                count = sum(1 for f in p.iterdir() if f.is_file()) if p.exists() else 0
                return {"clave": rel, "titulo": label, "descripcion": desc, "ruta": str(p), "existe": p.exists(), "archivos": count}

            info["libro"] = {
                "slug": slug,
                "ruta": str(book_dir),
                "ficha_path": str(book_dir / "libro.yaml"),
                "carpetas": [
                    folder_entry("01_original", "01_original", "Copia intacta del .docx original"),
                    folder_entry("02_manuscrito", "02_manuscrito", "Texto limpio en Markdown (manuscrito.md)"),
                    folder_entry("02_manuscrito/imagenes", "02_manuscrito/imagenes", "Mapas e ilustraciones del libro"),
                    folder_entry("03_revisiones", "03_revisiones", "Informes editoriales y notas de galeradas"),
                    folder_entry("04_maquetacion", "04_maquetacion", "Plantilla y código Typst (main.typ)"),
                    folder_entry("05_salida", "05_salida", "PDF imprenta y EPUB listos para KDP"),
                ],
            }
    return info


def open_local_folder(raw_path: str) -> str:
    """Abre una carpeta o el directorio padre de un archivo en el explorador del sistema (solo dentro de DATA_DIR)."""
    target = Path(raw_path).resolve()
    data_root = DATA_DIR.resolve()
    if target != data_root and data_root not in target.parents:
        raise PermissionError("Solo se pueden abrir carpetas dentro de la biblioteca de Maquetador Editorial.")
    if target.is_file():
        target = target.parent
    target.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        os.startfile(str(target))  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(target)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        subprocess.Popen(["xdg-open", str(target)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return str(target)


class MaquetadorHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        # Seguro incluso en Windows PyInstaller (console=False donde sys.stderr puede ser None)
        stream = sys.stderr
        if stream is not None:
            try:
                stream.write(f"[maquetador] {self.command} {self.path}\n")
                stream.flush()
            except Exception:
                pass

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
            ui_root = UI_DIR.resolve()
            if target == ui_root or ui_root in target.parents:
                self.send_file(target)
                return
            self.send_json({"error": "No permitido"}, 403)
            return

        try:
            if path == "/api/update/check":
                self.send_json(check_for_updates())
                return

            if path == "/api/rutas":
                qs = urllib.parse.parse_qs(parsed.query)
                slug_q = qs.get("slug", [None])[0]
                self.send_json(get_paths_info(slug_q))
                return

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
                        "pandoc": bool(find_tool("pandoc")),
                        "typst": bool(find_tool("typst")),
                    },
                    "defaults": {"autor": DEFAULT_AUTHOR, "idioma": DEFAULT_LANG},
                    "version": APP_VERSION,
                    "data_dir": str(DATA_DIR),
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
                    meta = parse_simple_yaml(book_dir / "libro.yaml")
                    trim_w_in = parse_length_inches(meta.get("ancho", "6in"), 6.0)
                    trim_h_in = parse_length_inches(meta.get("alto", "9in"), 9.0)
                    img_dir = book_dir / "02_manuscrito" / "imagenes"
                    items = []
                    if img_dir.exists():
                        for p in sorted(img_dir.iterdir()):
                            if not p.is_file():
                                continue
                            dims = read_image_dimensions(p)
                            w, h = dims if dims else (0, 0)
                            dpi_real = round(min(w / max(trim_w_in, 1.0), h / max(trim_h_in, 1.0))) if dims else None
                            items.append({
                                "nombre": p.name,
                                "bytes": p.stat().st_size,
                                "ancho_px": w,
                                "alto_px": h,
                                "dpi_estimado": dpi_real,
                                "apta_300dpi": (dpi_real >= 280) if dpi_real is not None else None,
                                "url": f"/api/libros/{slug}/imagen/{urllib.parse.quote(p.name)}",
                            })
                    main_typ_path = book_dir / "04_maquetacion" / "main.typ"
                    md_path = book_dir / "02_manuscrito" / "manuscrito.md"
                    manuscrito_mas_reciente = (
                        md_path.exists()
                        and main_typ_path.exists()
                        and (md_path.stat().st_mtime > main_typ_path.stat().st_mtime + 1.0)
                    )
                    self.send_json({
                        "imagenes": items,
                        "main_typ": main_typ_path.read_text(encoding="utf-8") if main_typ_path.exists() else "",
                        "manuscrito_mas_reciente": manuscrito_mas_reciente,
                        "estructura": list_book_structure(book_dir, meta),
                    })
                    return

                if sub == "preflight":
                    self.send_json(build_preflight_report(book_dir))
                    return

                if sub == "imagen" and len(parts) >= 5:
                    fname = Path(urllib.parse.unquote(parts[4])).name
                    self.send_file(book_dir / "02_manuscrito" / "imagenes" / fname)
                    return

                if sub == "secciones":
                    self.send_json({"secciones": list_book_sections(book_dir)})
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
            if path == "/api/shutdown":
                self.send_json({"ok": True})
                threading.Timer(0.2, self.server.shutdown).start()
                return

            if path == "/api/update/install":
                body = self.read_json_body()
                url = str(body.get("asset_url", "")).strip()
                name = str(body.get("asset_name", "")).strip()
                sha_url = str(body.get("sha256_url", "")).strip()
                res = download_and_launch_update(url, name, self.server, sha256_url=sha_url)
                self.send_json(res)
                return

            if path == "/api/abrir-carpeta":
                body = self.read_json_body()
                opened = open_local_folder(str(body.get("ruta", "")))
                self.send_json({"ok": True, "ruta": opened})
                return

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
                raise RuntimeError("No hay ninguna API de IA configurada. Añade tu clave de Gemini o Claude en Ajustes IA.")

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

                if sub == "importar-gdocs":
                    body = self.read_json_body()
                    res = import_from_google_docs(book_dir, str(body.get("url", "")))
                    self.send_json(res, 200 if res.get("ok") else 403)
                    return

                if sub == "compilar":
                    self.send_json(compile_book(book_dir))
                    return

                if sub == "regenerar-typ":
                    meta = parse_simple_yaml(book_dir / "libro.yaml")
                    main_typ = ensure_main_typ(book_dir, meta, force=True)
                    append_changelog(book_dir, "Regenerado 04_maquetacion/main.typ desde 02_manuscrito/manuscrito.md (backup en main.typ.bak).")
                    self.send_json({"ok": True, "main_typ": main_typ.read_text(encoding="utf-8")})
                    return

                if sub == "portada":
                    qs = urllib.parse.parse_qs(parsed.query)
                    raw_name = qs.get("filename", ["portada.jpg"])[0]
                    length = int(self.headers.get("Content-Length", "0"))
                    if length <= 0 or length > MAX_IMAGE_BYTES:
                        raise ValueError("Portada vacía o mayor de 25 MB.")
                    data = self.rfile.read(length)
                    img_dir = book_dir / "02_manuscrito" / "imagenes"
                    img_dir.mkdir(parents=True, exist_ok=True)
                    safe_name = sanitize_image_filename("portada-" + Path(re.split(r"[/\\]", raw_name)[-1]).name, img_dir)
                    target = img_dir / safe_name
                    target.write_bytes(data)
                    meta = parse_simple_yaml(book_dir / "libro.yaml")
                    meta["portada"] = safe_name
                    (book_dir / "libro.yaml").write_text(dump_simple_yaml(meta), encoding="utf-8")
                    append_changelog(book_dir, f"Configurada portada EPUB: `{safe_name}`.")
                    self.send_json({
                        "ok": True,
                        "portada": safe_name,
                        "url": f"/api/libros/{slug}/imagen/{urllib.parse.quote(safe_name)}",
                    })
                    return

                if sub == "imagenes" and len(parts) >= 5 and parts[4] == "subir":
                    qs = urllib.parse.parse_qs(parsed.query)
                    raw_name = qs.get("filename", ["imagen.png"])[0]
                    length = int(self.headers.get("Content-Length", "0"))
                    if length <= 0:
                        raise ValueError("El archivo de imagen está vacío.")
                    if length > MAX_IMAGE_BYTES:
                        raise ValueError("La imagen supera el límite de 25 MB.")
                    data = self.rfile.read(length)
                    img_dir = book_dir / "02_manuscrito" / "imagenes"
                    img_dir.mkdir(parents=True, exist_ok=True)
                    safe_name = sanitize_image_filename(raw_name, img_dir)
                    target = img_dir / safe_name
                    target.write_bytes(data)
                    dims = read_image_dimensions(target)
                    w, h = dims if dims else (0, 0)
                    append_changelog(book_dir, f"Subida imagen `{safe_name}` a 02_manuscrito/imagenes/.")
                    self.send_json({
                        "ok": True,
                        "imagen": {
                            "nombre": safe_name,
                            "bytes": len(data),
                            "ancho_px": w,
                            "alto_px": h,
                            "apta_300dpi": (w >= 1400 or h >= 1400) if dims else None,
                            "url": f"/api/libros/{slug}/imagen/{urllib.parse.quote(safe_name)}",
                        },
                    })
                    return

                if sub == "imagenes" and len(parts) >= 5 and parts[4] == "insertar":
                    body = self.read_json_body()
                    res = insert_image_into_book(book_dir, body)
                    self.send_json(res, 200 if res.get("ok") else 422)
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
                    if cfg["provider"] not in ("gemini", "claude"):
                        raise RuntimeError("No hay ninguna API de IA configurada. Configura Gemini o Claude en Ajustes IA.")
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

            if parsed.path == "/api/data-dir":
                body = self.read_json_body()
                new_dir = set_custom_data_dir(str(body.get("data_dir", "")))
                self.send_json({"ok": True, "data_dir": str(new_dir), "rutas": get_paths_info()})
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
                    synced = sync_ficha_to_main_typ(book_dir, ficha)
                    append_changelog(
                        book_dir,
                        "Actualizada ficha técnica (libro.yaml" + (" y sincronizado main.typ)." if synced else ")."),
                    )
                    self.send_json({"ok": True, "main_typ_sincronizado": synced})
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

                if sub == "secciones":
                    self.send_json({"secciones": list_book_sections(book_dir)})
                    return

                if sub == "galeradas":
                    write_galeradas(book_dir, body.get("notas", []))
                    self.send_json({"ok": True})
                    return

            self.send_json({"error": "Ruta no encontrada"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)


    def do_DELETE(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        try:
            if len(parts) >= 5 and parts[0] == "api" and parts[1] == "libros" and parts[3] == "imagenes":
                slug = urllib.parse.unquote(parts[2])
                book_dir = safe_book_dir(slug)
                if not book_dir.exists():
                    self.send_json({"error": "Libro no encontrado"}, 404)
                    return
                fname = Path(re.split(r"[/\\]", urllib.parse.unquote(parts[4]))[-1]).name
                img_dir = (book_dir / "02_manuscrito" / "imagenes").resolve()
                target = (img_dir / fname).resolve()
                if target.parent != img_dir or not target.exists():
                    self.send_json({"error": "Imagen no encontrada"}, 404)
                    return
                target.unlink()
                append_changelog(book_dir, f"Eliminada imagen `{fname}` de 02_manuscrito/imagenes/.")
                self.send_json({"ok": True})
                return
            self.send_json({"error": "Ruta no encontrada"}, 404)
        except Exception as exc:
            self.send_json({"error": str(exc)}, 400)


def _parse_semver(v: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", v or "")
    return tuple(int(n) for n in nums[:3]) or (0, 0, 0)


def check_for_updates() -> dict:
    cfg = load_ai_config()
    repo = cfg.get("releases_repo") or DEFAULT_RELEASES_REPO
    url = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/vnd.github+json", "User-Agent": f"MaquetadorEditorial/{APP_VERSION}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return {"actual": APP_VERSION, "disponible": False, "repo": repo}

    latest_tag = str(rel.get("tag_name", "")).lstrip("v").strip()
    has_update = _parse_semver(latest_tag) > _parse_semver(APP_VERSION)
    want_ext = ".exe" if os.name == "nt" else ".deb"
    asset_url = ""
    asset_name = ""
    sha256_url = ""
    for a in rel.get("assets", []):
        aname = str(a.get("name", ""))
        if aname.lower().endswith(want_ext):
            asset_url = str(a.get("browser_download_url", ""))
            asset_name = aname
        elif aname.lower() == "sha256sums.txt":
            sha256_url = str(a.get("browser_download_url", ""))
    return {
        "actual": APP_VERSION,
        "ultima": latest_tag or APP_VERSION,
        "disponible": has_update and bool(asset_url),
        "asset_url": asset_url,
        "asset_name": asset_name,
        "sha256_url": sha256_url,
        "release_url": str(rel.get("html_url", "")),
        "notas": str(rel.get("body", ""))[:1200],
        "repo": repo,
        "plataforma": "windows" if os.name == "nt" else platform.system().lower(),
    }


def download_and_launch_update(asset_url: str, asset_name: str, server: ThreadingHTTPServer, sha256_url: str = "") -> dict:
    if not asset_url.startswith("https://github.com/"):
        raise ValueError("URL de actualización no válida.")
    backup_dir = create_upgrade_backup(f"pre-update-from-{APP_VERSION}")
    safe_name = Path(re.split(r"[/\\]", asset_name or "update")[-1]).name
    if os.name == "nt":
        dest = Path(tempfile.gettempdir()) / safe_name
    else:
        dl = Path.home() / ("Descargas" if (Path.home() / "Descargas").exists() else "Downloads")
        dl.mkdir(parents=True, exist_ok=True)
        dest = dl / safe_name

    req = urllib.request.Request(asset_url, headers={"User-Agent": f"MaquetadorEditorial/{APP_VERSION}"})
    with urllib.request.urlopen(req, timeout=180) as resp:
        payload = resp.read()
    if not payload:
        raise RuntimeError("El archivo descargado está vacío.")

    # Verificar integridad SHA-256 si existe SHA256SUMS.txt en la release
    if sha256_url and sha256_url.startswith("https://github.com/"):
        req_sha = urllib.request.Request(sha256_url, headers={"User-Agent": f"MaquetadorEditorial/{APP_VERSION}"})
        with urllib.request.urlopen(req_sha, timeout=30) as rsha:
            sums_txt = rsha.read().decode("utf-8", errors="ignore")
        expected = ""
        for line in sums_txt.splitlines():
            parts_s = line.strip().split()
            if len(parts_s) >= 2 and parts_s[-1].lstrip("*").endswith(safe_name):
                expected = parts_s[0].lower()
                break
        if expected:
            actual = hashlib.sha256(payload).hexdigest().lower()
            if actual != expected:
                raise RuntimeError("Error de integridad SHA-256 en la descarga. Actualización cancelada por seguridad.")

    dest.write_bytes(payload)
    bkp_note = f" (backup en {backup_dir.name})" if backup_dir else ""

    if os.name == "nt" and dest.suffix.lower() == ".exe":
        subprocess.Popen([str(dest), "/SILENT", "/CLOSEAPPLICATIONS", "/RESTARTAPPLICATIONS"], close_fds=True)
        threading.Timer(1.2, server.shutdown).start()
        return {"ok": True, "mensaje": f"Instalador verificado e iniciado{bkp_note}. La app se reiniciará actualizada.", "archivo": str(dest)}

    # Ubuntu / Linux: instalar con diálogo gráfico de contraseña (pkexec) o abrir con gestor de software
    if dest.suffix.lower() == ".deb":
        pkexec = shutil.which("pkexec")
        if pkexec:
            cmd = (
                f"{pkexec} dpkg -i {json.dumps(str(dest))} && "
                "nohup /usr/bin/maquetador-editorial >/dev/null 2>&1 &"
            )
            subprocess.Popen(["sh", "-c", cmd], close_fds=True)
            threading.Timer(1.5, server.shutdown).start()
            return {
                "ok": True,
                "mensaje": f"Actualización verificada{bkp_note}. Introduce tu contraseña en la ventana del sistema para instalar y reiniciar la app.",
                "archivo": str(dest),
            }
        xdg = shutil.which("xdg-open")
        if xdg:
            subprocess.Popen([xdg, str(dest)], close_fds=True)
            return {
                "ok": True,
                "mensaje": f"Paquete verificado{bkp_note}. Se ha abierto el instalador del sistema para completar la actualización.",
                "archivo": str(dest),
            }

    return {
        "ok": True,
        "mensaje": f"Paquete verificado y descargado en {dest}{bkp_note}. Instálalo con: sudo apt install \"{dest}\"",
        "archivo": str(dest),
    }


def open_app_window(url: str) -> None:
    """Abre una ventana propia sin barra de navegador usando Edge/Chrome en modo --app, con fallback al navegador."""
    candidates: list[str] = []
    if os.name == "nt":
        prog_x86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
        prog = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        local = os.environ.get("LOCALAPPDATA", "")
        candidates = [
            os.path.join(prog_x86, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(prog, "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(prog, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(prog_x86, "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
        ]
    else:
        for cmd in ("google-chrome", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"):
            found = shutil.which(cmd)
            if found:
                candidates.append(found)

    for exe in candidates:
        if exe and Path(exe).exists():
            try:
                subprocess.Popen(
                    [exe, f"--app={url}", "--window-size=1360,860"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except Exception:
                continue
    webbrowser.open(url)


def _setup_logging() -> None:
    """En modo instalado (especialmente Windows console=False), redirige stdout/stderr a DATA_DIR/maquetador.log."""
    if IS_FROZEN or sys.stdout is None or sys.stderr is None:
        try:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            log_path = DATA_DIR / "maquetador.log"
            # Truncar si supera 2 MB para no crecer indefinidamente
            mode = "w" if (log_path.exists() and log_path.stat().st_size > 2 * 1024 * 1024) else "a"
            log_file = open(log_path, mode, encoding="utf-8", buffering=1)
            sys.stdout = log_file
            sys.stderr = log_file
        except Exception:
            pass


def _try_takeover_old_instance(url: str) -> bool:
    """Si en el puerto hay una versión distinta corriendo, le pide cerrarse para arrancar la nueva."""
    try:
        with urllib.request.urlopen(f"{url}/api/libros", timeout=2) as r:
            info = json.loads(r.read().decode("utf-8"))
        running_ver = str(info.get("version", "")).strip()
        if running_ver and running_ver == APP_VERSION:
            return False
        req = urllib.request.Request(f"{url}/api/shutdown", data=b"{}", method="POST")
        with urllib.request.urlopen(req, timeout=2):
            pass
        return True
    except Exception:
        return False


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    _setup_logging()
    run_startup_migration_guard()
    sync_plantillas()
    open_browser = "--no-browser" not in sys.argv
    url = f"http://127.0.0.1:{PORT}"
    server = None
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), MaquetadorHandler)
    except OSError:
        if _try_takeover_old_instance(url):
            import time
            for _ in range(15):
                time.sleep(0.2)
                try:
                    server = ThreadingHTTPServer(("127.0.0.1", PORT), MaquetadorHandler)
                    break
                except OSError:
                    continue
        if server is None:
            # Misma versión ya escuchando en el puerto: abrimos la ventana directamente
            if open_browser:
                open_app_window(url)
            return
    print(f"Maquetador Editorial v{APP_VERSION} activo en {url} (datos: {DATA_DIR})")
    if open_browser:
        open_app_window(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServidor detenido.")
        server.server_close()


if __name__ == "__main__":
    main()
