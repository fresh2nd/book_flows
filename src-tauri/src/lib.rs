mod ai;
mod books;
mod compile;
mod images;
mod paths;
mod preflight;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
fn get_config(app: AppHandle) -> Value {
    let p = paths::get_paths(&app);
    json!({ "config": ai::public_ai_config(&ai::load_ai_config(&p)) })
}

#[tauri::command]
fn save_config(app: AppHandle, payload: Value) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let cfg = ai::save_ai_config(&p, &payload)?;
    Ok(json!({ "ok": true, "config": ai::public_ai_config(&cfg) }))
}

#[tauri::command]
fn detect_gemini_models(app: AppHandle) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let cfg = ai::load_ai_config(&p);
    let key = cfg.get("gemini_api_key").and_then(|v| v.as_str()).unwrap_or("");
    if key.is_empty() {
        return Err("Guarda primero tu API key de Gemini para detectar modelos.".into());
    }
    Ok(json!({ "models": ai::list_gemini_models(key)? }))
}

#[tauri::command]
fn test_ai_config(app: AppHandle) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let cfg = ai::load_ai_config(&p);
    let provider = cfg.get("provider").and_then(|v| v.as_str()).unwrap_or("gemini");
    if provider == "gemini" {
        let key = cfg.get("gemini_api_key").and_then(|v| v.as_str()).unwrap_or("");
        let model = cfg.get("gemini_model").and_then(|v| v.as_str()).unwrap_or("gemini-3.5-flash-lite");
        if key.is_empty() {
            return Err("Falta la API key de Gemini.".into());
        }
        let out = ai::call_gemini(key, model, "Responde únicamente con: OK")?;
        return Ok(json!({ "ok": true, "provider": "gemini", "respuesta": out.trim().chars().take(80).collect::<String>() }));
    }
    if provider == "claude" {
        let key = cfg.get("claude_api_key").and_then(|v| v.as_str()).unwrap_or("");
        let model = cfg.get("claude_model").and_then(|v| v.as_str()).unwrap_or("claude-3-5-sonnet-latest");
        if key.is_empty() {
            return Err("Falta la API key de Claude.".into());
        }
        let out = ai::call_claude(key, model, "Responde únicamente con: OK")?;
        return Ok(json!({ "ok": true, "provider": "claude", "respuesta": out.trim().chars().take(80).collect::<String>() }));
    }
    Err("No hay ninguna API de IA configurada.".into())
}

#[tauri::command]
fn list_books_cmd(app: AppHandle) -> Value {
    let p = paths::get_paths(&app);
    json!({
        "libros": books::list_books(&p),
        "herramientas": {
            "pandoc": paths::find_tool(&p, "pandoc").is_some(),
            "typst": paths::find_tool(&p, "typst").is_some(),
        },
        "defaults": { "autor": paths::DEFAULT_AUTHOR, "idioma": paths::DEFAULT_LANG },
        "version": paths::APP_VERSION,
        "data_dir": p.data_dir.to_string_lossy(),
    })
}

#[tauri::command]
fn create_book_cmd(app: AppHandle, titulo: String, slug: Option<String>) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    books::create_book(&p, &titulo, slug.as_deref())
}

#[tauri::command]
fn get_ficha(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let mut meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
    meta.entry("autor".into()).or_insert_with(|| paths::DEFAULT_AUTHOR.into());
    meta.entry("idioma".into()).or_insert_with(|| paths::DEFAULT_LANG.into());
    Ok(json!({ "ficha": meta }))
}

#[tauri::command]
fn save_ficha(app: AppHandle, slug: String, ficha: Value) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let map = books::value_to_yaml_map(&ficha);
    fs::write(book_dir.join("libro.yaml"), books::dump_simple_yaml(&map)).map_err(|e| e.to_string())?;
    let synced = books::sync_ficha_to_main_typ(&book_dir, &map);
    books::append_changelog(
        &book_dir,
        if synced {
            "Actualizada ficha técnica (libro.yaml y sincronizado main.typ)."
        } else {
            "Actualizada ficha técnica (libro.yaml)."
        },
    );
    Ok(json!({ "ok": true, "main_typ_sincronizado": synced }))
}

