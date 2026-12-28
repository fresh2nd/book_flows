use crate::books::{
    append_changelog, dump_simple_yaml, ensure_ilustracion_import, ensure_main_typ,
    parse_simple_yaml,
};
use crate::paths::{
    append_app_log, find_tool, sync_plantillas, AppPaths, APP_VERSION, DEFAULT_AUTHOR, DEFAULT_LANG,
};
use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::process::Command;

#[cfg(target_os = "windows")]
fn configure_no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn configure_no_window(_cmd: &mut Command) {}

pub const SUPPORTED_MANUSCRIPT_EXTS: &[&str] = &["docx", "odt", "rtf", "md", "txt", "epub"];

pub fn is_supported_manuscript(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .map(|ext| SUPPORTED_MANUSCRIPT_EXTS.contains(&ext.to_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn import_docx(paths: &AppPaths, book_dir: &Path) -> Result<Value, String> {
    let orig_dir = book_dir.join("01_original");
    let mut orig_list: Vec<_> = fs::read_dir(&orig_dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file() && is_supported_manuscript(p))
                .collect()
        })
        .unwrap_or_default();
    // Priorizar el archivo más recientemente modificado
    orig_list.sort_by_key(|p| {
        p.metadata()
            .and_then(|m| m.modified())
            .ok()
    });
    let orig_file = orig_list
        .last()
        .ok_or_else(|| "No hay ningún manuscrito (.docx, .odt, .rtf, .md, .txt, .epub) en 01_original/".to_string())?;

    let ext = orig_file
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("docx")
        .to_lowercase();

    let md_dir = book_dir.join("02_manuscrito");
    fs::create_dir_all(&md_dir).map_err(|e| e.to_string())?;
    let img_dir = md_dir.join("imagenes");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let md_out = md_dir.join("manuscrito.md");

    if ext == "md" || ext == "txt" {
        let raw = fs::read_to_string(orig_file).map_err(|e| format!("Error leyendo archivo: {e}"))?;
        fs::write(&md_out, &raw).map_err(|e| e.to_string())?;
    } else {
        let pandoc_bin = find_tool(paths, "pandoc")
            .ok_or_else(|| "pandoc no está disponible en este equipo.".to_string())?;
        let from_fmt = match ext.as_str() {
            "odt" => "odt",
            "rtf" => "rtf",
            "epub" => "epub",
            _ => "docx",
        };
        let mut cmd = Command::new(&pandoc_bin);
        configure_no_window(&mut cmd);
        cmd.current_dir(&paths.data_dir)
            .arg(orig_file)
            .arg(format!("--from={from_fmt}"))
            .arg("--to=gfm")
            .arg("--wrap=none")
            .arg(format!("--extract-media={}", md_dir.to_string_lossy()))
            .arg("-o")
            .arg(&md_out);

        let output = cmd.output().map_err(|e| {
            append_app_log(paths, "ERROR", "import_docx", &e.to_string());
            format!("Error ejecutando pandoc: {e}")
        })?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            append_app_log(paths, "ERROR", "import_docx", &stderr);
            return Err(stderr);
        }
    }

    let media_dir = md_dir.join("media");
    if media_dir.exists() {
        if let Ok(entries) = fs::read_dir(&media_dir) {
            for e in entries.flatten() {
                let f = e.path();
                if f.is_file() {
                    if let Some(name) = f.file_name() {
                        let dst = img_dir.join(name);
                        let _ = fs::rename(&f, &dst).or_else(|_| fs::copy(&f, &dst).map(|_| ()));
                    }
                }
            }
        }
        let _ = fs::remove_dir_all(&media_dir);
    }

    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut text = fs::read_to_string(&md_out).unwrap_or_default();
    let rel_media = format!("libros/{slug}/02_manuscrito/media/");
    let media_posix = media_dir.to_string_lossy().replace('\\', "/") + "/";
    let media_native = format!("{}{}", media_dir.to_string_lossy(), std::path::MAIN_SEPARATOR);
    text = text
        .replace(&rel_media, "imagenes/")
        .replace(&media_posix, "imagenes/")
        .replace(&media_native, "imagenes/");
    text = clean_pandoc_markdown(&text);
    fs::write(&md_out, &text).map_err(|e| e.to_string())?;

    let re_ch = Regex::new(r"(?m)^#\s+").unwrap();
    let chapters = re_ch.find_iter(&text).count();
    let mut images: Vec<String> = fs::read_dir(&img_dir)
        .map(|it| {
            it.flatten()
                .filter(|e| e.path().is_file())
                .filter_map(|e| Some(e.file_name().to_string_lossy().to_string()))
                .collect()
        })
        .unwrap_or_default();
    images.sort();

    let orig_name = orig_file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    append_changelog(
        book_dir,
        &format!(
            "Importado {orig_name} ({chapters} capítulos, {} imágenes).",
            images.len()
        ),
    );

    Ok(json!({
        "docx": orig_name,
        "capitulos": chapters,
        "imagenes": images,
    }))
}

