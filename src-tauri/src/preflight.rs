use crate::books::parse_simple_yaml;
use crate::images::{parse_length_inches, read_image_dimensions};
use regex::bytes::Regex as BytesRegex;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub fn count_pdf_pages(pdf_path: &Path) -> Option<usize> {
    let raw = fs::read(pdf_path).ok()?;
    let re_count = BytesRegex::new(r"/Type\s*/Pages\b[^>]*/Count\s+(\d+)").ok()?;
    let mut max_c = 0usize;
    for caps in re_count.captures_iter(&raw) {
        if let Ok(s) = std::str::from_utf8(&caps[1]) {
            if let Ok(n) = s.parse::<usize>() {
                if n > max_c {
                    max_c = n;
                }
            }
        }
    }
    if max_c > 0 {
        return Some(max_c);
    }
    let re_page = BytesRegex::new(r"/Type\s*/Page\b").ok()?;
    let count = re_page.find_iter(&raw).count();
    if count > 0 { Some(count) } else { None }
}

pub fn build_preflight_report(book_dir: &Path) -> Value {
    let slug = book_dir
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "libro".into());
    let meta = parse_simple_yaml(&book_dir.join("libro.yaml"));
    let pdf_path = book_dir.join("05_salida").join(format!("{slug}.pdf"));
    let epub_path = book_dir.join("05_salida").join(format!("{slug}.epub"));
    let mut checks = Vec::new();

    let trim_w_in = parse_length_inches(meta.get("ancho").map(|s| s.as_str()).unwrap_or("6in"), 6.0);
    let trim_h_in = parse_length_inches(meta.get("alto").map(|s| s.as_str()).unwrap_or("9in"), 9.0);
    let bleed_in = parse_length_inches(meta.get("sangrado").map(|s| s.as_str()).unwrap_or("0mm"), 0.0);
    let interior_cm =
        parse_length_inches(meta.get("margen_interior").map(|s| s.as_str()).unwrap_or("2.2cm"), 2.2 / 2.54) * 2.54;

    let real_pages = count_pdf_pages(&pdf_path);
    let est_pages = meta
        .get("paginas_estimadas")
        .and_then(|s| s.trim().parse::<usize>().ok());
    let pages_used = real_pages.or(est_pages).unwrap_or(0);

    if pdf_path.exists() {
        let p_str = real_pages.map(|n| n.to_string()).unwrap_or_else(|| "?".into());
        checks.push(json!({
            "nivel": "ok",
            "titulo": format!("PDF listo ({p_str} páginas reales)"),
            "detalle": format!(
                "Corte {:.1} × {:.1} cm ({:.2} × {:.2} in) · Sangrado {:.1} mm.",
                trim_w_in * 2.54, trim_h_in * 2.54, trim_w_in, trim_h_in, bleed_in * 25.4
            ),
        }));
    } else {
        checks.push(json!({
            "nivel": "error",
            "titulo": "Falta generar el PDF",
            "detalle": "Pulsa «Actualizar PDF y EPUB» para generar las galeradas.",
        }));
    }

    if epub_path.exists() {
        checks.push(json!({
            "nivel": "ok",
            "titulo": "EPUB generado",
            "detalle": format!("05_salida/{slug}.epub listo para revisar en Calibre o Kindle."),
        }));
    } else {
        checks.push(json!({
            "nivel": "warn",
            "titulo": "EPUB aún no generado",
            "detalle": "Genera el libro para crear el archivo digital.",
        }));
    }

    if pages_used >= 24 {
        let min_cm = if pages_used > 700 {
            2.22
        } else if pages_used > 500 {
            1.91
        } else if pages_used > 300 {
            1.59
        } else if pages_used > 150 {
            1.27
        } else {
            0.95
        };
        if interior_cm >= min_cm {
            checks.push(json!({
                "nivel": "ok",
                "titulo": format!("Margen de lomo apto para KDP ({interior_cm:.2} cm)"),
                "detalle": format!("Mínimo KDP para {pages_used} páginas: {min_cm} cm."),
            }));
        } else {
            checks.push(json!({
                "nivel": "error",
                "titulo": format!("Margen de lomo insuficiente ({interior_cm:.2} cm)"),
                "detalle": format!("Amazon KDP exige al menos {min_cm} cm para {pages_used} páginas."),
            }));
        }
    }

    let portada = meta.get("portada").map(|s| s.trim()).unwrap_or("");
    if !portada.is_empty() && book_dir.join("02_manuscrito").join("imagenes").join(portada).exists() {
        checks.push(json!({
            "nivel": "ok",
            "titulo": "Portada EPUB configurada",
            "detalle": format!("Se incrusta `{portada}` en el EPUB."),
        }));
    } else {
        checks.push(json!({
            "nivel": "warn",
            "titulo": "Sin portada EPUB",
            "detalle": "Puedes subir una portada en Ficha técnica (Fase 00) para incluirla en el EPUB.",
        }));
    }

    let img_dir = book_dir.join("02_manuscrito").join("imagenes");
    let mut low_dpi = Vec::new();
    let mut total_imgs = 0usize;
    if let Ok(entries) = fs::read_dir(&img_dir) {
        for e in entries.flatten() {
            let p = e.path();
            if !p.is_file() {
                continue;
            }
            let fname = e.file_name().to_string_lossy().to_string();
            if fname == portada {
                continue;
            }
            total_imgs += 1;
            if let Some((w, h)) = read_image_dimensions(&p) {
                let dpi = ((w as f64 / trim_w_in.max(1.0)).min(h as f64 / trim_h_in.max(1.0))).round() as u32;
                if dpi < 280 {
                    low_dpi.push(format!("{fname} (~{dpi} dpi)"));
                }
            }
        }
    }
    if total_imgs == 0 {
        checks.push(json!({
            "nivel": "ok",
            "titulo": "Sin ilustraciones interiores",
            "detalle": "Libro de solo texto.",
        }));
    } else if low_dpi.is_empty() {
        checks.push(json!({
            "nivel": "ok",
            "titulo": format!("Imágenes listas para imprenta ({total_imgs})"),
            "detalle": "Todas cumplen resolución adecuada para el tamaño de corte.",
        }));
    } else {
        let preview = low_dpi.iter().take(4).cloned().collect::<Vec<_>>().join(", ");
        checks.push(json!({
            "nivel": "warn",
            "titulo": format!("Revisar resolución en {} imagen(es)", low_dpi.len()),
            "detalle": format!("Objetivo ≥ 300 dpi a página completa: {preview}"),
        }));
    }

    let cubierta = if pages_used >= 24 {
        let bleed_cover_mm = 3.175;
        let trim_w_mm = trim_w_in * 25.4;
        let trim_h_mm = trim_h_in * 25.4;
        let spine_crema_mm = pages_used as f64 * 0.0635;
        let spine_blanco_mm = pages_used as f64 * 0.0572;
        let full_h_mm = trim_h_mm + 2.0 * bleed_cover_mm;
        let full_w_crema_mm = 2.0 * trim_w_mm + spine_crema_mm + 2.0 * bleed_cover_mm;
        let full_w_blanco_mm = 2.0 * trim_w_mm + spine_blanco_mm + 2.0 * bleed_cover_mm;
        json!({
            "paginas": pages_used,
            "es_real": real_pages.is_some(),
            "lomo_crema_mm": (spine_crema_mm * 10.0).round() / 10.0,
            "lomo_blanco_mm": (spine_blanco_mm * 10.0).round() / 10.0,
            "ancho_crema_mm": (full_w_crema_mm * 10.0).round() / 10.0,
            "ancho_blanco_mm": (full_w_blanco_mm * 10.0).round() / 10.0,
            "alto_mm": (full_h_mm * 10.0).round() / 10.0,
            "ancho_crema_in": (full_w_crema_mm / 25.4 * 1000.0).round() / 1000.0,
            "alto_in": (full_h_mm / 25.4 * 1000.0).round() / 1000.0,
        })
    } else {
        Value::Null
    };

    json!({
        "checks": checks,
        "cubierta": cubierta,
        "paginas_reales": real_pages,
    })
}