#[tauri::command]
fn get_ingesta(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let orig_dir = book_dir.join("01_original");
    let mut docx_files: Vec<String> = fs::read_dir(&orig_dir)
        .map(|it| {
            it.flatten()
                .filter_map(|e| {
                    let path = e.path();
                    if path.is_file() && compile::is_supported_manuscript(&path) {
                        Some(e.file_name().to_string_lossy().to_string())
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    docx_files.sort();

    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let mut chapters = 0usize;
    let mut words = 0usize;
    let mut preview = String::new();
    let mut contenido = String::new();
    if let Ok(txt) = fs::read_to_string(&md_path) {
        let re = Regex::new(r"(?m)^#\s+").unwrap();
        chapters = re.find_iter(&txt).count();
        words = txt.split_whitespace().count();
        preview = txt.chars().take(1500).collect();
        contenido = txt;
    }
    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    let mut imgs: Vec<String> = fs::read_dir(&img_dir)
        .map(|it| {
            it.flatten()
                .filter(|e| e.path().is_file())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default();
    imgs.sort();

    Ok(json!({
        "docx_files": docx_files,
        "capitulos": chapters,
        "palabras": words,
        "imagenes": imgs,
        "preview": preview,
        "contenido": contenido,
    }))
}

#[tauri::command]
fn save_manuscrito_cmd(app: AppHandle, slug: String, contenido: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let md_dir = book_dir.join("02_manuscrito");
    fs::create_dir_all(&md_dir).map_err(|e| e.to_string())?;
    fs::write(md_dir.join("manuscrito.md"), &contenido).map_err(|e| e.to_string())?;
    let re = Regex::new(r"(?m)^#\s+").unwrap();
    let chapters = re.find_iter(&contenido).count();
    let words = contenido.split_whitespace().count();
    Ok(json!({ "ok": true, "capitulos": chapters, "palabras": words }))
}

#[tauri::command]
fn upload_docx(app: AppHandle, slug: String, filename: String, data_b64: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let bytes = B64.decode(data_b64).map_err(|e| e.to_string())?;
    let fname = filename.split(['/', '\\']).next_back().unwrap_or("manuscrito.docx").to_string();
    let ext = std::path::Path::new(&fname)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    if !compile::SUPPORTED_MANUSCRIPT_EXTS.contains(&ext.as_str()) {
        return Err("Formato no soportado. Usa .docx, .odt, .rtf, .md, .txt o .epub.".into());
    }
    let orig_dir = book_dir.join("01_original");
    fs::create_dir_all(&orig_dir).map_err(|e| e.to_string())?;
    fs::write(orig_dir.join(&fname), &bytes).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "filename": fname, "bytes": bytes.len() }))
}

#[tauri::command]
async fn import_docx_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        compile::import_docx(&p, &book_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_gdocs_cmd(app: AppHandle, slug: String, url: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        compile::import_from_google_docs(&p, &book_dir, &url)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_revisiones_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    Ok(ai::get_revisiones(&book_dir))
}

#[tauri::command]
fn save_revisiones_cmd(
    app: AppHandle,
    slug: String,
    aprobados: Value,
    descartadas: Option<Value>,
) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let rev_dir = book_dir.join("03_revisiones");
    fs::create_dir_all(&rev_dir).map_err(|e| e.to_string())?;
    let body = serde_json::to_string_pretty(&aprobados).map_err(|e| e.to_string())?;
    fs::write(rev_dir.join("aprobados.json"), format!("{body}\n")).map_err(|e| e.to_string())?;
    if let Some(desc) = descartadas {
        let dbody = serde_json::to_string_pretty(&desc).map_err(|e| e.to_string())?;
        fs::write(rev_dir.join("descartadas.json"), format!("{dbody}\n")).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "ok": true }))
}

#[tauri::command]
async fn generar_revision_cmd(app: AppHandle, slug: String, tipo: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        ai::generar_revision(&p, &book_dir, &tipo)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn aplicar_revisiones_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        ai::aplicar_revisiones(&p, &book_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_imagenes_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
    let trim_w_in = images::parse_length_inches(meta.get("ancho").map(|s| s.as_str()).unwrap_or("6in"), 6.0);
    let trim_h_in = images::parse_length_inches(meta.get("alto").map(|s| s.as_str()).unwrap_or("9in"), 9.0);
    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    let mut items = Vec::new();
    if let Ok(entries) = fs::read_dir(&img_dir) {
        let mut files: Vec<_> = entries.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
        files.sort();
        for f in files {
            let nombre = f.file_name().unwrap().to_string_lossy().to_string();
            let bytes_len = f.metadata().map(|m| m.len()).unwrap_or(0);
            let dims = images::read_image_dimensions(&f);
            let (w, h) = dims.unwrap_or((0, 0));
            let dpi = dims.map(|(dw, dh)| ((dw as f64 / trim_w_in.max(1.0)).min(dh as f64 / trim_h_in.max(1.0))).round() as u32);
            items.push(json!({
                "nombre": nombre,
                "bytes": bytes_len,
                "ancho_px": w,
                "alto_px": h,
                "dpi_estimado": dpi,
                "apta_300dpi": dpi.map(|d| d >= 280),
            }));
        }
    }
    let main_typ_path = book_dir.join("04_maquetacion").join("main.typ");
    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let manuscrito_mas_reciente = match (
        md_path.metadata().and_then(|m| m.modified()).ok(),
        main_typ_path.metadata().and_then(|m| m.modified()).ok(),
    ) {
        (Some(md_t), Some(typ_t)) => md_t > typ_t + std::time::Duration::from_secs(1),
        _ => false,
    };

    Ok(json!({
        "imagenes": items,
        "main_typ": fs::read_to_string(&main_typ_path).unwrap_or_default(),
        "manuscrito_mas_reciente": manuscrito_mas_reciente,
        "estructura": books::list_book_structure(&book_dir, &meta),
    }))
}

#[tauri::command]
fn upload_image_cmd(app: AppHandle, slug: String, filename: String, data_b64: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let bytes = B64.decode(data_b64).map_err(|e| e.to_string())?;
    if bytes.is_empty() || bytes.len() > images::MAX_IMAGE_BYTES {
        return Err("La imagen está vacía o supera los 25 MB.".into());
    }
    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let safe_name = images::sanitize_image_filename(&filename, &img_dir)?;
    let target = img_dir.join(&safe_name);
    fs::write(&target, &bytes).map_err(|e| e.to_string())?;

    let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
    let trim_w_in = images::parse_length_inches(meta.get("ancho").map(|s| s.as_str()).unwrap_or("6in"), 6.0);
    let trim_h_in = images::parse_length_inches(meta.get("alto").map(|s| s.as_str()).unwrap_or("9in"), 9.0);
    let dims = images::read_image_dimensions(&target);
    let (w, h) = dims.unwrap_or((0, 0));
    let dpi = dims.map(|(dw, dh)| ((dw as f64 / trim_w_in.max(1.0)).min(dh as f64 / trim_h_in.max(1.0))).round() as u32);
    books::append_changelog(&book_dir, &format!("Subida imagen `{safe_name}` a 02_manuscrito/imagenes/."));

    Ok(json!({
        "ok": true,
        "imagen": {
            "nombre": safe_name,
            "bytes": bytes.len(),
            "ancho_px": w,
            "alto_px": h,
            "dpi_estimado": dpi,
            "apta_300dpi": dpi.map(|d| d >= 280),
        }
    }))
}

#[tauri::command]
fn upload_portada_cmd(app: AppHandle, slug: String, filename: String, data_b64: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let bytes = B64.decode(data_b64).map_err(|e| e.to_string())?;
    if bytes.is_empty() || bytes.len() > images::MAX_IMAGE_BYTES {
        return Err("Portada vacía o mayor de 25 MB.".into());
    }
    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    fs::create_dir_all(&img_dir).map_err(|e| e.to_string())?;
    let base = filename.split(['/', '\\']).next_back().unwrap_or("portada.jpg");
    let safe_name = images::sanitize_image_filename(&format!("portada-{base}"), &img_dir)?;
    fs::write(img_dir.join(&safe_name), &bytes).map_err(|e| e.to_string())?;
    let mut meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
    meta.insert("portada".into(), safe_name.clone());
    fs::write(book_dir.join("libro.yaml"), books::dump_simple_yaml(&meta)).map_err(|e| e.to_string())?;
    books::append_changelog(&book_dir, &format!("Configurada portada EPUB: `{safe_name}`."));
    Ok(json!({ "ok": true, "portada": safe_name }))
}

#[tauri::command]
fn delete_image_cmd(app: AppHandle, slug: String, nombre: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let fname = nombre.split(['/', '\\']).next_back().unwrap_or("").trim();
    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    let target = img_dir.join(fname);
    if fname.is_empty() || !target.is_file() {
        return Err("Imagen no encontrada".into());
    }
    fs::remove_file(&target).map_err(|e| e.to_string())?;
    books::append_changelog(&book_dir, &format!("Eliminada imagen `{fname}`."));
    Ok(json!({ "ok": true }))
}

#[tauri::command]
async fn insert_image_cmd(app: AppHandle, slug: String, payload: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        images::insert_image_into_book(&p, &book_dir, &payload)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn save_main_typ_cmd(app: AppHandle, slug: String, contenido: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let maq_dir = book_dir.join("04_maquetacion");
    fs::create_dir_all(&maq_dir).map_err(|e| e.to_string())?;
    let main_typ = maq_dir.join("main.typ");
    if main_typ.exists() {
        let _ = fs::copy(&main_typ, maq_dir.join("main.typ.bak"));
    }
    fs::write(&main_typ, contenido).map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn regenerar_typ_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
    let main_typ = books::ensure_main_typ(&book_dir, &meta, true)?;
    books::append_changelog(&book_dir, "Regenerado 04_maquetacion/main.typ desde 02_manuscrito/manuscrito.md (backup en main.typ.bak).");
    Ok(json!({ "ok": true, "main_typ": fs::read_to_string(main_typ).unwrap_or_default() }))
}

#[tauri::command]
async fn compile_book_cmd(app: AppHandle, slug: String, target: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        paths::sync_plantillas(&p);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        Ok(compile::compile_book_target(&p, &book_dir, target.as_deref().unwrap_or("all")))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn get_epub_md_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let custom_path = book_dir.join("04_maquetacion").join("epub.md");
    let base_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let personalizado = custom_path.exists();
    let contenido = if personalizado {
        fs::read_to_string(&custom_path).unwrap_or_default()
    } else {
        fs::read_to_string(&base_path).unwrap_or_default()
    };
    Ok(json!({ "personalizado": personalizado, "contenido": contenido }))
}

#[tauri::command]
fn save_epub_md_cmd(app: AppHandle, slug: String, contenido: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let maq_dir = book_dir.join("04_maquetacion");
    fs::create_dir_all(&maq_dir).map_err(|e| e.to_string())?;
    fs::write(maq_dir.join("epub.md"), &contenido).map_err(|e| e.to_string())?;
    books::append_changelog(&book_dir, "Actualizada edición digital independiente (04_maquetacion/epub.md).");
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn reset_epub_md_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let custom_path = book_dir.join("04_maquetacion").join("epub.md");
    if custom_path.exists() {
        let _ = fs::remove_file(&custom_path);
    }
    let contenido = fs::read_to_string(book_dir.join("02_manuscrito").join("manuscrito.md")).unwrap_or_default();
    books::append_changelog(&book_dir, "EPUB vuelto a sincronizar con 02_manuscrito/manuscrito.md.");
    Ok(json!({ "ok": true, "contenido": contenido }))
}

#[tauri::command]
fn get_secciones_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    Ok(json!({ "secciones": books::list_book_sections(&book_dir) }))
}

#[tauri::command]
fn get_galeradas_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    Ok(json!({ "notas": books::read_galeradas(&book_dir) }))
}

#[tauri::command]
fn save_galeradas_cmd(app: AppHandle, slug: String, notas: Vec<Value>) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    books::write_galeradas(&book_dir, &notas)?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn get_preflight_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    Ok(preflight::build_preflight_report(&book_dir))
}

#[tauri::command]
fn get_changelog_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    Ok(json!({ "contenido": fs::read_to_string(book_dir.join("CHANGELOG.md")).unwrap_or_default() }))
}