fn clean_pandoc_markdown(raw: &str) -> String {
    let mut s = raw.replace('\u{00A0}', " ");
    for (from, to) in [
        (r"\-", "-"),
        (r#"\""#, "\""),
        (r"\'", "'"),
        (r"\.", "."),
        (r"\!", "!"),
        (r"\?", "?"),
        (r"\,", ","),
        (r"\;", ";"),
        (r"\:", ":"),
        (r"\(", "("),
        (r"\)", ")"),
        (r"\[", "["),
        (r"\]", "]"),
        (r"\+", "+"),
        (r"\=", "="),
    ] {
        s = s.replace(from, to);
    }
    let re_trail_bs = Regex::new(r"(?m)\\$").unwrap();
    re_trail_bs.replace_all(&s, "").into_owned()
}

pub fn import_from_google_docs(
    paths: &AppPaths,
    book_dir: &Path,
    raw_url: &str,
) -> Result<Value, String> {
    let url = raw_url.trim();
    if url.is_empty() {
        return Err("Pega primero un enlace de Google Docs o Google Drive.".into());
    }
    let re_doc = Regex::new(r"docs\.google\.com/document/d/([a-zA-Z0-9_-]+)").unwrap();
    let re_file = Regex::new(r"drive\.google\.com/file/d/([a-zA-Z0-9_-]+)").unwrap();
    let re_open = Regex::new(r"drive\.google\.com/open\?id=([a-zA-Z0-9_-]+)").unwrap();

    let export_url = if let Some(c) = re_doc.captures(url) {
        format!("https://docs.google.com/document/d/{}/export?format=docx", &c[1])
    } else if let Some(c) = re_file.captures(url).or_else(|| re_open.captures(url)) {
        format!("https://drive.google.com/uc?export=download&id={}", &c[1])
    } else {
        return Err(
            "El enlace no parece ser de un documento de Google Docs ni de un archivo de Drive."
                .into(),
        );
    };

    let client = reqwest::blocking::Client::builder()
        .user_agent(format!("Maquetia/{APP_VERSION}"))
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(&export_url)
        .send()
        .map_err(|e| format!("No se pudo conectar con Google Drive: {e}"))?;

    if matches!(resp.status().as_u16(), 401 | 403 | 404) {
        return Ok(json!({
            "ok": false,
            "needs_permission": true,
            "doc_url": url,
            "error": "No se puede descargar porque el documento es privado o requiere inicio de sesión en Google.",
        }));
    }
    if !resp.status().is_success() {
        return Err(format!(
            "Error al descargar desde Google Drive (HTTP {}).",
            resp.status().as_u16()
        ));
    }
    let bytes = resp.bytes().map_err(|e| e.to_string())?;
    if !bytes.starts_with(b"PK\x03\x04") {
        return Ok(json!({
            "ok": false,
            "needs_permission": true,
            "doc_url": url,
            "error": "Google devolvió una página de acceso en lugar del documento .docx (el archivo es privado).",
        }));
    }

    let orig_dir = book_dir.join("01_original");
    fs::create_dir_all(&orig_dir).map_err(|e| e.to_string())?;
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let fname = format!("{slug}-gdocs.docx");
    fs::write(orig_dir.join(&fname), &bytes).map_err(|e| e.to_string())?;

    let mut meta = parse_simple_yaml(&book_dir.join("libro.yaml"));
    meta.insert("drive_url".into(), url.to_string());
    let _ = fs::write(book_dir.join("libro.yaml"), dump_simple_yaml(&meta));

    let imp = import_docx(paths, book_dir)?;
    Ok(json!({
        "ok": true,
        "filename": fname,
        "bytes": bytes.len(),
        "docx": imp["docx"],
        "capitulos": imp["capitulos"],
        "imagenes": imp["imagenes"],
    }))
}

pub fn compile_book(paths: &AppPaths, book_dir: &Path) -> Value {
    compile_book_target(paths, book_dir, "all")
}

pub fn compile_book_target(paths: &AppPaths, book_dir: &Path, target: &str) -> Value {
    let do_epub = target == "all" || target == "epub";
    let do_pdf = target == "all" || target == "pdf";
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let meta = parse_simple_yaml(&book_dir.join("libro.yaml"));
    let out_dir = book_dir.join("05_salida");
    let _ = fs::create_dir_all(&out_dir);
    sync_plantillas(paths);

    let mut logs: Vec<String> = Vec::new();
    let mut epub_ok = !do_epub;
    let mut pdf_ok = !do_pdf;

    let epub_override = book_dir.join("04_maquetacion").join("epub.md");
    let manuscrito = if epub_override.exists() {
        epub_override
    } else {
        book_dir.join("02_manuscrito").join("manuscrito.md")
    };
    if do_epub && manuscrito.exists() {
        if let Some(pandoc_bin) = find_tool(paths, "pandoc") {
            let epub_out = out_dir.join(format!("{slug}.epub"));
            let mut cmd = Command::new(&pandoc_bin);
            configure_no_window(&mut cmd);
            cmd.current_dir(&paths.data_dir)
                .arg(&manuscrito)
                .arg("--from=gfm")
                .arg("--to=epub3")
                .arg(format!("--css={}", paths.plantillas_dir.join("epub.css").to_string_lossy()))
                .arg("--toc")
                .arg("--toc-depth=1")
                .arg(format!("--resource-path={}", book_dir.join("02_manuscrito").to_string_lossy()))
                .arg("--metadata")
                .arg(format!("title={}", meta.get("titulo").filter(|s| !s.is_empty()).unwrap_or(&slug)))
                .arg("--metadata")
                .arg(format!("author={}", meta.get("autor").filter(|s| !s.is_empty()).map(|s| s.as_str()).unwrap_or(DEFAULT_AUTHOR)))
                .arg("--metadata")
                .arg(format!("lang={}", meta.get("idioma").filter(|s| !s.is_empty()).map(|s| s.as_str()).unwrap_or(DEFAULT_LANG)));

            if let Some(portada) = meta.get("portada").filter(|s| !s.trim().is_empty()) {
                let p_path = book_dir.join("02_manuscrito").join("imagenes").join(portada.trim());
                if p_path.exists() {
                    cmd.arg("--epub-cover-image").arg(p_path);
                }
            }
            cmd.arg("-o").arg(&epub_out);

            match cmd.output() {
                Ok(out) if out.status.success() => {
                    epub_ok = true;
                    logs.push(format!("EPUB generado: 05_salida/{slug}.epub"));
                }
                Ok(out) => {
                    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    append_app_log(paths, "ERROR", "compile_epub", &err);
                    logs.push(format!("Error EPUB: {err}"));
                }
                Err(e) => {
                    append_app_log(paths, "ERROR", "compile_epub", &e.to_string());
                    logs.push(format!("Error EPUB: {e}"));
                }
            }
        } else {
            logs.push("EPUB omitido (pandoc no disponible).".into());
        }
    } else if do_epub {
        logs.push("EPUB omitido (falta manuscrito.md).".into());
    }

    if !do_pdf {
        return json!({
            "ok": epub_ok,
            "pdf_ok": pdf_ok,
            "epub_ok": epub_ok,
            "logs": logs,
        });
    }

    if let Some(typst_bin) = find_tool(paths, "typst") {
        match ensure_main_typ(book_dir, &meta, false) {
            Ok(main_typ) => {
                if let Ok(old_typ) = fs::read_to_string(&main_typ) {
                    let upgraded = ensure_ilustracion_import(&old_typ);
                    if upgraded != old_typ {
                        let _ = fs::write(&main_typ, upgraded);
                    }
                }
                let pdf_out = out_dir.join(format!("{slug}.pdf"));
                let mut cmd = Command::new(&typst_bin);
                configure_no_window(&mut cmd);
                cmd.current_dir(&paths.data_dir)
                    .arg("compile")
                    .arg("--root")
                    .arg(&paths.data_dir);
                if paths.fonts_dir.exists() {
                    cmd.arg("--font-path").arg(&paths.fonts_dir);
                }
                cmd.arg(&main_typ).arg(&pdf_out);

                match cmd.output() {
                    Ok(out) if out.status.success() => {
                        pdf_ok = true;
                        logs.push(format!("PDF generado: 05_salida/{slug}.pdf"));
                        let stderr_txt = String::from_utf8_lossy(&out.stderr);
                        if stderr_txt.contains("unknown font family") {
                            append_app_log(paths, "WARN", "compile_pdf", stderr_txt.trim());
                            logs.push("Aviso: falta una fuente tipográfica en este equipo (Typst usó una alternativa).".into());
                        }
                    }
                    Ok(out) => {
                        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                        append_app_log(paths, "ERROR", "compile_pdf", &err);
                        if err.contains("Access is denied")
                            || err.to_lowercase().contains("permission denied")
                            || err.to_lowercase().contains("being used by another process")
                        {
                            logs.push("Error PDF: cierra el PDF en visores externos e inténtalo de nuevo.".into());
                        } else {
                            logs.push(format!("Error PDF: {err}"));
                        }
                    }
                    Err(e) => {
                        append_app_log(paths, "ERROR", "compile_pdf", &e.to_string());
                        logs.push(format!("Error PDF: {e}"));
                    }
                }
            }
            Err(e) => logs.push(format!("Error preparando main.typ: {e}")),
        }
    } else {
        logs.push("PDF omitido (typst no disponible).".into());
    }

    if epub_ok || pdf_ok {
        append_changelog(book_dir, "Compilación desde Maquetia (PDF/EPUB).");
    }

    json!({
        "epub_ok": epub_ok,
        "pdf_ok": pdf_ok,
        "logs": logs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_pandoc_markdown_removes_noisy_escapes_and_nbsp() {
        let raw = "\\-¿Llegas tarde?\\n\\\"Sí\\\", dijo él.\u{00A0}¡Hola\\!\\\nSiguiente línea.";
        let cleaned = clean_pandoc_markdown(raw);
        assert!(!cleaned.contains(r"\-"));
        assert!(!cleaned.contains(r#"\""#));
        assert!(!cleaned.contains('\u{00A0}'));
        assert!(cleaned.contains("-¿Llegas tarde?"));
        assert!(cleaned.contains("¡Hola!"));
    }
}
