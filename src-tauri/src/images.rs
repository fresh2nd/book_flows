use crate::books::{
    append_changelog, ensure_ilustracion_import, ensure_main_typ, parse_simple_yaml, slugify,
};
use crate::compile::compile_book;
use crate::paths::AppPaths;
use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "svg"];
pub const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;

pub fn parse_length_inches(val: &str, default: f64) -> f64 {
    let s = val.trim().to_lowercase();
    let re = Regex::new(r"^([0-9]+(?:\.[0-9]+)?)\s*(in|cm|mm)?$").unwrap();
    let Some(caps) = re.captures(&s) else {
        return default;
    };
    let num: f64 = caps[1].parse().unwrap_or(default);
    let unit = caps.get(2).map(|m| m.as_str()).unwrap_or("cm");
    match unit {
        "in" => num,
        "mm" => num / 25.4,
        _ => num / 2.54,
    }
}

pub fn read_image_dimensions(path: &Path) -> Option<(u32, u32)> {
    let data = fs::read(path).ok()?;
    if data.len() >= 24 && data.starts_with(b"\x89PNG\r\n\x1a\n") {
        let w = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
        let h = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
        return Some((w, h));
    }
    if data.len() >= 10 && data[0] == 0xFF && data[1] == 0xD8 {
        let mut i = 2;
        while i + 9 < data.len() {
            if data[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = data[i + 1];
            if matches!(marker, 0xC0..=0xC2) {
                let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                return Some((w, h));
            }
            let seg_len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
            if seg_len < 2 {
                break;
            }
            i += 2 + seg_len;
        }
    }
    if data.len() >= 30 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        match &data[12..16] {
            b"VP8X" => {
                let w = u32::from_le_bytes([data[24], data[25], data[26], 0]) + 1;
                let h = u32::from_le_bytes([data[27], data[28], data[29], 0]) + 1;
                return Some((w, h));
            }
            b"VP8 " => {
                let w = (u16::from_le_bytes([data[26], data[27]]) & 0x3FFF) as u32;
                let h = (u16::from_le_bytes([data[28], data[29]]) & 0x3FFF) as u32;
                return Some((w, h));
            }
            b"VP8L" => {
                let bits = u32::from_le_bytes([data[21], data[22], data[23], data[24]]);
                let w = (bits & 0x3FFF) + 1;
                let h = ((bits >> 14) & 0x3FFF) + 1;
                return Some((w, h));
            }
            _ => {}
        }
    }
    None
}

pub fn sanitize_image_filename(raw_name: &str, img_dir: &Path) -> Result<String, String> {
    let base = raw_name.split(['/', '\\']).next_back().unwrap_or("").trim();
    let p = Path::new(base);
    let ext = p
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    if !ALLOWED_IMAGE_EXTS.contains(&ext.as_str()) {
        return Err(format!(
            "Formato no permitido (.{ext}). Usa PNG, JPG, WebP o SVG."
        ));
    }
    let stem_raw = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("imagen");
    let stem = slugify(stem_raw);
    let mut candidate = format!("{stem}.{ext}");
    let mut counter = 2;
    while img_dir.join(&candidate).exists() {
        candidate = format!("{stem}-{counter}.{ext}");
        counter += 1;
    }
    Ok(candidate)
}