#[tauri::command]
fn read_book_binary(app: AppHandle, slug: String, kind: String, name: Option<String>) -> Result<String, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let path: PathBuf = match kind.as_str() {
        "pdf" => book_dir.join("05_salida").join(format!("{slug}.pdf")),
        "epub" => book_dir.join("05_salida").join(format!("{slug}.epub")),
        "imagen" => {
            let fname = name.unwrap_or_default();
            let clean = fname.split(['/', '\\']).next_back().unwrap_or("").trim();
            book_dir.join("02_manuscrito").join("imagenes").join(clean)
        }
        _ => return Err("Tipo de archivo no válido".into()),
    };
    let bytes = fs::read(&path).map_err(|_| "Archivo no encontrado".to_string())?;
    Ok(B64.encode(bytes))
}

#[tauri::command]
fn get_rutas_cmd(app: AppHandle, slug: Option<String>) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    paths::get_paths_info(&p, slug.as_deref())
}

#[tauri::command]
fn set_data_dir_cmd(app: AppHandle, data_dir: String) -> Result<Value, String> {
    let new_paths = paths::set_custom_data_dir(&app, &data_dir)?;
    Ok(json!({
        "ok": true,
        "data_dir": new_paths.data_dir.to_string_lossy(),
        "rutas": paths::get_paths_info(&new_paths, None)?,
    }))
}

