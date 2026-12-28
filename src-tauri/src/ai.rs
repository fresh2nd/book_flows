use crate::books::{
    append_changelog, dump_simple_yaml, ensure_ilustracion_import, ensure_main_typ,
    list_book_sections, parse_simple_yaml, sync_ficha_to_main_typ,
};
use crate::compile::compile_book;
use crate::images::sanitize_image_filename;
use crate::paths::{create_upgrade_backup, AppPaths, APP_VERSION};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

pub fn load_ai_config(paths: &AppPaths) -> Map<String, Value> {
    let mut map = Map::new();
    map.insert("provider".into(), json!("gemini"));
    map.insert("gemini_api_key".into(), json!(""));
    map.insert("gemini_model".into(), json!("gemini-3.5-flash-lite"));
    map.insert("claude_api_key".into(), json!(""));
    map.insert("claude_model".into(), json!("claude-3-5-sonnet-latest"));
    map.insert("ui_theme".into(), json!("suizo"));
    map.insert("last_seen_version".into(), json!(""));

    if let Ok(txt) = fs::read_to_string(&paths.config_path) {
        if let Ok(Value::Object(saved)) = serde_json::from_str::<Value>(&txt) {
            for (k, v) in saved {
                map.insert(k, v);
            }
        }
    }
    let prov = map.get("provider").and_then(|v| v.as_str()).unwrap_or("gemini");
    if prov != "gemini" && prov != "claude" {
        map.insert("provider".into(), json!("gemini"));
    }
    map
}

pub fn save_ai_config(paths: &AppPaths, payload: &Value) -> Result<Map<String, Value>, String> {
    let mut cfg = load_ai_config(paths);
    if let Some(p) = payload["provider"].as_str() {
        if p == "gemini" || p == "claude" {
            cfg.insert("provider".into(), json!(p));
        }
    }
    if let Some(t) = payload["ui_theme"].as_str() {
        if matches!(t, "clasico" | "nocturno" | "suizo") {
            cfg.insert("ui_theme".into(), json!(t));
        }
    }
    for key in ["gemini_model", "claude_model"] {
        if let Some(v) = payload[key].as_str() {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                cfg.insert(key.into(), json!(trimmed));
            }
        }
    }
    for key in ["gemini_api_key", "claude_api_key"] {
        if let Some(v) = payload[key].as_str() {
            let trimmed = v.trim();
            if trimmed == "__CLEAR__" {
                cfg.insert(key.into(), json!(""));
            } else if !trimmed.is_empty() && !trimmed.starts_with('•') {
                cfg.insert(key.into(), json!(trimmed));
            }
        }
    }
    if let Some(parent) = paths.config_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let body = serde_json::to_string_pretty(&Value::Object(cfg.clone())).map_err(|e| e.to_string())?;
    fs::write(&paths.config_path, format!("{body}\n")).map_err(|e| e.to_string())?;
    Ok(cfg)
}

pub fn public_ai_config(cfg: &Map<String, Value>) -> Value {
    let s = |k: &str, d: &str| -> String {
        cfg.get(k)
            .and_then(|v| v.as_str())
            .map(|v| v.to_string())
            .unwrap_or_else(|| d.to_string())
    };
    json!({
        "provider": s("provider", "gemini"),
        "gemini_model": s("gemini_model", "gemini-3.5-flash-lite"),
        "claude_model": s("claude_model", "claude-3-5-sonnet-latest"),
        "has_gemini_key": !s("gemini_api_key", "").is_empty(),
        "has_claude_key": !s("claude_api_key", "").is_empty(),
        "ui_theme": s("ui_theme", "suizo"),
    })
}

pub fn run_startup_migration_guard(paths: &AppPaths) {
    let mut cfg = load_ai_config(paths);
    let prev = cfg
        .get("last_seen_version")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if prev != APP_VERSION {
        if !prev.is_empty() {
            let _ = create_upgrade_backup(paths, &format!("auto-{prev}-to-{APP_VERSION}"));
        }
        cfg.insert("last_seen_version".into(), json!(APP_VERSION));
        if let Some(parent) = paths.config_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(body) = serde_json::to_string_pretty(&Value::Object(cfg)) {
            let _ = fs::write(&paths.config_path, format!("{body}\n"));
        }
    }
}

pub fn list_gemini_models(api_key: &str) -> Result<Vec<String>, String> {
    let url = format!("https://generativelanguage.googleapis.com/v1beta/models?key={api_key}");
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let detail = resp.text().unwrap_or_default();
        return Err(format!("Error listando modelos Gemini ({code}): {}", &detail[..detail.len().min(300)]));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    let mut models = Vec::new();
    if let Some(arr) = data["models"].as_array() {
        for m in arr {
            let name = m["name"].as_str().unwrap_or("");
            let supports = m["supportedGenerationMethods"]
                .as_array()
                .map(|a| a.iter().any(|x| x.as_str() == Some("generateContent")))
                .unwrap_or(false);
            if supports && name.starts_with("models/gemini") {
                if let Some((_, short)) = name.split_once('/') {
                    models.push(short.to_string());
                }
            }
        }
    }
    models.sort();
    Ok(models)
}