fn norm_words(text: &str) -> String {
    let re_hyph = Regex::new(r"-\s*\n\s*").unwrap();
    let re_punct = Regex::new(r#"[*_`#\[\]"'«»“”()—–-]"#).unwrap();
    let re_ws = Regex::new(r"\s+").unwrap();
    let t = re_hyph.replace_all(text, "");
    let t = re_punct.replace_all(&t, " ");
    re_ws.replace_all(&t, " ").trim().to_lowercase()
}

pub fn find_anchor_line(lines: &[String], anchor_text: &str, prefer_end: bool) -> Option<usize> {
    let norm = norm_words(anchor_text);
    let words: Vec<&str> = norm.split_whitespace().collect();
    if words.len() < 3 {
        return None;
    }

    let mut windows = Vec::new();
    for win_size in [10usize, 7, 5, 4] {
        if words.len() < win_size {
            continue;
        }
        let max_off = (words.len() - win_size + 1).min(18);
        let mut offset = 0;
        while offset < max_off {
            if prefer_end {
                let end = words.len() - offset;
                windows.push(words[end - win_size..end].join(" "));
            } else {
                windows.push(words[offset..offset + win_size].join(" "));
            }
            offset += 2;
        }
    }

    let norm_lines: Vec<String> = lines.iter().map(|l| norm_words(l)).collect();
    for needle in windows {
        if needle.len() < 12 {
            continue;
        }
        for (i, nl) in norm_lines.iter().enumerate() {
            if nl.is_empty() {
                continue;
            }
            if nl.contains(&needle) {
                return Some(i);
            }
            if i + 1 < norm_lines.len() && !norm_lines[i + 1].is_empty() {
                let combined = format!("{nl} {}", norm_lines[i + 1]);
                if combined.contains(&needle) {
                    return Some(if prefer_end { i + 1 } else { i });
                }
            }
        }
    }
    None
}

pub fn insert_image_into_book(
    paths: &AppPaths,
    book_dir: &Path,
    payload: &Value,
) -> Result<Value, String> {
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let raw_nombre = payload["nombre"].as_str().unwrap_or("");
    let nombre = raw_nombre.split(['/', '\\']).next_back().unwrap_or("").trim();
    let img_path = book_dir.join("02_manuscrito").join("imagenes").join(nombre);
    if nombre.is_empty() || !img_path.exists() {
        return Err(format!(
            "La imagen '{nombre}' no existe en 02_manuscrito/imagenes/."
        ));
    }

    let modo = payload["modo"].as_str().unwrap_or("lamina");
    let ancho_raw = payload["ancho"].as_str().unwrap_or("80%").trim();
    let re_pct = Regex::new(r"^\d{1,3}%$").unwrap();
    let ancho = if re_pct.is_match(ancho_raw) { ancho_raw } else { "80%" };
    let pie = payload["pie"].as_str().unwrap_or("").trim();
    let sangre = payload["sangre"].as_bool().unwrap_or(false);
    let posicion = payload["posicion"].as_str().unwrap_or("despues_pagina");
    let ancla_texto = payload["ancla_texto"].as_str().unwrap_or("").trim();
    let linea_seccion = payload["linea_seccion"].as_u64().map(|v| v as usize);
    let sincronizar_epub = payload["sincronizar_epub"].as_bool().unwrap_or(true);
    let recompilar = payload["recompilar"].as_bool().unwrap_or(true);

    let meta = parse_simple_yaml(&book_dir.join("libro.yaml"));
    let main_typ = ensure_main_typ(book_dir, &meta, false)?;
    let mut typ_text = fs::read_to_string(&main_typ).map_err(|e| e.to_string())?;
    if modo == "bloque" {
        typ_text = ensure_ilustracion_import(&typ_text);
    }

    let typ_src = format!("/libros/{slug}/02_manuscrito/imagenes/{nombre}");
    let pie_esc = pie.replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]");
    let snippet = if modo == "bloque" {
        if !pie.is_empty() {
            format!("#ilustracion(\"{typ_src}\", ancho: {ancho}, pie: [{pie_esc}])")
        } else {
            format!("#ilustracion(\"{typ_src}\", ancho: {ancho})")
        }
    } else if sangre {
        format!("#lamina(\"{typ_src}\", sangre: true)")
    } else if !pie.is_empty() {
        format!("#lamina(\"{typ_src}\", pie: [{pie_esc}])")
    } else {
        format!("#lamina(\"{typ_src}\")")
    };

    let lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();
    let mut insert_idx: Option<usize> = None;
    let mut section_title = String::new();

    if posicion == "tras_seccion" {
        if let Some(ls) = linea_seccion {
            if ls >= 1 && ls <= lines.len() {
                insert_idx = Some(ls);
                section_title = lines[ls - 1].trim_start_matches('=').trim().to_string();
            }
        }
    } else if posicion == "fin_seccion" {
        if let Some(ls) = linea_seccion {
            if ls >= 1 && ls <= lines.len() {
                section_title = lines[ls - 1].trim_start_matches('=').trim().to_string();
                let mut end_idx = lines.len();
                for (i, line) in lines.iter().enumerate().skip(ls) {
                    if line.trim_start().starts_with("= ") {
                        end_idx = i;
                        break;
                    }
                }
                insert_idx = Some(end_idx);
            }
        }
    } else if (posicion == "antes_pagina" || posicion == "despues_pagina") && !ancla_texto.is_empty() {
        if let Some(found) = find_anchor_line(&lines, ancla_texto, posicion == "despues_pagina") {
            insert_idx = Some(if posicion == "antes_pagina" { found } else { found + 1 });
        }
    }

    let Some(idx) = insert_idx else {
        return Ok(json!({
            "ok": false,
            "needs_section": true,
            "error": "No se pudo localizar automáticamente el texto de esa página en el libro. Selecciona un capítulo en «Dónde insertarla».",
        }));
    };

    let mut new_lines = Vec::with_capacity(lines.len() + 3);
    new_lines.extend_from_slice(&lines[..idx]);
    new_lines.push(String::new());
    new_lines.push(snippet.clone());
    new_lines.push(String::new());
    new_lines.extend_from_slice(&lines[idx..]);
    fs::write(&main_typ, new_lines.join("\n") + "\n").map_err(|e| e.to_string())?;

    let mut epub_synced = false;
    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    if sincronizar_epub && md_path.exists() {
        if let Ok(md_txt) = fs::read_to_string(&md_path) {
            let md_lines: Vec<String> = md_txt.lines().map(|l| l.to_string()).collect();
            let mut md_idx: Option<usize> = None;
            if !section_title.is_empty() {
                let norm_sec = norm_words(&section_title);
                for (i, ml) in md_lines.iter().enumerate() {
                    if (ml.starts_with("# ") || ml.starts_with("## ")) && norm_words(ml) == norm_sec {
                        md_idx = Some(i + 1);
                        break;
                    }
                }
            } else if !ancla_texto.is_empty() {
                if let Some(found_md) = find_anchor_line(&md_lines, ancla_texto, posicion == "despues_pagina") {
                    md_idx = Some(if posicion == "antes_pagina" { found_md } else { found_md + 1 });
                }
            }
            if let Some(mi) = md_idx {
                let md_snippet = format!("![{pie}](imagenes/{nombre})");
                let mut new_md = Vec::with_capacity(md_lines.len() + 3);
                new_md.extend_from_slice(&md_lines[..mi]);
                new_md.push(String::new());
                new_md.push(md_snippet);
                new_md.push(String::new());
                new_md.extend_from_slice(&md_lines[mi..]);
                if fs::write(&md_path, new_md.join("\n") + "\n").is_ok() {
                    epub_synced = true;
                }
            }
        }
    }

    append_changelog(
        book_dir,
        &format!(
            "Insertada imagen `{nombre}` ({modo}) en 04_maquetacion/main.typ{}",
            if epub_synced { " y 02_manuscrito/manuscrito.md." } else { "." }
        ),
    );

    let comp_res = if recompilar {
        Some(compile_book(paths, book_dir))
    } else {
        None
    };

    Ok(json!({
        "ok": true,
        "linea": idx + 1,
        "snippet": snippet,
        "epub_sincronizado": epub_synced,
        "compilacion": comp_res,
    }))
}