#[tauri::command]
fn open_local_folder_cmd(app: AppHandle, ruta: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let mut target = paths::ensure_within_data_dir(&p, &ruta)?;
    if target.is_file() {
        if let Some(parent) = target.parent() {
            target = parent.to_path_buf();
        }
    }
    let _ = fs::create_dir_all(&target);
    app.opener()
        .open_path(target.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true, "ruta": target.to_string_lossy() }))
}

#[tauri::command]
fn open_output_file_cmd(app: AppHandle, slug: String, kind: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let target = match kind.as_str() {
        "pdf" => book_dir.join("05_salida").join(format!("{slug}.pdf")),
        "epub" => book_dir.join("05_salida").join(format!("{slug}.epub")),
        _ => return Err("Tipo no válido".into()),
    };
    if !target.exists() {
        return Err("Primero genera el PDF y EPUB.".into());
    }
    app.opener()
        .open_path(target.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
fn export_book_file_cmd(app: AppHandle, slug: String, kind: String, dest_path: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    let src = match kind.as_str() {
        "pdf" => book_dir.join("05_salida").join(format!("{slug}.pdf")),
        "epub" => book_dir.join("05_salida").join(format!("{slug}.epub")),
        _ => return Err("Tipo no válido".into()),
    };
    if !src.exists() {
        return Err("El archivo todavía no se ha generado.".into());
    }
    fs::copy(&src, &dest_path).map_err(|e| format!("No se pudo guardar la copia: {e}"))?;
    Ok(json!({ "ok": true, "destino": dest_path }))
}

#[tauri::command]
fn backup_before_update_cmd(app: AppHandle) -> Value {
    let p = paths::get_paths(&app);
    let b = paths::create_upgrade_backup(&p, &format!("pre-update-from-{}", paths::APP_VERSION));
    json!({ "ok": true, "backup": b.map(|x| x.to_string_lossy().to_string()) })
}

const DEFAULT_TELEMETRY_URL: &str = "https://maquetia-logs.visparra.workers.dev/report";

#[tauri::command]
fn get_app_log_cmd(app: AppHandle) -> Value {
    let p = paths::get_paths(&app);
    let log_path = p.data_dir.join("maquetia.log");
    let full = fs::read_to_string(&log_path).unwrap_or_default();
    let tail: Vec<&str> = full.lines().rev().take(80).collect::<Vec<_>>().into_iter().rev().collect();
    json!({ "log": tail.join("\n"), "ruta": log_path.to_string_lossy() })
}

#[tauri::command]
async fn insert_block_cmd(
    app: AppHandle,
    slug: String,
    snippet: String,
    linea_seccion: Option<usize>,
    epub_snippet: Option<String>,
    posicion: Option<String>,
    ancla_texto: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
        let main_typ = books::ensure_main_typ(&book_dir, &meta, false)?;
        let typ_text = books::ensure_ilustracion_import(&fs::read_to_string(&main_typ).unwrap_or_default());
        let mut lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();

        let pos = posicion.as_deref().unwrap_or("inicio_capitulo");
        let idx = if (pos == "despues_pagina" || pos == "antes_pagina") && ancla_texto.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
            if let Some(found) = images::find_anchor_line(&lines, ancla_texto.as_deref().unwrap_or(""), pos == "despues_pagina") {
                if pos == "antes_pagina" { found } else { (found + 1).min(lines.len()) }
            } else {
                match linea_seccion {
                    Some(ls) if ls >= 1 && ls <= lines.len() => ls,
                    _ => lines.len(),
                }
            }
        } else if pos == "fin_capitulo" {
            match linea_seccion {
                Some(ls) if ls >= 1 && ls <= lines.len() => {
                    let mut end_idx = lines.len();
                    for (i, line) in lines.iter().enumerate().skip(ls) {
                        if line.trim_start().starts_with("= ") {
                            end_idx = i;
                            break;
                        }
                    }
                    end_idx
                }
                _ => lines.len(),
            }
        } else if pos == "final_libro" {
            lines.len()
        } else {
            match linea_seccion {
                Some(ls) if ls >= 1 && ls <= lines.len() => ls,
                _ => lines.len(),
            }
        };

        lines.insert(idx, format!("\n{}\n", snippet.trim()));
        fs::write(&main_typ, lines.join("\n") + "\n").map_err(|e| e.to_string())?;
        let mut target = "pdf";
        if let Some(es) = epub_snippet.filter(|s| !s.trim().is_empty()) {
            let custom_epub = book_dir.join("04_maquetacion").join("epub.md");
            let epub_target = if custom_epub.exists() {
                custom_epub
            } else {
                book_dir.join("02_manuscrito").join("manuscrito.md")
            };
            if epub_target.exists() {
                let mut md = fs::read_to_string(&epub_target).unwrap_or_default();
                md.push_str("\n\n");
                md.push_str(es.trim());
                md.push('\n');
                let _ = fs::write(&epub_target, md);
                target = "all";
            }
        }
        books::append_changelog(&book_dir, if target == "all" {
            "Insertado bloque editorial en Papel y Digital (adaptado a Kindle)."
        } else {
            "Insertado bloque editorial (Solo papel)."
        });
        let comp = compile::compile_book_target(&p, &book_dir, target);
        Ok(json!({ "ok": true, "compilacion": comp }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tighten_chapter_cmd(app: AppHandle, slug: String, linea_seccion: usize) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
        let main_typ = books::ensure_main_typ(&book_dir, &meta, false)?;
        let typ_text = books::ensure_ilustracion_import(&fs::read_to_string(&main_typ).unwrap_or_default());
        let mut lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();
        if linea_seccion < 1 || linea_seccion > lines.len() {
            return Err("Capítulo no encontrado en main.typ.".into());
        }
        let start = linea_seccion; // línea siguiente al título `= Capítulo`
        let mut end = lines.len();
        for (i, line) in lines.iter().enumerate().skip(start) {
            if line.trim_start().starts_with("= ") {
                end = i;
                break;
            }
        }
        let slice_txt = lines[start..end].join("\n");
        
        let toggled_off = if slice_txt.trim_start().starts_with("#encajar-capitulo[") {
            // Quitar ajuste si ya estaba aplicado
            let trimmed = slice_txt.trim();
            let inner = trimmed
                .strip_prefix("#encajar-capitulo[")
                .and_then(|s| s.strip_suffix(']'))
                .unwrap_or(trimmed);
            let replacement: Vec<String> = inner.lines().map(|l| l.to_string()).collect();
            lines.splice(start..end, replacement);
            true
        } else {
            let mut wrapped = Vec::with_capacity(end - start + 2);
            wrapped.push("#encajar-capitulo[".into());
            wrapped.extend(lines[start..end].iter().cloned());
            wrapped.push("]".into());
            lines.splice(start..end, wrapped);
            false
        };
        fs::write(&main_typ, lines.join("\n") + "\n").map_err(|e| e.to_string())?;
        let comp = compile::compile_book_target(&p, &book_dir, "pdf");
        Ok(json!({ "ok": true, "activado": !toggled_off, "compilacion": comp }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_image_in_typ_cmd(
    app: AppHandle,
    slug: String,
    nombre: String,
    modo: String,
    ancho: String,
    sangre: bool,
    pie: String,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        let meta = books::parse_simple_yaml(&book_dir.join("libro.yaml"));
        let main_typ = books::ensure_main_typ(&book_dir, &meta, false)?;
        let typ_text = books::ensure_ilustracion_import(&fs::read_to_string(&main_typ).unwrap_or_default());
        let src = format!("/libros/{slug}/02_manuscrito/imagenes/{nombre}");
        let pie_esc = pie.trim().replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]");
        let new_call = if modo == "bloque" {
            if !pie_esc.is_empty() {
                format!("#ilustracion(\"{src}\", ancho: {ancho}, pie: [{pie_esc}])")
            } else {
                format!("#ilustracion(\"{src}\", ancho: {ancho})")
            }
        } else if sangre {
            format!("#lamina(\"{src}\", sangre: true)")
        } else if !pie_esc.is_empty() {
            format!("#lamina(\"{src}\", pie: [{pie_esc}])")
        } else {
            format!("#lamina(\"{src}\")")
        };
        let pat = format!(r#"#(?:lamina|ilustracion)\([^)\n]*{}[^)\n]*\)"#, regex::escape(&nombre));
        let re = Regex::new(&pat).map_err(|e| e.to_string())?;
        if !re.is_match(&typ_text) {
            return Err("Esta imagen aún no está insertada en el libro. Usa «Insertar» primero.".into());
        }
        let updated = re.replace(&typ_text, regex::NoExpand(&new_call)).into_owned();
        fs::write(&main_typ, updated).map_err(|e| e.to_string())?;
        let comp = compile::compile_book_target(&p, &book_dir, "pdf");
        Ok(json!({ "ok": true, "compilacion": comp }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_line_from_typ_cmd(app: AppHandle, slug: String, linea: Option<usize>, nombre_imagen: Option<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        let main_typ = book_dir.join("04_maquetacion").join("main.typ");
        let typ_text = fs::read_to_string(&main_typ).map_err(|_| "No existe 04_maquetacion/main.typ.".to_string())?;
        let _ = fs::copy(&main_typ, book_dir.join("04_maquetacion").join("main.typ.bak"));
        let mut lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();

        let target_idx = if let Some(l) = linea {
            if l >= 1 && l <= lines.len() { Some(l - 1) } else { None }
        } else if let Some(ref nom) = nombre_imagen {
            lines.iter().position(|line| (line.contains("#lamina(") || line.contains("#ilustracion(")) && line.contains(nom.as_str()))
        } else {
            None
        };

        let Some(start) = target_idx else {
            return Err("No se encontró ese elemento en el libro.".into());
        };

        let mut end = start + 1;
        let first = lines[start].trim();
        let opens = first.matches('[').count();
        let closes = first.matches(']').count();
        if opens > closes {
            let mut depth = opens - closes;
            for (i, line) in lines.iter().enumerate().skip(start + 1) {
                depth += line.matches('[').count();
                depth = depth.saturating_sub(line.matches(']').count());
                end = i + 1;
                if depth == 0 {
                    break;
                }
            }
        }

        lines.drain(start..end);
        fs::write(&main_typ, lines.join("\n") + "\n").map_err(|e| e.to_string())?;
        books::append_changelog(&book_dir, "Eliminado elemento o imagen de la maquetación (backup en main.typ.bak).");
        let comp = compile::compile_book_target(&p, &book_dir, "pdf");
        Ok(json!({ "ok": true, "compilacion": comp }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn chat_maquetacion_cmd(app: AppHandle, slug: String, mensaje: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = paths::get_paths(&app);
        let book_dir = paths::safe_book_dir(&p, &slug)?;
        ai::chat_maquetacion(&p, &book_dir, &mensaje)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn undo_chat_maquetacion_cmd(app: AppHandle, slug: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    let book_dir = paths::safe_book_dir(&p, &slug)?;
    ai::undo_chat_maquetacion(&p, &book_dir)
}

#[tauri::command]
fn toggle_fullscreen_cmd(window: tauri::Window) -> Result<bool, String> {
    let is_fs = window.is_fullscreen().unwrap_or(false);
    window.set_fullscreen(!is_fs).map_err(|e| e.to_string())?;
    Ok(!is_fs)
}

#[tauri::command]
fn send_error_report_cmd(app: AppHandle, action: String, error: String) -> Result<Value, String> {
    let p = paths::get_paths(&app);
    paths::append_app_log(&p, "REPORT", &action, &error);
    let cfg = ai::load_ai_config(&p);
    let endpoint = cfg
        .get("telemetry_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(DEFAULT_TELEMETRY_URL);

    let log_txt = fs::read_to_string(p.data_dir.join("maquetia.log")).unwrap_or_default();
    let tail: Vec<&str> = log_txt.lines().rev().take(40).collect::<Vec<_>>().into_iter().rev().collect();

    let payload = json!({
        "app": "Maquetia",
        "version": paths::APP_VERSION,
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "action": action,
        "error": error.chars().take(4000).collect::<String>(),
        "log_tail": tail.join("\n").chars().take(6000).collect::<String>(),
    });

    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post(endpoint)
        .json(&payload)
        .send()
        .map_err(|e| format!("No se pudo enviar el informe: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("El servidor de diagnóstico devolvió HTTP {}.", resp.status().as_u16()));
    }
    let body: Value = resp.json().unwrap_or_else(|_| json!({ "ok": true }));
    Ok(body)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let p = paths::get_paths(app.handle());
            let _ = fs::create_dir_all(&p.libros_dir);
            ai::run_startup_migration_guard(&p);
            paths::sync_plantillas(&p);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            detect_gemini_models,
            test_ai_config,
            list_books_cmd,
            create_book_cmd,
            get_ficha,
            save_ficha,
            get_ingesta,
            save_manuscrito_cmd,
            upload_docx,
            import_docx_cmd,
            import_gdocs_cmd,
            get_revisiones_cmd,
            save_revisiones_cmd,
            generar_revision_cmd,
            aplicar_revisiones_cmd,
            get_imagenes_cmd,
            upload_image_cmd,
            upload_portada_cmd,
            delete_image_cmd,
            insert_image_cmd,
            save_main_typ_cmd,
            regenerar_typ_cmd,
            compile_book_cmd,
            get_epub_md_cmd,
            save_epub_md_cmd,
            reset_epub_md_cmd,
            get_secciones_cmd,
            get_galeradas_cmd,
            save_galeradas_cmd,
            get_preflight_cmd,
            get_changelog_cmd,
            read_book_binary,
            get_rutas_cmd,
            set_data_dir_cmd,
            open_local_folder_cmd,
            open_output_file_cmd,
            export_book_file_cmd,
            backup_before_update_cmd,
            get_app_log_cmd,
            send_error_report_cmd,
            chat_maquetacion_cmd,
            undo_chat_maquetacion_cmd,
            insert_block_cmd,
            tighten_chapter_cmd,
            update_image_in_typ_cmd,
            remove_line_from_typ_cmd,
            toggle_fullscreen_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Maquetia");
}
