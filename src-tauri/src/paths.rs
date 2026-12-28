use chrono::Local;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const DEFAULT_AUTHOR: &str = "Sandra Rein";
pub const DEFAULT_LANG: &str = "es";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppPaths {
    pub app_dir: PathBuf,
    pub data_dir: PathBuf,
    pub libros_dir: PathBuf,
    pub plantillas_dir: PathBuf,
    pub fonts_dir: PathBuf,
    pub bin_dir: PathBuf,
    pub config_path: PathBuf,
}

pub fn bootstrap_config_path() -> PathBuf {
    if cfg!(target_os = "windows") {
        let base = dirs::config_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default());
        base.join("MaquetadorEditorial").join("bootstrap.json")
    } else {
        dirs::config_dir()
            .unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join(".config"))
            .join("maquetador-editorial")
            .join("bootstrap.json")
    }
}

fn load_bootstrap_data_dir() -> Option<PathBuf> {
    let p = bootstrap_config_path();
    let txt = fs::read_to_string(p).ok()?;
    let val: Value = serde_json::from_str(&txt).ok()?;
    let s = val.get("data_dir")?.as_str()?.trim();
    if s.is_empty() {
        None
    } else {
        Some(PathBuf::from(s))
    }
}

/// Elimina el prefijo `\\?\` de rutas extendidas de Windows que rompen typst.exe / pandoc.exe.
pub fn clean_path(p: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let s = p.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{stripped}"));
        }
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    p
}

pub fn append_app_log(paths: &AppPaths, level: &str, context: &str, message: &str) {
    let log_path = paths.data_dir.join("maquetia.log");
    let _ = fs::create_dir_all(&paths.data_dir);
    let ts = Local::now().format("%Y-%m-%d %H:%M:%S");
    let line = format!("[{ts}] [{level}] [{context}] {message}\n");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&log_path) {
        use std::io::Write;
        let _ = f.write_all(line.as_bytes());
    }
}

