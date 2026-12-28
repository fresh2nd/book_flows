use crate::paths::{AppPaths, DEFAULT_AUTHOR, DEFAULT_LANG};
use chrono::{DateTime, Local};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const YAML_KEYS_ORDER: &[&str] = &[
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
];

pub fn slugify(text: &str) -> String {
    let mut s = text.trim().to_lowercase();
    for (k, v) in [
        ("á", "a"),
        ("é", "e"),
        ("í", "i"),
        ("ó", "o"),
        ("ú", "u"),
        ("ü", "u"),
        ("ñ", "n"),
    ] {
        s = s.replace(k, v);
    }
    let re = Regex::new(r"[^a-z0-9]+").unwrap();
    let res = re.replace_all(&s, "-").trim_matches('-').to_string();
    if res.is_empty() {
        "libro-nuevo".into()
    } else {
        res
    }
}

pub fn parse_simple_yaml(path: &Path) -> BTreeMap<String, String> {
    let mut data = BTreeMap::new();
    let Ok(text) = fs::read_to_string(path) else {
        return data;
    };
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim().to_string();
        let mut val = v.trim().to_string();
        if val.starts_with('"') && val.ends_with('"') && val.len() >= 2 {
            val = val[1..val.len() - 1]
                .replace("\\n", "\n")
                .replace("\\\"", "\"")
                .replace("\\\\", "\\");
        } else if val.contains('#') {
            if val.starts_with('"') {
                if let Some(end_q) = val[1..].find('"') {
                    val = val[1..1 + end_q].to_string();
                }
            } else {
                val = val.split('#').next().unwrap_or("").trim().to_string();
            }
        }
        data.insert(key, val);
    }
    data
}

fn format_yaml_kv(key: &str, val: &str) -> String {
    let sval = val.trim();
    let is_digits = !sval.is_empty() && sval.chars().all(|c| c.is_ascii_digit());
    if sval == "true" || sval == "false" || is_digits {
        return format!("{key}: {sval}");
    }
    let escaped = sval
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace("\r\n", "\n")
        .replace('\n', "\\n");
    format!("{key}: \"{escaped}\"")
}

pub fn dump_simple_yaml(data: &BTreeMap<String, String>) -> String {
    let mut lines = vec!["# Ficha técnica y configuración de maquetación".to_string()];
    let mut seen = std::collections::HashSet::new();
    for &key in YAML_KEYS_ORDER {
        if let Some(val) = data.get(key) {
            lines.push(format_yaml_kv(key, val));
            seen.insert(key.to_string());
        }
    }
    for (key, val) in data {
        if !seen.contains(key) {
            lines.push(format_yaml_kv(key, val));
        }
    }
    lines.join("\n") + "\n"
}

pub fn value_to_yaml_map(val: &Value) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    if let Some(obj) = val.as_object() {
        for (k, v) in obj {
            let s = match v {
                Value::Bool(b) => if *b { "true".into() } else { "false".into() },
                Value::Number(n) => n.to_string(),
                Value::String(st) => st.clone(),
                Value::Null => String::new(),
                other => other.to_string(),
            };
            map.insert(k.clone(), s);
        }
    }
    map
}

pub fn append_changelog(book_dir: &Path, entry: &str) {
    let cl = book_dir.join("CHANGELOG.md");
    let today = Local::now().format("%d/%m/%Y").to_string();
    let header = format!("## {today}");
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let mut text = fs::read_to_string(&cl).unwrap_or_else(|_| format!("# Changelog — {slug}\n"));
    if text.contains(&header) {
        text = format!("{}\n- {entry}\n", text.trim_end());
    } else {
        text = format!("{}\n\n{header}\n- {entry}\n", text.trim_end());
    }
    let _ = fs::write(&cl, text);
}

fn read_phase(book_dir: &Path) -> String {
    let estado = book_dir.join("ESTADO.md");
    if let Ok(txt) = fs::read_to_string(estado) {
        let re = Regex::new(r"\*\*Fase actual\*\*:\s*(.+)").unwrap();
        if let Some(caps) = re.captures(&txt) {
            return caps[1].trim().to_string();
        }
    }
    "Fase 0 — Alta y ficha técnica".into()
}