fn extract_retry_wait(detail: &str, retry_after_header: Option<&str>) -> Option<String> {
    if let Some(h) = retry_after_header {
        if let Ok(secs) = h.trim().parse::<u64>() {
            return Some(format_wait_secs(secs));
        }
    }
    let re_retry_in = Regex::new(r"(?i)retry in\s+(\d+(?:\.\d+)?)\s*s").unwrap();
    if let Some(c) = re_retry_in.captures(detail) {
        if let Ok(secs) = c[1].parse::<f64>() {
            return Some(format_wait_secs(secs.ceil() as u64));
        }
    }
    let re_delay = Regex::new(r#""retryDelay"\s*:\s*"(\d+)s""#).unwrap();
    if let Some(c) = re_delay.captures(detail) {
        if let Ok(secs) = c[1].parse::<u64>() {
            return Some(format_wait_secs(secs));
        }
    }
    None
}

fn format_wait_secs(secs: u64) -> String {
    if secs < 60 {
        format!("{secs} segundos")
    } else {
        let mins = secs.div_ceil(60);
        if mins == 1 { "1 minuto".into() } else { format!("{mins} minutos") }
    }
}

fn format_gemini_rate_limit(code: u16, detail: &str, retry_after: Option<&str>, is_image: bool, img_prompt: &str) -> String {
    let lower = detail.to_lowercase();
    let is_quota = code == 429 || lower.contains("resource_exhausted") || lower.contains("quota");
    if is_image && (is_quota || lower.contains("billing") || lower.contains("limit: 0")) {
        let wait_msg = extract_retry_wait(detail, retry_after)
            .map(|w| format!(" Podrás volver a intentarlo en aproximadamente {w}."))
            .unwrap_or_else(|| " Tu plan gratuito de API puede no incluir generación de imágenes o haber alcanzado el límite diario.".into());
        return format!(
            "No he podido generar la imagen automáticamente desde la API.{wait_msg}\n\
             Puedes crearla gratis con Nano Banana en https://gemini.google.com/app usando este texto y luego pegarla aquí con Ctrl+V:\n\
             «{img_prompt}»"
        );
    }
    if is_quota {
        let wait_msg = extract_retry_wait(detail, retry_after)
            .map(|w| format!("Espera aproximadamente {w} y vuelve a intentarlo."))
            .unwrap_or_else(|| "Espera un minuto y vuelve a intentarlo.".into());
        return format!("Has alcanzado el límite de peticiones de Gemini por ahora. {wait_msg}");
    }
    let snippet: String = detail.chars().take(260).collect();
    if is_image {
        format!("No se pudo generar la imagen ({code}): {snippet}")
    } else {
        format!("Error Gemini ({code}): {snippet}")
    }
}

pub fn call_gemini(api_key: &str, model: &str, prompt: &str) -> Result<String, String> {
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    );
    let body = json!({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2},
    });
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.post(&url).json(&body).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let retry_after = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        let detail = resp.text().unwrap_or_default();
        return Err(format_gemini_rate_limit(code, &detail, retry_after.as_deref(), false, ""));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    data["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .map(|s| s.to_string())
        .ok_or_else(|| "Respuesta vacía de Gemini.".into())
}

pub fn call_claude(api_key: &str, model: &str, prompt: &str) -> Result<String, String> {
    let body = json!({
        "model": model,
        "max_tokens": 4096,
        "temperature": 0.2,
        "messages": [{"role": "user", "content": prompt}],
    });
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let detail = resp.text().unwrap_or_default();
        return Err(format!("Error Claude ({code}): {}", &detail[..detail.len().min(300)]));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    let mut out = String::new();
    if let Some(arr) = data["content"].as_array() {
        for part in arr {
            if let Some(t) = part["text"].as_str() {
                out.push_str(t);
            }
        }
    }
    Ok(out)
}

pub fn parse_revision_markdown(path: &Path) -> Vec<Value> {
    let mut items = Vec::new();
    let Ok(txt) = fs::read_to_string(path) else {
        return items;
    };
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("rev");
    let re_line = Regex::new(r"^(?:[-*]|\d+\.)\s+(?:\[([ xX])\]\s+)?(.+)$").unwrap();
    let re_loc = Regex::new(r"^\[([^\]]+)\]\s*(.+)$").unwrap();
    let mut idx = 0usize;

    for raw in txt.lines() {
        let s = raw.trim();
        let Some(caps) = re_line.captures(s) else {
            continue;
        };
        idx += 1;
        let checked = caps.get(1).map(|m| m.as_str().eq_ignore_ascii_case("x")).unwrap_or(false);
        let mut body = caps[2].trim().to_string();
        let mut loc = format!("ÍTEM {idx:02}");
        if let Some(cl) = re_loc.captures(&body.clone()) {
            loc = cl[1].trim().to_string();
            body = cl[2].trim().to_string();
        }
        let (left, motivo) = if let Some((l, m)) = body.split_once('|') {
            (l.trim().to_string(), m.trim().to_string())
        } else {
            (body, String::new())
        };
        let (original, sugerencia) = if let Some((o, sg)) = left.split_once("->") {
            (o.trim().to_string(), sg.trim().to_string())
        } else if let Some((o, sg)) = left.split_once('→') {
            (o.trim().to_string(), sg.trim().to_string())
        } else {
            (String::new(), left)
        };
        items.push(json!({
            "id": format!("{stem}-{idx}"),
            "ubicacion": loc,
            "original": original,
            "sugerencia": sugerencia,
            "motivo": motivo,
            "aprobado": checked,
        }));
    }
    items
}