pub fn resolve_resource_dir(app: &AppHandle) -> PathBuf {
    if let Ok(res_dir) = app.path().resource_dir() {
        let res_dir = clean_path(res_dir);
        if res_dir.join("plantillas").exists() {
            return res_dir;
        }
    }
    // Modo desarrollo (cargo tauri dev): subir desde src-tauri/
    if let Ok(cwd) = std::env::current_dir() {
        let cwd = clean_path(cwd);
        if cwd.join("plantillas").exists() {
            return cwd;
        }
        if let Some(parent) = cwd.parent() {
            if parent.join("plantillas").exists() {
                return parent.to_path_buf();
            }
        }
    }
    clean_path(std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

pub fn resolve_data_dir(app: &AppHandle) -> PathBuf {
    if let Ok(env_dir) = std::env::var("MAQUETADOR_DATA_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Some(saved) = load_bootstrap_data_dir() {
        return saved;
    }
    let home = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    let docs = if home.join("Documentos").exists() {
        home.join("Documentos")
    } else {
        dirs::document_dir().unwrap_or_else(|| home.join("Documents"))
    };
    let _ = app;
    docs.join("MaquetadorEditorial")
}

pub fn get_paths(app: &AppHandle) -> AppPaths {
    let app_dir = clean_path(resolve_resource_dir(app));
    let data_dir = clean_path(resolve_data_dir(app));
    let libros_dir = data_dir.join("libros");
    let plantillas_dir = app_dir.join("plantillas");
    let fonts_dir = if app_dir.join("fonts").exists() {
        app_dir.join("fonts")
    } else {
        app_dir.join("src-tauri").join("resources").join("fonts")
    };
    let bin_dir = if app_dir.join("bin").exists() {
        app_dir.join("bin")
    } else {
        app_dir.join("src-tauri").join("resources").join("bin")
    };
    let config_path = data_dir.join("config.local.json");
    AppPaths {
        app_dir,
        data_dir,
        libros_dir,
        plantillas_dir,
        fonts_dir,
        bin_dir,
        config_path,
    }
}

pub fn set_custom_data_dir(app: &AppHandle, new_dir: &str) -> Result<AppPaths, String> {
    let bp = bootstrap_config_path();
    let cleaned = new_dir.trim();
    if cleaned.is_empty() {
        if bp.exists() {
            let _ = fs::remove_file(&bp);
        }
    } else {
        let target = PathBuf::from(cleaned);
        fs::create_dir_all(&target).map_err(|e| format!("No se pudo crear la carpeta: {e}"))?;
        if let Some(parent) = bp.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let body = serde_json::to_string_pretty(&json!({ "data_dir": target.to_string_lossy() }))
            .map_err(|e| e.to_string())?;
        fs::write(&bp, format!("{body}\n")).map_err(|e| e.to_string())?;
    }
    let paths = get_paths(app);
    let _ = fs::create_dir_all(&paths.libros_dir);
    sync_plantillas(&paths);
    Ok(paths)
}

pub fn sync_plantillas(paths: &AppPaths) {
    if paths.data_dir == paths.app_dir {
        return;
    }
    let target = paths.data_dir.join("plantillas");
    let _ = fs::create_dir_all(&target);
    if let Ok(entries) = fs::read_dir(&paths.plantillas_dir) {
        for entry in entries.flatten() {
            let src = entry.path();
            if src.is_file() {
                if let Some(name) = src.file_name() {
                    let _ = fs::copy(&src, target.join(name));
                }
            }
        }
    }
}

pub fn find_tool(paths: &AppPaths, name: &str) -> Option<String> {
    let exe = if cfg!(target_os = "windows") {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let local = paths.bin_dir.join(&exe);
    if local.is_file() {
        return Some(local.to_string_lossy().to_string());
    }
    // Buscar en PATH del sistema
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(&exe);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

pub fn safe_book_dir(paths: &AppPaths, slug: &str) -> Result<PathBuf, String> {
    let re = Regex::new(r"^[a-z0-9][a-z0-9_-]*$").unwrap();
    if !re.is_match(slug) {
        return Err("Slug de libro no válido".into());
    }
    Ok(paths.libros_dir.join(slug))
}

pub fn create_upgrade_backup(paths: &AppPaths, tag: &str) -> Option<PathBuf> {
    let has_books = paths
        .libros_dir
        .exists()
        && fs::read_dir(&paths.libros_dir)
            .map(|mut d| d.next().is_some())
            .unwrap_or(false);
    if !paths.config_path.exists() && !has_books {
        return None;
    }
    let ts = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let re = Regex::new(r"[^a-zA-Z0-9._-]+").unwrap();
    let safe_tag = re.replace_all(tag, "-").trim_matches('-').to_string();
    let bdir = paths
        .data_dir
        .join(".backups")
        .join(format!("{}_{ts}", if safe_tag.is_empty() { "backup" } else { &safe_tag }));
    if fs::create_dir_all(&bdir).is_err() {
        return None;
    }
    if paths.config_path.exists() {
        let _ = fs::copy(&paths.config_path, bdir.join("config.local.json"));
    }
    if let Ok(entries) = fs::read_dir(&paths.libros_dir) {
        for entry in entries.flatten() {
            let item = entry.path();
            if !item.is_dir() {
                continue;
            }
            let name = match item.file_name() {
                Some(n) => n.to_string_lossy().to_string(),
                None => continue,
            };
            if name.starts_with('.') {
                continue;
            }
            for rel in ["libro.yaml", "04_maquetacion/main.typ"] {
                let src = item.join(rel);
                if src.is_file() {
                    let dst = bdir.join("libros").join(&name).join(rel);
                    if let Some(parent) = dst.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let _ = fs::copy(&src, &dst);
                }
            }
        }
    }
    Some(bdir)
}

pub fn get_paths_info(paths: &AppPaths, slug: Option<&str>) -> Result<Value, String> {
    let mut libro_val = Value::Null;
    if let Some(s) = slug {
        if !s.is_empty() {
            let book_dir = safe_book_dir(paths, s)?;
            if book_dir.exists() {
                let defs = [
                    ("01_original", "01_original", "Copia intacta del .docx original"),
                    ("02_manuscrito", "02_manuscrito", "Texto limpio en Markdown (manuscrito.md)"),
                    ("02_manuscrito/imagenes", "02_manuscrito/imagenes", "Mapas e ilustraciones del libro"),
                    ("03_revisiones", "03_revisiones", "Informes editoriales y notas de galeradas"),
                    ("04_maquetacion", "04_maquetacion", "Plantilla y código Typst (main.typ)"),
                    ("05_salida", "05_salida", "PDF imprenta y EPUB listos para KDP"),
                ];
                let carpetas: Vec<Value> = defs
                    .iter()
                    .map(|(rel, title, desc)| {
                        let p = book_dir.join(rel);
                        let count = if p.exists() {
                            fs::read_dir(&p)
                                .map(|it| it.flatten().filter(|e| e.path().is_file()).count())
                                .unwrap_or(0)
                        } else {
                            0
                        };
                        json!({
                            "clave": rel,
                            "titulo": title,
                            "descripcion": desc,
                            "ruta": p.to_string_lossy(),
                            "existe": p.exists(),
                            "archivos": count,
                        })
                    })
                    .collect();
                libro_val = json!({
                    "slug": s,
                    "ruta": book_dir.to_string_lossy(),
                    "ficha_path": book_dir.join("libro.yaml").to_string_lossy(),
                    "carpetas": carpetas,
                });
            }
        }
    }

    Ok(json!({
        "data_dir": paths.data_dir.to_string_lossy(),
        "app_dir": paths.app_dir.to_string_lossy(),
        "libros_dir": paths.libros_dir.to_string_lossy(),
        "config_path": paths.config_path.to_string_lossy(),
        "log_path": paths.data_dir.join("maquetia.log").to_string_lossy(),
        "version": APP_VERSION,
        "modo": "nativo (Tauri)",
        "libro": libro_val,
    }))
}

pub fn ensure_within_data_dir(paths: &AppPaths, raw_path: &str) -> Result<PathBuf, String> {
    let data_root = fs::canonicalize(&paths.data_dir).unwrap_or_else(|_| paths.data_dir.clone());
    let candidate = Path::new(raw_path);
    let target = if candidate.exists() {
        fs::canonicalize(candidate).unwrap_or_else(|_| candidate.to_path_buf())
    } else {
        candidate.to_path_buf()
    };
    if target != data_root && !target.starts_with(&data_root) {
        return Err("Solo se pueden abrir carpetas dentro de la biblioteca de Maquetia.".into());
    }
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn clean_path_strips_windows_extended_prefix() {
        let p = clean_path(PathBuf::from(r"\\?\C:\Users\Sandra\Documents\MaquetadorEditorial"));
        assert_eq!(p, PathBuf::from(r"C:\Users\Sandra\Documents\MaquetadorEditorial"));
    }

    #[cfg(windows)]
    #[test]
    fn clean_path_strips_windows_unc_prefix() {
        let p = clean_path(PathBuf::from(r"\\?\UNC\server\share\libros"));
        assert_eq!(p, PathBuf::from(r"\\server\share\libros"));
    }

    #[test]
    fn clean_path_keeps_unix_paths_intact() {
        let p = clean_path(PathBuf::from("/home/sandra/Documentos/MaquetadorEditorial"));
        assert_eq!(p, PathBuf::from("/home/sandra/Documentos/MaquetadorEditorial"));
    }
}