pub fn list_books(paths: &AppPaths) -> Vec<Value> {
    let _ = fs::create_dir_all(&paths.libros_dir);
    let mut dirs_vec: Vec<PathBuf> = fs::read_dir(&paths.libros_dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_dir()
                        && !p
                            .file_name()
                            .map(|n| n.to_string_lossy().starts_with('.'))
                            .unwrap_or(true)
                })
                .collect()
        })
        .unwrap_or_default();
    dirs_vec.sort();

    let mut books = Vec::new();
    for item in dirs_vec {
        let slug = item.file_name().unwrap().to_string_lossy().to_string();
        let meta = parse_simple_yaml(&item.join("libro.yaml"));
        let orig_dir = item.join("01_original");
        let mut docx_files: Vec<String> = fs::read_dir(&orig_dir)
            .map(|it| {
                it.flatten()
                    .filter_map(|e| {
                        let p = e.path();
                        if p.extension().and_then(|s| s.to_str()).map(|s| s.eq_ignore_ascii_case("docx")).unwrap_or(false) {
                            Some(p.file_name()?.to_string_lossy().to_string())
                        } else {
                            None
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        docx_files.sort();

        let md_exists = item.join("02_manuscrito").join("manuscrito.md").exists();
        let pdf_path = item.join("05_salida").join(format!("{slug}.pdf"));
        let pdf_exists = pdf_path.exists();
        let epub_exists = item.join("05_salida").join(format!("{slug}.epub")).exists();
        let ultima_compilacion_pdf = if pdf_exists {
            pdf_path
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .map(|st| {
                    let dt: DateTime<Local> = st.into();
                    dt.format("%d/%m/%Y %H:%M").to_string()
                })
                .unwrap_or_default()
        } else {
            String::new()
        };

        let rev_dir = item.join("03_revisiones");
        let rev_done = ["ortotipografia", "ortografia", "referencias", "estilo"]
            .iter()
            .filter(|t| {
                rev_dir
                    .join(format!("{t}.md"))
                    .metadata()
                    .map(|m| m.len() > 0)
                    .unwrap_or(false)
            })
            .count();

        books.push(json!({
            "slug": slug,
            "titulo": meta.get("titulo").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| slug.clone()),
            "subtitulo": meta.get("subtitulo").cloned().unwrap_or_default(),
            "autor": meta.get("autor").filter(|s| !s.is_empty()).cloned().unwrap_or_else(|| DEFAULT_AUTHOR.into()),
            "formato": meta.get("formato").cloned().unwrap_or_else(|| "6x9in".into()),
            "sangrado": meta.get("sangrado").cloned().unwrap_or_else(|| "0.125in".into()),
            "fuente_cuerpo": meta.get("fuente_cuerpo").cloned().unwrap_or_else(|| "EB Garamond".into()),
            "tamano_cuerpo": meta.get("tamano_cuerpo").cloned().unwrap_or_else(|| "11pt".into()),
            "paginas_estimadas": meta.get("paginas_estimadas").cloned().unwrap_or_default(),
            "fase": read_phase(&item),
            "tiene_docx": !docx_files.is_empty(),
            "docx_files": docx_files,
            "tiene_manuscrito": md_exists,
            "tiene_pdf": pdf_exists,
            "tiene_epub": epub_exists,
            "ultima_compilacion_pdf": ultima_compilacion_pdf,
            "revisiones_completadas": rev_done,
        }));
    }
    books
}

pub fn create_book(paths: &AppPaths, titulo: &str, slug_raw: Option<&str>) -> Result<Value, String> {
    let slug = slugify(slug_raw.filter(|s| !s.trim().is_empty()).unwrap_or(titulo));
    let book_dir = paths.libros_dir.join(&slug);
    if book_dir.exists() {
        return Err(format!("Ya existe el libro '{slug}'"));
    }
    for sub in [
        "01_original",
        "02_manuscrito/imagenes",
        "03_revisiones",
        "04_maquetacion",
        "05_salida",
    ] {
        fs::create_dir_all(book_dir.join(sub)).map_err(|e| e.to_string())?;
    }

    let mut meta = parse_simple_yaml(&paths.plantillas_dir.join("libro.yaml.ejemplo"));
    let clean_title = if titulo.trim().is_empty() {
        "Título de la Novela".to_string()
    } else {
        titulo.trim().to_string()
    };
    meta.insert("titulo".into(), clean_title.clone());
    meta.insert("autor".into(), DEFAULT_AUTHOR.into());
    meta.insert("idioma".into(), DEFAULT_LANG.into());
    meta.insert("fecha_publicacion".into(), Local::now().format("%Y").to_string());
    fs::write(book_dir.join("libro.yaml"), dump_simple_yaml(&meta)).map_err(|e| e.to_string())?;

    let today = Local::now().format("%d/%m/%Y").to_string();
    let estado = format!(
        "# Estado — {slug}\n\n\
         - **Fase actual**: Fase 0 — Alta y ficha técnica\n\
         - **Última actualización**: {today}\n\n\
         ## Checklist de fases\n\
         - [x] Carpeta del libro creada\n\
         - [ ] Ficha técnica completada (`libro.yaml`)\n\
         - [ ] Original `.docx` guardado en `01_original/`\n\
         - [ ] Ingesta a Markdown en `02_manuscrito/`\n\
         - [ ] Revisión editorial (opcional) en `03_revisiones/`\n\
         - [ ] Maquetación y arte revisados\n\
         - [ ] PDF y EPUB compilados en `05_salida/`\n"
    );
    let _ = fs::write(book_dir.join("ESTADO.md"), estado);
    let _ = fs::write(
        book_dir.join("CHANGELOG.md"),
        format!("# Changelog — {slug}\n\n## {today}\n- Alta inicial del proyecto.\n"),
    );

    Ok(json!({ "slug": slug, "titulo": clean_title }))
}

fn t_str(val: &str) -> String {
    val.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace("\r\n", "\n")
        .replace('\n', "\\n")
}

pub fn build_novela_show_block(book_dir: &Path, meta: &BTreeMap<String, String>) -> String {
    let get = |k: &str, d: &str| -> String {
        meta.get(k)
            .filter(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| d.to_string())
    };
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let mostrar_cred = get("mostrar_creditos", "true").to_lowercase() != "false";
    let capitular = get("capitular", "false").to_lowercase() == "true";
    let estilo_cap = match get("estilo_capitulo", "clasico").as_str() {
        "minimalista" => "minimalista",
        "ornamental" => "ornamental",
        "romantica" => "romantica",
        "doble_pov" => "doble_pov",
        "romantasy" => "romantasy",
        "intimo" => "intimo",
        _ => "clasico",
    };
    let estilo_cab = match get("estilo_cabecera", "clasica").as_str() {
        "minimalista" => "minimalista",
        "ninguna" => "ninguna",
        _ => "clasica",
    };
    let cab_izq = match get("cabecera_izq", "autor").as_str() {
        "titulo" => "titulo",
        "capitulo" => "capitulo",
        "personalizado" => "personalizado",
        "ninguna" => "ninguna",
        _ => "autor",
    };
    let cab_der = match get("cabecera_der", "titulo").as_str() {
        "autor" => "autor",
        "capitulo" => "capitulo",
        "personalizado" => "personalizado",
        "ninguna" => "ninguna",
        _ => "titulo",
    };
    let cab_estilo = match get("cabecera_estilo", "cursiva").as_str() {
        "versalitas" => "versalitas",
        "linea" => "linea",
        _ => "cursiva",
    };
    let salto_cap = match get("salto_capitulo", "impar").as_str() {
        "siguiente" => "siguiente",
        _ => "impar",
    };
    let pos_folio = match get("posicion_folio", "centro").as_str() {
        "exterior" => "exterior",
        "cabecera" => "cabecera",
        "ninguna" => "ninguna",
        _ => "centro",
    };
    let esp_par = match get("espacio_parrafos", "clasico").as_str() {
        "moderno" => "moderno",
        _ => "clasico",
    };

    format!(
        "#show: novela.with(\n\
         \x20\x20titulo: \"{}\",\n\
         \x20\x20subtitulo: \"{}\",\n\
         \x20\x20autor: \"{}\",\n\
         \x20\x20editorial: \"{}\",\n\
         \x20\x20isbn-papel: \"{}\",\n\
         \x20\x20fecha-publicacion: \"{}\",\n\
         \x20\x20ancho: {},\n\
         \x20\x20alto: {},\n\
         \x20\x20sangrado: {},\n\
         \x20\x20margen-interior: {},\n\
         \x20\x20margen-exterior: {},\n\
         \x20\x20margen-superior: {},\n\
         \x20\x20margen-inferior: {},\n\
         \x20\x20fuente-cuerpo: \"{}\",\n\
         \x20\x20tamano-cuerpo: {},\n\
         \x20\x20interlineado: {},\n\
         \x20\x20sangria: {},\n\
         \x20\x20estilo-capitulo: \"{}\",\n\
         \x20\x20separador-escena: \"{}\",\n\
         \x20\x20estilo-cabecera: \"{}\",\n\
         \x20\x20cabecera-izq: \"{}\",\n\
         \x20\x20cabecera-der: \"{}\",\n\
         \x20\x20cabecera-texto-izq: \"{}\",\n\
         \x20\x20cabecera-texto-der: \"{}\",\n\
         \x20\x20cabecera-estilo: \"{}\",\n\
         \x20\x20salto-capitulo: \"{}\",\n\
         \x20\x20posicion-folio: \"{}\",\n\
         \x20\x20espacio-parrafos: \"{}\",\n\
         \x20\x20capitular: {},\n\
         \x20\x20mostrar-creditos: {},\n\
         \x20\x20dedicatoria: \"{}\",\n\
         \x20\x20epigrafe: \"{}\",\n\
         \x20\x20agradecimientos: \"{}\",\n\
         \x20\x20otros-libros: \"{}\",\n\
         \x20\x20biografia-autor: \"{}\",\n\
         )",
        t_str(&get("titulo", &slug)),
        t_str(&get("subtitulo", "")),
        t_str(&get("autor", DEFAULT_AUTHOR)),
        t_str(&get("editorial", "")),
        t_str(&get("isbn_papel", "")),
        t_str(&get("fecha_publicacion", "")),
        get("ancho", "6in"),
        get("alto", "9in"),
        get("sangrado", "0mm"),
        get("margen_interior", "2.2cm"),
        get("margen_exterior", "1.8cm"),
        get("margen_superior", "2.0cm"),
        get("margen_inferior", "2.2cm"),
        t_str(&get("fuente_cuerpo", "EB Garamond")),
        get("tamano_cuerpo", "11pt"),
        get("interlineado", "1.35em"),
        get("sangria", "1.2em"),
        estilo_cap,
        t_str(&get("separador_escena", "* * *")),
        estilo_cab,
        cab_izq,
        cab_der,
        t_str(&get("cabecera_texto_izq", "")),
        t_str(&get("cabecera_texto_der", "")),
        cab_estilo,
        salto_cap,
        pos_folio,
        esp_par,
        if capitular { "true" } else { "false" },
        if mostrar_cred { "true" } else { "false" },
        t_str(&get("dedicatoria", "")),
        t_str(&get("epigrafe", "")),
        t_str(&get("agradecimientos", "")),
        t_str(&get("otros_libros", "")),
        t_str(&get("biografia_autor", "")),
    )
}

pub fn ensure_ilustracion_import(typ_text: &str) -> String {
    let re = Regex::new(r#"(#import\s+"[^"]*novela\.typ"\s*:\s*)([^\n]+)"#).unwrap();
    if let Some(caps) = re.captures(typ_text) {
        let mut imports: Vec<String> = caps[2]
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let mut changed = false;
        for helper in [
            "ilustracion", "bocadillo", "postit", "carta", "recorte", "cita", "parte",
            "pagina-centrada", "pagina-blanca", "espacio", "email", "diario", "encajar-capitulo",
        ] {
            if !imports.iter().any(|s| s == helper) {
                imports.push(helper.into());
                changed = true;
            }
        }
        if changed {
            let repl = format!("{}{}", &caps[1], imports.join(", "));
            return re.replace(typ_text, repl.as_str()).to_string();
        }
    }
    typ_text.to_string()
}

fn escape_typst_prose(line: &str) -> String {
    // Escapa caracteres que Typst interpreta como sintaxis especial en prosa normal
    let mut out = String::with_capacity(line.len() + 8);
    let chars: Vec<char> = line.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let prev_bs = i > 0 && chars[i - 1] == '\\';
        if !prev_bs && matches!(c, '$' | '@' | '#' | '<' | '>') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

pub fn ensure_main_typ(
    book_dir: &Path,
    meta: &BTreeMap<String, String>,
    force: bool,
) -> Result<PathBuf, String> {
    let maq_dir = book_dir.join("04_maquetacion");
    fs::create_dir_all(&maq_dir).map_err(|e| e.to_string())?;
    let main_typ = maq_dir.join("main.typ");
    if main_typ.exists() && !force {
        return Ok(main_typ);
    }
    if main_typ.exists() && force {
        let _ = fs::copy(&main_typ, maq_dir.join("main.typ.bak"));
    }

    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let mut body_lines = Vec::new();
    let re_src = Regex::new(r#"src="([^"]+)""#).unwrap();
    let re_alt = Regex::new(r#"alt="([^"]*)""#).unwrap();
    let re_md_img = Regex::new(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$").unwrap();

    let re_html_comment = Regex::new(r"<!--[\s\S]*?-->").unwrap();
    let re_html_tag = Regex::new(r"</?(?:span|div|u|sub|sup|br|p|a|em|strong|b|i)\b[^>]*>").unwrap();

    if let Ok(md_txt) = fs::read_to_string(&md_path) {
        let cleaned_md = re_html_comment.replace_all(&md_txt, "");
        for line in cleaned_md.lines() {
            let trimmed = line.trim();
            if let Some(rest) = line.strip_prefix("# ") {
                body_lines.push(format!("= {}", escape_typst_prose(rest.trim())));
            } else if let Some(rest) = line.strip_prefix("## ") {
                body_lines.push(format!("== {}", escape_typst_prose(rest.trim())));
            } else if trimmed == "***" || trimmed == "---" || trimmed == "* * *" {
                body_lines.push("#escena".into());
            } else if trimmed.starts_with("<img ") {
                if let Some(c_src) = re_src.captures(line) {
                    let fname = c_src[1].split(['/', '\\']).next_back().unwrap_or("");
                    let src = format!("/libros/{slug}/02_manuscrito/imagenes/{fname}");
                    let pie = re_alt
                        .captures(line)
                        .map(|c| c[1].trim().to_string())
                        .unwrap_or_default();
                    if !pie.is_empty() {
                        body_lines.push(format!("#lamina(\"{src}\", pie: [{pie}])"));
                    } else {
                        body_lines.push(format!("#lamina(\"{src}\")"));
                    }
                }
            } else if let Some(caps) = re_md_img.captures(trimmed) {
                let pie = caps[1].trim();
                let fname = caps[2].trim().split(['/', '\\']).next_back().unwrap_or("");
                let src = format!("/libros/{slug}/02_manuscrito/imagenes/{fname}");
                if !pie.is_empty() {
                    body_lines.push(format!("#lamina(\"{src}\", pie: [{pie}])"));
                } else {
                    body_lines.push(format!("#lamina(\"{src}\")"));
                }
            } else {
                let no_html = re_html_tag.replace_all(line, "");
                body_lines.push(escape_typst_prose(&no_html));
            }
        }
    }

    let content = format!(
        "#import \"../../../plantillas/novela.typ\": novela, lamina, ilustracion, escena, bocadillo, postit, carta, recorte, cita, parte, pagina-centrada, pagina-blanca, espacio, email, diario, encajar-capitulo\n\n{}\n\n{}\n",
        build_novela_show_block(book_dir, meta),
        body_lines.join("\n")
    );
    fs::write(&main_typ, content).map_err(|e| e.to_string())?;
    Ok(main_typ)
}

pub fn sync_ficha_to_main_typ(book_dir: &Path, meta: &BTreeMap<String, String>) -> bool {
    let main_typ = book_dir.join("04_maquetacion").join("main.typ");
    let Ok(text) = fs::read_to_string(&main_typ) else {
        return false;
    };
    let re = Regex::new(r"(?s)#show:\s*novela\.with\(.*?\n\)").unwrap();
    let new_show = build_novela_show_block(book_dir, meta);
    let updated = re.replace(&text, new_show.as_str()).to_string();
    if updated != text {
        let _ = fs::write(&main_typ, updated);
        return true;
    }
    false
}

pub fn list_book_sections(book_dir: &Path) -> Vec<Value> {
    let mut out = Vec::new();
    let main_typ = book_dir.join("04_maquetacion").join("main.typ");
    if let Ok(txt) = fs::read_to_string(&main_typ) {
        let re = Regex::new(r"^(={1,2})\s+(.+)$").unwrap();
        for (idx, line) in txt.lines().enumerate() {
            if let Some(caps) = re.captures(line.trim()) {
                out.push(json!({
                    "linea": idx + 1,
                    "nivel": caps[1].len(),
                    "titulo": caps[2].trim(),
                }));
            }
        }
    } else if let Ok(txt) = fs::read_to_string(book_dir.join("02_manuscrito").join("manuscrito.md")) {
        let re = Regex::new(r"^(#{1,2})\s+(.+)$").unwrap();
        for (idx, line) in txt.lines().enumerate() {
            if let Some(caps) = re.captures(line.trim()) {
                out.push(json!({
                    "linea": idx + 1,
                    "nivel": caps[1].len(),
                    "titulo": caps[2].trim(),
                }));
            }
        }
    }
    out
}

pub fn list_book_structure(book_dir: &Path, meta: &BTreeMap<String, String>) -> Vec<Value> {
    let mut items = vec![json!({"tipo": "preliminar", "titulo": "Portadilla interior", "linea": Value::Null})];
    if meta.get("mostrar_creditos").map(|s| s.to_lowercase() != "false").unwrap_or(true) {
        items.push(json!({"tipo": "preliminar", "titulo": "Créditos / ISBN", "linea": Value::Null}));
    }
    if meta.get("dedicatoria").map(|s| !s.trim().is_empty()).unwrap_or(false) {
        items.push(json!({"tipo": "preliminar", "titulo": "Dedicatoria", "linea": Value::Null}));
    }
    if meta.get("epigrafe").map(|s| !s.trim().is_empty()).unwrap_or(false) {
        items.push(json!({"tipo": "preliminar", "titulo": "Epígrafe", "linea": Value::Null}));
    }

    let main_typ = book_dir.join("04_maquetacion").join("main.typ");
    if let Ok(txt) = fs::read_to_string(&main_typ) {
        let re_h = Regex::new(r"^(={1,2})\s+(.+)$").unwrap();
        let re_im = Regex::new(r#"^#(lamina|ilustracion)\("([^"]+)""#).unwrap();
        for (idx, line) in txt.lines().enumerate() {
            let s = line.trim();
            if let Some(caps) = re_h.captures(s) {
                items.push(json!({
                    "tipo": if caps[1].len() == 1 { "capitulo" } else { "subtitulo" },
                    "titulo": caps[2].trim(),
                    "linea": idx + 1,
                }));
            } else if let Some(caps) = re_im.captures(s) {
                let kind = if &caps[1] == "lamina" { "Lámina" } else { "Ilustración" };
                let fname = caps[2].split(['/', '\\']).next_back().unwrap_or("");
                items.push(json!({
                    "tipo": "imagen",
                    "titulo": format!("{kind}: {fname}"),
                    "nombre": fname,
                    "linea": idx + 1,
                }));
            }
        }
    } else {
        for sec in list_book_sections(book_dir) {
            let nivel = sec["nivel"].as_u64().unwrap_or(1);
            items.push(json!({
                "tipo": if nivel == 1 { "capitulo" } else { "subtitulo" },
                "titulo": sec["titulo"],
                "linea": sec["linea"],
            }));
        }
    }

    if meta.get("agradecimientos").map(|s| !s.trim().is_empty()).unwrap_or(false) {
        items.push(json!({"tipo": "final", "titulo": "Agradecimientos", "linea": Value::Null}));
    }
    if meta.get("biografia_autor").map(|s| !s.trim().is_empty()).unwrap_or(false) {
        items.push(json!({"tipo": "final", "titulo": "Biografía", "linea": Value::Null}));
    }
    items
}

pub fn read_galeradas(book_dir: &Path) -> Vec<Value> {
    let path = book_dir.join("03_revisiones").join("galeradas.md");
    let mut notes = Vec::new();
    let Ok(txt) = fs::read_to_string(path) else {
        return notes;
    };
    let re = Regex::new(r"^-\s+\[([ xX])\]\s+\*\*Pág\.\s*([^*]+)\*\*\s*·\s*([^:]+):\s*(.+)$").unwrap();
    for (idx, line) in txt.lines().enumerate() {
        if let Some(caps) = re.captures(line.trim()) {
            notes.push(json!({
                "id": format!("n-{}", idx + 1),
                "hecho": caps[1].eq_ignore_ascii_case("x"),
                "pagina": caps[2].trim(),
                "categoria": caps[3].trim(),
                "texto": caps[4].trim(),
            }));
        }
    }
    notes
}

pub fn write_galeradas(book_dir: &Path, notes: &[Value]) -> Result<(), String> {
    let rev_dir = book_dir.join("03_revisiones");
    fs::create_dir_all(&rev_dir).map_err(|e| e.to_string())?;
    let today = Local::now().format("%d/%m/%Y").to_string();
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let mut lines = vec![
        format!("# Notas de galeradas — {slug}"),
        String::new(),
        format!("> Última actualización: {today}."),
        String::new(),
    ];
    for n in notes {
        let mark = if n["hecho"].as_bool().unwrap_or(false) { "x" } else { " " };
        let pag = n["pagina"].as_str().unwrap_or("?").trim();
        let cat = n["categoria"].as_str().unwrap_or("Ajuste").trim();
        let txt = n["texto"].as_str().unwrap_or("").trim();
        if !txt.is_empty() {
            lines.push(format!("- [{mark}] **Pág. {pag}** · {cat}: {txt}"));
        }
    }
    fs::write(rev_dir.join("galeradas.md"), lines.join("\n") + "\n").map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escape_typst_prose_escapes_special_chars_only_once() {
        assert_eq!(escape_typst_prose("Costaba $50 @casa #1 <ok>"), r"Costaba \$50 \@casa \#1 \<ok\>");
        assert_eq!(escape_typst_prose(r"Ya escapado \$50"), r"Ya escapado \$50");
    }

    #[test]
    fn yaml_roundtrip_preserves_unknown_keys() {
        let mut meta = BTreeMap::new();
        meta.insert("titulo".into(), "La Brújula de Ceniza".into());
        meta.insert("clave_futura_personalizada".into(), "valor123".into());
        let dumped = dump_simple_yaml(&meta);
        assert!(dumped.contains("clave_futura_personalizada:"));
        assert!(dumped.contains("valor123"));
        assert!(dumped.contains("La Brújula de Ceniza"));
    }

    #[test]
    fn ensure_ilustracion_import_adds_all_editorial_helpers() {
        let old = "#import \"../../../plantillas/novela.typ\": novela, lamina, escena\n\n= Cap 1";
        let updated = ensure_ilustracion_import(old);
        for helper in ["ilustracion", "bocadillo", "postit", "carta", "recorte", "cita", "parte", "pagina-centrada", "email", "diario", "encajar-capitulo"] {
            assert!(updated.contains(helper), "Missing helper {helper}");
        }
    }
}