pub fn get_revisiones(book_dir: &Path) -> Value {
    let rev_dir = book_dir.join("03_revisiones");
    let aprobados_map: HashMap<String, bool> = fs::read_to_string(rev_dir.join("aprobados.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    let aplicadas_set: HashSet<String> = fs::read_to_string(rev_dir.join("aplicadas.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .map(|v| v.into_iter().collect())
        .unwrap_or_default();
    let descartadas_set: HashSet<String> = fs::read_to_string(rev_dir.join("descartadas.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .map(|v| v.into_iter().collect())
        .unwrap_or_default();

    let mut result = Map::new();
    for tipo in ["ortotipografia", "ortografia", "referencias", "estilo"] {
        let mut items = parse_revision_markdown(&rev_dir.join(format!("{tipo}.md")));
        for it in &mut items {
            if let Some(id) = it["id"].as_str().map(|s| s.to_string()) {
                if let Some(&ap) = aprobados_map.get(&id) {
                    it["aprobado"] = json!(ap);
                }
                it["aplicada"] = json!(aplicadas_set.contains(&id));
                it["descartada"] = json!(descartadas_set.contains(&id));
            }
        }
        result.insert(tipo.into(), Value::Array(items));
    }
    json!({ "revisiones": Value::Object(result) })
}

pub fn generar_revision(paths: &AppPaths, book_dir: &Path, tipo: &str) -> Result<Value, String> {
    let instr = match tipo {
        "ortotipografia" => "Realiza una revisión ortotipográfica en español (rayas de diálogo —, cierre de incisos, comillas «», cursivas, espacios y saltos de escena).",
        "ortografia" => "Realiza una revisión de ortografía y erratas en español (tildes, concordancia, puntuación y posibles typos).",
        "referencias" => "Revisa nombres propios, personajes reales o famosos, topónimos/lugares, fechas y referencias históricas o culturales.",
        "estilo" => "Realiza una revisión de estilo literario (ritmo, repeticiones léxicas cercanas, muletillas y sugerencias de mejora).",
        _ => return Err("Tipo de revisión no válido".into()),
    };
    let cfg = load_ai_config(paths);
    let provider = cfg.get("provider").and_then(|v| v.as_str()).unwrap_or("gemini");
    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let manuscrito_full = fs::read_to_string(&md_path)
        .map_err(|_| "No existe 02_manuscrito/manuscrito.md. Importa primero el .docx.".to_string())?;
    let manuscrito: String = manuscrito_full.chars().take(60_000).collect();

    let prompt = format!(
        "Eres un corrector editorial profesional de novela en español.\n\
         {instr}\n\
         REGLA IMPORTANTE: Ignora por completo etiquetas de imágenes (`<img>`, `![...]`) y marcas Markdown (`#`, `***`); nunca sugieras eliminar ni reformatear imágenes.\n\n\
         Devuelve ÚNICAMENTE una lista Markdown con este formato exacto por cada hallazgo:\n\
         - [ ] [CAPÍTULO O ZONA] texto original -> sugerencia | motivo breve\n\n\
         No incluyas introducción ni texto extra. Manuscrito:\n\n{manuscrito}"
    );

    let (result_md, model_used) = if provider == "claude" {
        let key = cfg.get("claude_api_key").and_then(|v| v.as_str()).unwrap_or("");
        let model = cfg.get("claude_model").and_then(|v| v.as_str()).unwrap_or("claude-3-5-sonnet-latest");
        if key.is_empty() {
            return Err("Falta la API key de Claude en Ajustes IA.".into());
        }
        (call_claude(key, model, &prompt)?, model.to_string())
    } else {
        let key = cfg.get("gemini_api_key").and_then(|v| v.as_str()).unwrap_or("");
        let model = cfg.get("gemini_model").and_then(|v| v.as_str()).unwrap_or("gemini-3.5-flash-lite");
        if key.is_empty() {
            return Err("Falta la API key de Gemini en Ajustes IA.".into());
        }
        (call_gemini(key, model, &prompt)?, model.to_string())
    };

    let slug = book_dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let rev_dir = book_dir.join("03_revisiones");
    fs::create_dir_all(&rev_dir).map_err(|e| e.to_string())?;
    let header = format!(
        "# Revisión de {tipo} — {slug}\n\n> Generada con {provider} ({model_used}) sin modificar `02_manuscrito/`.\n\n"
    );
    fs::write(rev_dir.join(format!("{tipo}.md")), format!("{header}{}\n", result_md.trim()))
        .map_err(|e| e.to_string())?;
    append_changelog(book_dir, &format!("Generado informe 03_revisiones/{tipo}.md con {provider}."));
    Ok(json!({ "ok": true, "tipo": tipo, "archivo": format!("03_revisiones/{tipo}.md") }))
}

fn try_flexible_replace(text: &str, orig: &str, sug: &str) -> Option<String> {
    if orig.is_empty() || sug.is_empty() {
        return None;
    }
    if text.contains(orig) {
        return Some(text.replacen(orig, sug, 1));
    }
    let words: Vec<&str> = orig.split_whitespace().collect();
    if words.is_empty() {
        return None;
    }
    let pattern = words
        .iter()
        .map(|w| {
            let cleaned = w.trim_matches(|c| matches!(c, '*' | '_'));
            let core = cleaned.trim_end_matches(|c: char| !c.is_alphanumeric());
            let tail = &cleaned[core.len()..];
            let build_part = |s: &str| {
                if s.starts_with('-') || s.starts_with('—') || s.starts_with('–') {
                    let rest = s.trim_start_matches(['-', '—', '–']);
                    format!(r"\\?[*_]*[-—–]\s*{}[*_]*", regex::escape(rest))
                } else {
                    format!(r"\\?[*_]*{}[*_]*", regex::escape(s))
                }
            };
            if !core.is_empty() && !tail.is_empty() {
                format!("{}{}[*_]*", build_part(core), regex::escape(tail))
            } else {
                build_part(cleaned)
            }
        })
        .collect::<Vec<_>>()
        .join(r"[\s*_\\]+");
    let re = Regex::new(&pattern).ok()?;
    if re.is_match(text) {
        Some(re.replace(text, regex::NoExpand(sug)).into_owned())
    } else {
        None
    }
}

pub fn aplicar_revisiones(paths: &AppPaths, book_dir: &Path) -> Result<Value, String> {
    let rev_dir = book_dir.join("03_revisiones");
    let md_path = book_dir.join("02_manuscrito").join("manuscrito.md");
    let mut text = fs::read_to_string(&md_path)
        .map_err(|_| "No existe 02_manuscrito/manuscrito.md.".to_string())?;
    let aprobados_txt = fs::read_to_string(rev_dir.join("aprobados.json"))
        .map_err(|_| "No existe 03_revisiones/aprobados.json.".to_string())?;
    let aprobados_map: HashMap<String, bool> = serde_json::from_str(&aprobados_txt).unwrap_or_default();
    let mut aplicadas_set: HashSet<String> = fs::read_to_string(rev_dir.join("aplicadas.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .map(|v| v.into_iter().collect())
        .unwrap_or_default();
    let descartadas_set: HashSet<String> = fs::read_to_string(rev_dir.join("descartadas.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok())
        .map(|v| v.into_iter().collect())
        .unwrap_or_default();

    let mut pending = Vec::new();
    for tipo in ["ortotipografia", "ortografia", "referencias", "estilo"] {
        for it in parse_revision_markdown(&rev_dir.join(format!("{tipo}.md"))) {
            let id = it["id"].as_str().unwrap_or("").to_string();
            if aprobados_map.get(&id).copied().unwrap_or(false)
                && !aplicadas_set.contains(&id)
                && !descartadas_set.contains(&id)
            {
                pending.push(it);
            }
        }
    }

    let batch = &pending[..pending.len().min(5)];
    let mut applied = 0usize;
    let mut applied_details = Vec::new();
    let mut manual_items = Vec::new();

    for it in batch {
        let orig_raw = it["original"].as_str().unwrap_or("").trim();
        let sug_raw = it["sugerencia"].as_str().unwrap_or("").trim();
        let orig = orig_raw.trim_matches(|c| matches!(c, '`' | '"' | '\'' | '«' | '»')).trim();
        let sug = sug_raw.trim_matches(|c| matches!(c, '`' | '"' | '\'' | '«' | '»')).trim();
        let id = it["id"].as_str().unwrap_or("").to_string();
        if !orig_raw.is_empty() && !sug_raw.is_empty() && text.contains(orig_raw) {
            text = text.replacen(orig_raw, sug_raw, 1);
            aplicadas_set.insert(id);
            applied += 1;
            applied_details.push(format!("[{}] `{orig_raw}` → `{sug_raw}`", it["ubicacion"].as_str().unwrap_or("")));
        } else if let Some(updated) = try_flexible_replace(&text, orig, sug) {
            text = updated;
            aplicadas_set.insert(id);
            applied += 1;
            applied_details.push(format!("[{}] `{orig}` → `{sug}`", it["ubicacion"].as_str().unwrap_or("")));
        } else {
            manual_items.push(it.clone());
        }
    }

    let mut ai_applied = 0usize;
    let mut motivo_pendientes = String::new();
    let cfg = load_ai_config(paths);
    let provider = cfg.get("provider").and_then(|v| v.as_str()).unwrap_or("gemini");
    let key = cfg.get(&format!("{provider}_api_key")).and_then(|v| v.as_str()).unwrap_or("");
    if !manual_items.is_empty() && key.is_empty() {
        motivo_pendientes = "El fragmento exacto no coincide literalmente en manuscrito.md y no hay API de IA configurada para localizarlo.".into();
    }
    if !manual_items.is_empty() && !key.is_empty() {
        let lista_txt: String = manual_items
            .iter()
            .map(|it| {
                let orig = it["original"].as_str().unwrap_or("");
                let arrow = if !orig.is_empty() { format!("{orig} -> ") } else { String::new() };
                format!(
                    "- id={} [{}] {}{} | {}",
                    it["id"].as_str().unwrap_or(""),
                    it["ubicacion"].as_str().unwrap_or(""),
                    arrow,
                    it["sugerencia"].as_str().unwrap_or(""),
                    it["motivo"].as_str().unwrap_or("")
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        let excerpt: String = text.chars().take(120_000).collect();
        let ai_prompt = format!(
            "Convierte estas correcciones editoriales en un array JSON de reemplazos literales exactos sobre el manuscrito.\n\
             Devuelve ÚNICAMENTE JSON válido con este formato (sin explicaciones ni bloques ```):\n\
             [{{\"id\":\"<id>\",\"original\":\"<fragmento exacto del manuscrito>\",\"reemplazo\":\"<texto corregido>\"}}]\n\
             Si una corrección no es aplicable automáticamente, omítela.\n\n\
             CORRECCIONES:\n{lista_txt}\n\n\
             EXTRACTOS DEL MANUSCRITO:\n{excerpt}"
        );
        let raw_res = if provider == "claude" {
            let model = cfg.get("claude_model").and_then(|v| v.as_str()).unwrap_or("claude-3-5-sonnet-latest");
            call_claude(key, model, &ai_prompt)
        } else {
            let model = cfg.get("gemini_model").and_then(|v| v.as_str()).unwrap_or("gemini-3.5-flash-lite");
            call_gemini(key, model, &ai_prompt)
        };
        match raw_res {
            Ok(raw_json) => {
                let re_arr = Regex::new(r"(?s)\[.*\]").unwrap();
                if let Some(m) = re_arr.find(&raw_json) {
                    if let Ok(Value::Array(patches)) = serde_json::from_str::<Value>(m.as_str()) {
                        let mut applied_ids = HashSet::new();
                        for patch in patches {
                            let orig = patch["original"].as_str().unwrap_or("").trim();
                            let rep = patch["reemplazo"].as_str().unwrap_or("").trim();
                            if !orig.is_empty() && !rep.is_empty() && text.contains(orig) {
                                text = text.replace(orig, rep);
                                ai_applied += 1;
                                if let Some(pid) = patch["id"].as_str() {
                                    applied_ids.insert(pid.to_string());
                                }
                            }
                        }
                        manual_items.retain(|it| {
                            let id = it["id"].as_str().unwrap_or("");
                            if applied_ids.contains(id) {
                                aplicadas_set.insert(id.to_string());
                                false
                            } else {
                                true
                            }
                        });
                    }
                }
                if !manual_items.is_empty() {
                    motivo_pendientes = "La sugerencia no coincide exactamente con el texto actual de manuscrito.md (puede ser una sugerencia de estilo general o ya modificada). Edítala directamente en 01 Manuscrito o descártala.".into();
                }
            }
            Err(e) => {
                motivo_pendientes = format!("No coincidió literalmente y falló el apoyo de IA: {e}");
            }
        }
    }

    let total_applied = applied + ai_applied;
    if total_applied > 0 {
        fs::write(&md_path, &text).map_err(|e| e.to_string())?;
        let mut sorted: Vec<String> = aplicadas_set.into_iter().collect();
        sorted.sort();
        let body = serde_json::to_string_pretty(&sorted).map_err(|e| e.to_string())?;
        fs::write(rev_dir.join("aplicadas.json"), format!("{body}\n")).map_err(|e| e.to_string())?;
        append_changelog(
            book_dir,
            &format!("Aplicadas {total_applied} correcciones aprobadas ({applied} exactas, {ai_applied} con IA)."),
        );
        for d in applied_details {
            append_changelog(book_dir, &format!("  {d}"));
        }
    }

    Ok(json!({
        "ok": true,
        "aplicadas": total_applied,
        "manuales": manual_items.len(),
        "con_ia": ai_applied,
        "motivo_pendientes": motivo_pendientes,
    }))
}

fn generate_gemini_image(api_key: &str, prompt: &str) -> Result<Vec<u8>, String> {
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key={api_key}"
    );
    let body = json!({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseModalities": ["IMAGE"]},
    });
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.post(&url).json(&body).send().map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let retry_after = resp.headers().get("retry-after").and_then(|v| v.to_str().ok()).map(|s| s.to_string());
        let detail = resp.text().unwrap_or_default();
        return Err(format_gemini_rate_limit(code, &detail, retry_after.as_deref(), true, prompt));
    }
    let data: Value = resp.json().map_err(|e| e.to_string())?;
    if let Some(parts) = data["candidates"][0]["content"]["parts"].as_array() {
        for part in parts {
            if let Some(b64) = part["inlineData"]["data"].as_str() {
                return B64.decode(b64).map_err(|e| e.to_string());
            }
        }
    }
    Err("Gemini no devolvió ninguna imagen en la respuesta.".into())
}

fn escape_newlines_in_json_strings(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 32);
    let mut in_str = false;
    let mut escaped = false;
    for ch in raw.chars() {
        if in_str {
            if escaped {
                out.push(ch);
                escaped = false;
            } else if ch == '\\' {
                out.push(ch);
                escaped = true;
            } else if ch == '"' {
                out.push(ch);
                in_str = false;
            } else if ch == '\n' {
                out.push_str("\\n");
            } else if ch == '\r' {
                out.push_str("\\r");
            } else if ch == '\t' {
                out.push_str("\\t");
            } else {
                out.push(ch);
            }
        } else {
            if ch == '"' {
                in_str = true;
            }
            out.push(ch);
        }
    }
    out
}

fn parse_chat_json(raw: &str) -> Value {
    let re_obj = Regex::new(r"(?s)\{.*\}").unwrap();
    if let Some(m) = re_obj.find(raw) {
        let slice = m.as_str();
        if let Ok(v) = serde_json::from_str::<Value>(slice) {
            return v;
        }
        let fixed = escape_newlines_in_json_strings(slice);
        if let Ok(v) = serde_json::from_str::<Value>(&fixed) {
            return v;
        }
        return json!({
            "respuesta": "No pude aplicar el cambio esta vez porque la respuesta no tuvo el formato esperado. Prueba a pedírmelo de forma un poco más breve o concreta.",
            "acciones": []
        });
    }
    let trimmed = raw.trim();
    if trimmed.starts_with('{') || trimmed.starts_with("```") {
        return json!({
            "respuesta": "La respuesta se cortó antes de terminar. Por favor, vuelve a intentarlo o pídemelo de forma un poco más breve.",
            "acciones": []
        });
    }
    json!({ "respuesta": trimmed, "acciones": [] })
}

pub fn chat_maquetacion(paths: &AppPaths, book_dir: &Path, mensaje: &str) -> Result<Value, String> {
    let msg = mensaje.trim();
    if msg.is_empty() {
        return Err("Escribe qué cambio o estilo quieres aplicar.".into());
    }
    let cfg = load_ai_config(paths);
    let provider = cfg.get("provider").and_then(|v| v.as_str()).unwrap_or("gemini");
    let key = cfg.get(&format!("{provider}_api_key")).and_then(|v| v.as_str()).unwrap_or("");
    if key.is_empty() {
        return Err("Configura primero tu API key de Gemini o Claude en Ajustes IA.".into());
    }

    let slug = book_dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let mut meta = parse_simple_yaml(&book_dir.join("libro.yaml"));
    let main_typ = ensure_main_typ(book_dir, &meta, false)?;
    let typ_orig = ensure_ilustracion_import(&fs::read_to_string(&main_typ).unwrap_or_default());
    let sections = list_book_sections(book_dir);
    let sec_list: String = sections
        .iter()
        .map(|s| format!("- Línea {}: {}", s["linea"], s["titulo"].as_str().unwrap_or("")))
        .collect::<Vec<_>>()
        .join("\n");
    let typ_excerpt: String = typ_orig.chars().take(45_000).collect();

    let system_prompt = format!(
        "Eres el asistente de maquetación editorial de Maquetia (Typst).\n\
         Componentes disponibles en novela.typ (ya importados):\n\
         - #bocadillo(emisor: \"Nombre\", hora: \"21:14\", lado: \"izq\" o \"der\")[texto]\n\
         - #postit(titulo: \"Nota\")[texto]\n\
         - #carta(fecha: \"12 de octubre\", firma: \"Clara\")[texto]\n\
         - #recorte(titulo: \"La Gaceta\", fuente: \"1894\")[texto]\n\
         - #cita(autor: \"Autor\")[texto]\n\
         - #escena\n\
         - #pagebreak()\n\n\
         Claves modificables de libro.yaml: fuente_cuerpo, tamano_cuerpo, interlineado, sangria, estilo_capitulo (clasico|minimalista|ornamental), separador_escena (* * *|✦|— ❖ —|linea), estilo_cabecera (clasica|minimalista|ninguna), capitular (true|false), margen_interior, margen_exterior, margen_superior, margen_inferior, dedicatoria, epigrafe.\n\n\
         Responde ÚNICAMENTE con un objeto JSON válido (sin bloques ```) con esta estructura:\n\
         {{\n\
           \"respuesta\": \"explicación breve y cercana en español de lo que haces o sugieres\",\n\
           \"acciones\": [\n\
             {{\"tipo\": \"ficha\", \"cambios\": {{\"clave\": \"valor\"}}}},\n\
             {{\"tipo\": \"reemplazar\", \"original\": \"fragmento literal exacto de main.typ\", \"reemplazo\": \"código Typst usando los componentes\"}},\n\
             {{\"tipo\": \"insertar_tras_seccion\", \"linea\": 25, \"bloque\": \"#postit(titulo: \\\"Nota\\\")[Texto]\"}},\n\
             {{\"tipo\": \"generar_imagen\", \"prompt\": \"prompt detallado en inglés estilo grabado editorial\", \"nombre\": \"ilustracion.png\", \"modo\": \"bloque\", \"linea\": 25, \"pie\": \"Pie opcional\"}}\n\
           ]\n\
         }}\n\
         Si la usuaria solo hace una pregunta o pide ideas, devuelve \"acciones\": [].\n\
         TONO: Habla siempre como una ayudante editorial cercana y clara para una autora no técnica. NUNCA menciones nombres de archivos ni términos técnicos (`main.typ`, `libro.yaml`, Typst, Markdown, código) en el campo `respuesta`.\n\
         REGLA CLAVE: `main.typ` es EXCLUSIVAMENTE para la edición impresa (PDF); el EPUB se genera aparte desde Markdown. Por tanto, todo lo que añadas en `main.typ` ya queda oculto automáticamente en el EPUB: NUNCA uses condicionales inventados como `#if not epub` ni variables que no existan en Typst.\n\
         REGLA DE IMÁGENES: NUNCA escribas `#ilustracion(...)` ni `#lamina(...)` con una ruta de imagen inventada o que no exista ya en `main.typ`. Cuando la autora pida generar o crear una imagen nueva (por ejemplo un post-it real dibujado, una ilustración o una nota a mano), usa SIEMPRE la acción `\"tipo\": \"generar_imagen\"`.\n\
         REGLAS PARA EL `prompt` DE `generar_imagen` (en inglés, pensado para insertar en un libro impreso):\n\
         - Si es un objeto suelto (post-it, carta, recorte, billete, sello, viñeta): incluye SIEMPRE `transparent PNG background (no checkerboard), isolated object, flat lay top-down view, no table, no desk, no background scene, minimal soft shadow, high-contrast legible Spanish handwriting` (respetando tildes/eñes literales si lleva texto).\n\
         - Si es una ilustración interior de escena: `editorial black-and-white ink illustration, fine line art, high contrast for paperback printing, vignette fading smoothly into pure white background, no borders, no random text` (salvo que pida color).\n\
         - Si es un mapa: `vertical 2:3 portrait book map, crisp dark ink lines on pure white or very light parchment, legible labels`.\n\
         - Si es una lámina a página completa: `vertical 2:3 portrait composition`.\n\n\
         SECCIONES DEL LIBRO:\n{sec_list}\n\n\
         FICHA ACTUAL: {}\n\n\
         EXTRACTO DE main.typ:\n{typ_excerpt}\n\n\
         PETICIÓN DE LA AUTORA: {msg}",
        serde_json::to_string(&meta).unwrap_or_default()
    );

    let raw = if provider == "claude" {
        let model = cfg.get("claude_model").and_then(|v| v.as_str()).unwrap_or("claude-3-5-sonnet-latest");
        call_claude(key, model, &system_prompt)?
    } else {
        let model = cfg.get("gemini_model").and_then(|v| v.as_str()).unwrap_or("gemini-3.5-flash-lite");
        call_gemini(key, model, &system_prompt)?
    };

    let parsed: Value = parse_chat_json(&raw);

    let respuesta = parsed["respuesta"].as_str().unwrap_or("Listo.").to_string();
    let acciones = parsed["acciones"].as_array().cloned().unwrap_or_default();

    if acciones.is_empty() {
        return Ok(json!({
            "ok": true,
            "respuesta": respuesta,
            "cambios_aplicados": 0,
            "puede_deshacer": false,
        }));
    }

    // Guardar backup para Deshacer en 1 clic
    let _ = fs::copy(&main_typ, book_dir.join("04_maquetacion").join("main.typ.chat.bak"));
    let _ = fs::copy(book_dir.join("libro.yaml"), book_dir.join("libro.yaml.chat.bak"));

    let mut typ_text = typ_orig;
    let mut ficha_changed = false;
    let mut typ_changed = false;
    let mut applied_count = 0usize;
    let mut extra_notes: Vec<String> = Vec::new();

    const VALID_FICHA_KEYS: &[&str] = &[
        "titulo", "subtitulo", "autor", "idioma", "editorial",
        "fuente_cuerpo", "tamano_cuerpo", "interlineado", "sangria",
        "estilo_capitulo", "separador_escena", "estilo_cabecera", "capitular",
        "cabecera_izq", "cabecera_der", "cabecera_texto_izq", "cabecera_texto_der",
        "cabecera_estilo", "salto_capitulo", "posicion_folio", "espacio_parrafos",
        "tema_editorial", "margen_interior", "margen_exterior", "margen_superior",
        "margen_inferior", "ancho", "alto", "sangrado",
        "dedicatoria", "epigrafe", "agradecimientos", "otros_libros", "biografia_autor",
    ];
    let re_img_ref = Regex::new(r#"#(?:ilustracion|lamina)\(\s*"([^"]+)""#).unwrap();
    let img_dir_check = book_dir.join("02_manuscrito").join("imagenes");
    let has_missing_image = |snippet: &str| -> bool {
        for c in re_img_ref.captures_iter(snippet) {
            let fname = c[1].split(['/', '\\']).next_back().unwrap_or("").trim();
            if !fname.is_empty() && !img_dir_check.join(fname).exists() {
                return true;
            }
        }
        false
    };
    let has_forbidden_typst = |snippet: &str| -> bool {
        let lower = snippet.to_lowercase();
        lower.contains("#if not epub") || lower.contains("#if epub")
    };

    for acc in &acciones {
        let tipo = acc["tipo"].as_str().unwrap_or("");
        match tipo {
            "ficha" => {
                if let Some(obj) = acc["cambios"].as_object() {
                    for (k, v) in obj {
                        if !VALID_FICHA_KEYS.contains(&k.as_str()) {
                            continue;
                        }
                        let s = match v {
                            Value::Bool(b) => if *b { "true".into() } else { "false".into() },
                            Value::String(st) => st.clone(),
                            other => other.to_string(),
                        };
                        meta.insert(k.clone(), s);
                        ficha_changed = true;
                        applied_count += 1;
                    }
                }
            }
            "reemplazar" => {
                let orig = acc["original"].as_str().unwrap_or("");
                let rep = acc["reemplazo"].as_str().unwrap_or("");
                if has_forbidden_typst(rep) || has_missing_image(rep) {
                    extra_notes.push("Omití un ajuste automático que hacía referencia a una imagen que aún no existe o a una opción no compatible.".into());
                    continue;
                }
                if !orig.is_empty() && !rep.is_empty() && typ_text.contains(orig) {
                    typ_text = typ_text.replacen(orig, rep, 1);
                    typ_changed = true;
                    applied_count += 1;
                }
            }
            "insertar_tras_seccion" => {
                let linea = acc["linea"].as_u64().unwrap_or(0) as usize;
                let bloque = acc["bloque"].as_str().unwrap_or("").trim();
                if has_forbidden_typst(bloque) || has_missing_image(bloque) {
                    extra_notes.push("Omití un bloque automático que hacía referencia a una imagen que aún no existe o a una opción no compatible.".into());
                    continue;
                }
                if linea >= 1 && !bloque.is_empty() {
                    let mut lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();
                    let idx = linea.min(lines.len());
                    lines.insert(idx, format!("\n{bloque}\n"));
                    typ_text = lines.join("\n") + "\n";
                    typ_changed = true;
                    applied_count += 1;
                }
            }
            "generar_imagen" => {
                let g_key = cfg.get("gemini_api_key").and_then(|v| v.as_str()).unwrap_or("");
                if g_key.is_empty() {
                    extra_notes.push("Para generar imágenes necesitas una API key de Gemini en Ajustes IA.".into());
                    continue;
                }
                let img_prompt = acc["prompt"].as_str().unwrap_or("");
                if img_prompt.is_empty() {
                    continue;
                }
                match generate_gemini_image(g_key, img_prompt) {
                    Ok(img_bytes) => {
                        let img_dir = book_dir.join("02_manuscrito").join("imagenes");
                        let _ = fs::create_dir_all(&img_dir);
                        let raw_name = acc["nombre"].as_str().unwrap_or("ilustracion-ia.png");
                        let safe = sanitize_image_filename(raw_name, &img_dir).unwrap_or_else(|_| "ilustracion-ia.png".into());
                        if fs::write(img_dir.join(&safe), &img_bytes).is_ok() {
                            let src = format!("/libros/{slug}/02_manuscrito/imagenes/{safe}");
                            let modo = acc["modo"].as_str().unwrap_or("bloque");
                            let pie = acc["pie"].as_str().unwrap_or("").trim();
                            let snippet = if modo == "lamina" {
                                if pie.is_empty() { format!("#lamina(\"{src}\")") } else { format!("#lamina(\"{src}\", pie: [{pie}])") }
                            } else if pie.is_empty() {
                                format!("#ilustracion(\"{src}\", ancho: 80%)")
                            } else {
                                format!("#ilustracion(\"{src}\", ancho: 80%, pie: [{pie}])")
                            };
                            let linea = acc["linea"].as_u64().unwrap_or(0) as usize;
                            let mut lines: Vec<String> = typ_text.lines().map(|l| l.to_string()).collect();
                            let idx = if linea >= 1 { linea.min(lines.len()) } else { lines.len() };
                            lines.insert(idx, format!("\n{snippet}\n"));
                            typ_text = lines.join("\n") + "\n";
                            typ_changed = true;
                            applied_count += 1;
                            extra_notes.push(format!("Imagen generada e insertada: {safe}"));
                        }
                    }
                    Err(e) => extra_notes.push(e),
                }
            }
            _ => {}
        }
    }

    if typ_changed {
        fs::write(&main_typ, &typ_text).map_err(|e| e.to_string())?;
    }
    if ficha_changed {
        fs::write(book_dir.join("libro.yaml"), dump_simple_yaml(&meta)).map_err(|e| e.to_string())?;
        let _ = sync_ficha_to_main_typ(book_dir, &meta);
    }

    let mut comp = if applied_count > 0 {
        Some(compile_book(paths, book_dir))
    } else {
        None
    };

    // Rollback automático si la compilación del PDF falla para no dejar el libro roto
    let pdf_failed = comp
        .as_ref()
        .and_then(|c| c.get("pdf_ok"))
        .and_then(|v| v.as_bool())
        == Some(false);
    if pdf_failed {
        let typ_bak = book_dir.join("04_maquetacion").join("main.typ.chat.bak");
        let yaml_bak = book_dir.join("libro.yaml.chat.bak");
        if typ_bak.exists() {
            let _ = fs::copy(&typ_bak, &main_typ);
            let _ = fs::remove_file(&typ_bak);
        }
        if yaml_bak.exists() {
            let _ = fs::copy(&yaml_bak, book_dir.join("libro.yaml"));
            let _ = fs::remove_file(&yaml_bak);
        }
        applied_count = 0;
        comp = Some(compile_book(paths, book_dir));
        extra_notes.push("No pude aplicar ese cambio de forma segura, así que dejé tu libro exactamente como estaba. Prueba a pedírmelo de otra manera.".into());
    } else if applied_count > 0 {
        append_changelog(book_dir, &format!("Asistente IA de maquetación: {applied_count} cambio(s) aplicados."));
    }

    let full_reply = if extra_notes.is_empty() {
        respuesta
    } else if applied_count == 0 && acciones.iter().any(|a| a["tipo"].as_str() == Some("generar_imagen")) {
        extra_notes.join("\n\n")
    } else {
        format!("{respuesta}\n\n{}", extra_notes.join("\n"))
    };

    Ok(json!({
        "ok": true,
        "respuesta": full_reply,
        "cambios_aplicados": applied_count,
        "puede_deshacer": applied_count > 0,
        "compilacion": comp,
    }))
}

pub fn undo_chat_maquetacion(paths: &AppPaths, book_dir: &Path) -> Result<Value, String> {
    let typ_bak = book_dir.join("04_maquetacion").join("main.typ.chat.bak");
    let yaml_bak = book_dir.join("libro.yaml.chat.bak");
    if !typ_bak.exists() && !yaml_bak.exists() {
        return Err("No hay ningún cambio reciente del asistente para deshacer.".into());
    }
    if typ_bak.exists() {
        fs::copy(&typ_bak, book_dir.join("04_maquetacion").join("main.typ")).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&typ_bak);
    }
    if yaml_bak.exists() {
        fs::copy(&yaml_bak, book_dir.join("libro.yaml")).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(&yaml_bak);
    }
    append_changelog(book_dir, "Deshecho el último cambio del Asistente IA de maquetación.");
    let comp = compile_book(paths, book_dir);
    Ok(json!({ "ok": true, "compilacion": comp }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_chat_json_handles_unescaped_newlines_and_truncated_json() {
        let with_nl = "{\n\"respuesta\": \"Listo\",\n\"acciones\": [{\"tipo\": \"reemplazar\", \"original\": \"a\", \"reemplazo\": \"linea1\n\nlinea2\"}]\n}";
        let parsed = parse_chat_json(with_nl);
        assert_eq!(parsed["respuesta"], "Listo");
        assert_eq!(parsed["acciones"].as_array().unwrap().len(), 1);

        let truncated = "{\n\"respuesta\": \"¡Claro que sí! He cambiado";
        let parsed_trunc = parse_chat_json(truncated);
        assert!(!parsed_trunc["respuesta"].as_str().unwrap().starts_with('{'));
        assert!(parsed_trunc["acciones"].as_array().unwrap().is_empty());
    }

    #[test]
    fn try_flexible_replace_matches_escaped_dashes_and_italics() {
        let md = "\\-¿Llegas tarde *otra vez*? -preguntó Mateo.";
        let replaced = try_flexible_replace(md, "-¿Llegas tarde otra vez? -preguntó Mateo.", "—¿Llegas tarde otra vez? —preguntó Mateo.");
        assert!(replaced.is_some());
        assert!(replaced.unwrap().starts_with("—¿Llegas tarde"));
    }

    #[test]
    fn format_gemini_rate_limit_extracts_wait_and_offers_nano_banana_link() {
        let msg = format_gemini_rate_limit(429, r#"{"error":{"message":"Quota exceeded. Please retry in 45s."}}"#, None, true, "sticky note");
        assert!(msg.contains("45 segundos"));
        assert!(msg.contains("https://gemini.google.com/app"));
        assert!(msg.contains("«sticky note»"));
    }
}
