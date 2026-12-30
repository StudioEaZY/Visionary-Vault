use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::params;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::db::{now_iso, VaultDb};
use crate::handlers::HandlerResult;
use crate::messages::{SemanticAction, SemanticQuery, StateDelta};
use crate::storage::resolve_existing_thumb;
use crate::CoreError;

pub const DEFAULT_SIGLIP_MODEL_ID: &str = "siglip2-base-p16-224-int8";
pub const PADDLE_OCR_PACK_ID: &str = "paddleocr-ppocrv4-mobile";

static INDEX_PAUSED: AtomicBool = AtomicBool::new(false);
static INDEX_RUNNING: AtomicBool = AtomicBool::new(false);

struct PackFileSpec {
    name: &'static str,
    url: &'static str,
    extract_dll_from_zip: bool,
}

struct ModelPackSpec {
    id: &'static str,
    label: &'static str,
    license: &'static str,
    approx_mb: u64,
    files: &'static [PackFileSpec],
}

const SIGLIP_FILES: &[PackFileSpec] = &[
    PackFileSpec {
        name: "vision_model_quantized.onnx",
        url: "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/main/onnx/vision_model_quantized.onnx",
        extract_dll_from_zip: false,
    },
    PackFileSpec {
        name: "text_model_quantized.onnx",
        url: "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/main/onnx/text_model_quantized.onnx",
        extract_dll_from_zip: false,
    },
    PackFileSpec {
        name: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/main/tokenizer.json",
        extract_dll_from_zip: false,
    },
    PackFileSpec {
        name: "onnxruntime.dll",
        url: "https://github.com/microsoft/onnxruntime/releases/download/v1.22.0/onnxruntime-win-x64-1.22.0.zip",
        extract_dll_from_zip: true,
    },
];

const PADDLE_OCR_FILES: &[PackFileSpec] = &[
    PackFileSpec {
        name: "ch_PP-OCRv4_det_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx",
        extract_dll_from_zip: false,
    },
    PackFileSpec {
        name: "ch_PP-OCRv4_rec_infer.onnx",
        url: "https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_rec_infer.onnx",
        extract_dll_from_zip: false,
    },
    PackFileSpec {
        name: "ppocr_keys_v1.txt",
        url: "https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/ppocr/utils/ppocr_keys_v1.txt",
        extract_dll_from_zip: false,
    },
];

use std::sync::{Mutex, OnceLock};

static DOWNLOAD_PROGRESS: OnceLock<Mutex<DownloadProgressState>> = OnceLock::new();
static TEXT_WORKER: OnceLock<Mutex<Option<PersistentTextWorker>>> = OnceLock::new();

#[derive(Debug, Clone, Default)]
struct DownloadProgressState {
    active: bool,
    pack_id: String,
    current_file: String,
    file_index: usize,
    file_count: usize,
    bytes_done: u64,
    bytes_total: u64,
}

struct PersistentTextWorker {
    child: std::process::Child,
    stdin: std::process::ChildStdin,
    reader: std::io::BufReader<std::process::ChildStdout>,
}

fn dl_state() -> &'static Mutex<DownloadProgressState> {
    DOWNLOAD_PROGRESS.get_or_init(|| Mutex::new(DownloadProgressState::default()))
}

const MODEL_PACKS: &[ModelPackSpec] = &[
    ModelPackSpec {
        id: DEFAULT_SIGLIP_MODEL_ID,
        label: "SigLIP 2 Base INT8 (Vision + Text)",
        license: "Apache-2.0",
        approx_mb: 405,
        files: SIGLIP_FILES,
    },
    ModelPackSpec {
        id: PADDLE_OCR_PACK_ID,
        label: "PaddleOCR PP-OCRv4 Mobile (Det + Rec)",
        license: "Apache-2.0",
        approx_mb: 15,
        files: PADDLE_OCR_FILES,
    },
];

/// Returns the canonical channel-scoped AppData models directory.
pub fn default_models_dir() -> PathBuf {
    crate::app_paths::models_dir()
}

pub fn pack_dir(pack_id: &str) -> PathBuf {
    default_models_dir().join(pack_id)
}

fn dir_size_bytes(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            total += p.metadata().map(|m| m.len()).unwrap_or(0);
        } else if p.is_dir() {
            total += dir_size_bytes(&p);
        }
    }
    total
}

fn sha256_file_hex(path: &Path) -> Result<String, CoreError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn download_file_with_sha256(url: &str, dest: &Path) -> Result<(u64, String), CoreError> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;
    let mut resp = client
        .get(url)
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|e| CoreError::Io(std::io::Error::other(format!("download failed for {url}: {e}"))))?;

    let content_len = resp.content_length().unwrap_or(0);
    if let Ok(mut st) = dl_state().lock() {
        st.bytes_done = 0;
        st.bytes_total = content_len;
    }
    let tmp = dest.with_extension("part");
    let mut out = File::create(&tmp)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65_536];
    let mut total = 0u64;
    loop {
        let n = resp
            .read(&mut buf)
            .map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])?;
        hasher.update(&buf[..n]);
        total += n as u64;
        if let Ok(mut st) = dl_state().lock() {
            st.bytes_done = total;
        }
    }
    out.flush()?;
    drop(out);
    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp, dest)?;
    Ok((total, format!("{:x}", hasher.finalize())))
}

#[cfg(windows)]
fn extract_onnxruntime_dll(zip_path: &Path, dest_dir: &Path) -> Result<PathBuf, CoreError> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let extract_root = dest_dir.join("_ort_extract");
    let _ = fs::remove_dir_all(&extract_root);
    fs::create_dir_all(&extract_root)?;

    let status = std::process::Command::new("tar.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-xf",
            &zip_path.to_string_lossy(),
            "-C",
            &extract_root.to_string_lossy(),
        ])
        .status();

    let ok = status.map(|s| s.success()).unwrap_or(false);
    if !ok {
        let ps_cmd = format!(
            "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
            zip_path.to_string_lossy().replace('\'', "''"),
            extract_root.to_string_lossy().replace('\'', "''")
        );
        let ps_ok = std::process::Command::new("powershell.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_cmd])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if !ps_ok {
            let _ = fs::remove_dir_all(&extract_root);
            return Err(CoreError::Io(std::io::Error::other(
                "failed to extract onnxruntime.dll archive",
            )));
        }
    }

    let mut found: Option<PathBuf> = None;
    let mut stack = vec![extract_root.clone()];
    while let Some(dir) = stack.pop() {
        if let Ok(entries) = fs::read_dir(&dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else if p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.eq_ignore_ascii_case("onnxruntime.dll"))
                {
                    found = Some(p);
                    break;
                }
            }
        }
        if found.is_some() {
            break;
        }
    }

    let target = dest_dir.join("onnxruntime.dll");
    if let Some(src_dll) = found {
        fs::copy(&src_dll, &target)?;
        let _ = fs::remove_dir_all(&extract_root);
        let _ = fs::remove_file(zip_path);
        Ok(target)
    } else {
        let _ = fs::remove_dir_all(&extract_root);
        Err(CoreError::NotFound(
            "onnxruntime.dll not found inside downloaded archive".into(),
        ))
    }
}

#[cfg(not(windows))]
fn extract_onnxruntime_dll(_zip_path: &Path, _dest_dir: &Path) -> Result<PathBuf, CoreError> {
    Err(CoreError::Validation(
        "automatic ONNX Runtime DLL extraction currently targets Windows x64".into(),
    ))
}

fn build_model_status(vault: &VaultDb) -> Value {
    let models_dir = default_models_dir();
    let mut packs_json = Vec::new();
    let mut total_bytes = 0u64;
    let mut any_installed = false;

    for spec in MODEL_PACKS {
        let dir = pack_dir(spec.id);
        let mut present_files = Vec::new();
        let mut missing_files = Vec::new();
        for f in spec.files {
            if f.extract_dll_from_zip && !cfg!(windows) {
                continue;
            }
            if dir.join(f.name).is_file() {
                present_files.push(f.name);
            } else {
                missing_files.push(f.name);
            }
        }
        let installed = missing_files.is_empty();
        let bytes = dir_size_bytes(&dir);
        total_bytes += bytes;
        if installed {
            any_installed = true;
        }
        packs_json.push(json!({
            "id": spec.id,
            "label": spec.label,
            "license": spec.license,
            "approx_mb": spec.approx_mb,
            "installed": installed,
            "bytes": bytes,
            "present_files": present_files,
            "missing_files": missing_files,
        }));
    }

    let total_entries: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let missing_entries: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND link_status = 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let palettes_done: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(DISTINCT ep.entry_id) FROM entry_palettes ep JOIN entries e ON e.id = ep.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let ocr_scanned: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing' AND COALESCE(ocr_text, '') != ''",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let ocr_with_text: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL AND COALESCE(link_status, 'ok') != 'missing' AND trim(COALESCE(ocr_text, '')) != ''",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let visual_hashes_done: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(DISTINCT vh.entry_id) FROM entry_visual_hashes vh JOIN entries e ON e.id = vh.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let cloud_ai_done: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(DISTINCT ak.entry_id) FROM entry_ai_knowledge ak JOIN entries e ON e.id = ak.entry_id WHERE e.deletion_date IS NULL AND COALESCE(e.link_status, 'ok') != 'missing'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let heavy_thumbs_pending: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM heavy_thumb_queue WHERE status = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let heavy_thumbs_failed: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM heavy_thumb_queue WHERE status = 'failed'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let total_embeddings: i64 = vault
        .reader
        .query_row("SELECT COUNT(*) FROM entry_embeddings", [], |r| r.get(0))
        .unwrap_or(0);
    let pending: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM semantic_index_queue WHERE status = 'pending'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let done: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM semantic_index_queue WHERE status = 'done'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let failed: i64 = vault
        .reader
        .query_row(
            "SELECT COUNT(*) FROM semantic_index_queue WHERE status = 'failed'",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let ram_preset: String = vault
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'semantic_ram_preset'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str::<String>(&s).ok())
        .unwrap_or_else(|| "balanced_8gb".into());
    let paddle_installed = crate::ocr::PaddleOcrOnnxEngine {
        model_dir: pack_dir(PADDLE_OCR_PACK_ID),
    }
    .is_installed();
    let ocr_engine: String = vault
        .reader
        .query_row(
            "SELECT value_json FROM settings WHERE key = 'ocr_engine'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str::<String>(&s).ok())
        .unwrap_or_else(|| {
            if paddle_installed {
                "paddleocr-onnx".into()
            } else {
                "winrt".into()
            }
        });

    json!({
        "models_dir": models_dir.to_string_lossy(),
        "installed": any_installed,
        "total_bytes": total_bytes,
        "packs": packs_json,
        "index_state": {
            "running": INDEX_RUNNING.load(Ordering::Relaxed),
            "paused": INDEX_PAUSED.load(Ordering::Relaxed),
            "pending": pending,
            "done": done,
            "failed": failed,
            "total_embeddings": total_embeddings,
        },
        "pipeline": {
            "total_entries": total_entries,
            "missing_entries": missing_entries,
            "palettes_done": palettes_done,
            "ocr_scanned": ocr_scanned,
            "ocr_with_text": ocr_with_text,
            "visual_hashes_done": visual_hashes_done,
            "cloud_ai_done": cloud_ai_done,
            "heavy_thumbs_pending": heavy_thumbs_pending,
            "heavy_thumbs_failed": heavy_thumbs_failed,
        },
        "pipeline_stages": crate::pipeline_brain::build_pipeline_overview(vault),
        "ram_preset": ram_preset,
        "ocr_engine": ocr_engine,
    })
}

/// Spawns a background thread driving the ephemeral `vvault embed-worker --mode vision`
/// subprocess over pending `semantic_index_queue` items using cached 320px WebP thumbnails.
/// Encodes vectors into RaBitQ 4-bit-plane codes + int8 vectors in SQLite and shuts down
/// the worker immediately when idle or paused so ONNX Runtime RAM drops back to 0 MB.
fn maybe_spawn_vision_indexer(
    vault_dir: PathBuf,
    model_id: String,
    batch_size: usize,
    idle_timeout_secs: u64,
    threads: usize,
) -> bool {
    let dir = pack_dir(&model_id);
    let dll_ok = if cfg!(windows) {
        dir.join("onnxruntime.dll").is_file()
    } else {
        true
    };
    let vision_ok = dir.join("vision_model_quantized.onnx").is_file()
        || dir.join("vision_model.onnx").is_file();
    if !dll_ok || !vision_ok {
        return false;
    }
    let Ok(cli_bin) = crate::ocr::find_vvault_cli_binary() else {
        return false;
    };
    if INDEX_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return true;
    }

    let spawned = std::thread::Builder::new()
        .name("vvault-vision-indexer".into())
        .spawn(move || {
            use std::io::{BufRead, BufReader};
            use std::process::{Command, Stdio};

            struct RunningGuard;
            impl Drop for RunningGuard {
                fn drop(&mut self) {
                    INDEX_RUNNING.store(false, Ordering::Relaxed);
                }
            }
            let _guard = RunningGuard;

            let Ok(mut db) = VaultDb::open(&vault_dir) else {
                return;
            };
            let mut cmd = Command::new(&cli_bin);
            cmd.args([
                "embed-worker",
                "--model-dir",
                &dir.to_string_lossy(),
                "--mode",
                "vision",
                "--idle-timeout-secs",
                &idle_timeout_secs.to_string(),
                "--threads",
                &threads.to_string(),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(_) => return,
            };

            let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
                let _ = child.wait();
                return;
            };
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                let _ = child.wait();
                return;
            }
            let ready_ok = serde_json::from_str::<Value>(line.trim())
                .ok()
                .and_then(|v| v.get("engine_ready").and_then(Value::as_bool))
                .unwrap_or(false);
            if !ready_ok {
                let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
                let _ = child.wait();
                return;
            }

            while !INDEX_PAUSED.load(Ordering::Relaxed) {
                let pending_rows: Vec<(i64, Option<String>, String)> = db
                    .reader
                    .prepare(
                        "SELECT q.entry_id, q.thumb_path, COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                         FROM semantic_index_queue q
                         JOIN entries e ON e.id = q.entry_id
                         WHERE q.status = 'pending' AND e.deletion_date IS NULL
                         ORDER BY q.updated_at ASC, q.entry_id ASC
                         LIMIT ?1",
                    )
                    .ok()
                    .and_then(|mut stmt| {
                        stmt.query_map(params![batch_size as i64], |r| {
                            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                        })
                        .ok()
                        .map(|rows| rows.flatten().collect())
                    })
                    .unwrap_or_default();
                if pending_rows.is_empty() {
                    break;
                }

                type PendingEmbedding = (i64, usize, Vec<u8>, f64, f64, Vec<u8>, f64, String);
                let mut batch_embeddings: Vec<PendingEmbedding> = Vec::with_capacity(16);
                let mut batch_failed: Vec<(i64, String, String)> = Vec::new();

                let flush_batch = |db: &mut VaultDb,
                                   model_id: &str,
                                   embs: &mut Vec<PendingEmbedding>,
                                   fails: &mut Vec<(i64, String, String)>| {
                    if embs.is_empty() && fails.is_empty() {
                        return;
                    }
                    if let Ok(tx) = db.writer.transaction() {
                        for (eid, dim, bits, norm, corr, vec_bytes, scale, ts) in embs.drain(..) {
                            let _ = tx.execute(
                                "INSERT INTO entry_embeddings (entry_id, model_id, dim, rabitq_bits, rabitq_norm, rabitq_corr, vec_int8, vec_scale, updated_at)
                                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                                 ON CONFLICT(entry_id) DO UPDATE SET
                                   model_id = excluded.model_id,
                                   dim = excluded.dim,
                                   rabitq_bits = excluded.rabitq_bits,
                                   rabitq_norm = excluded.rabitq_norm,
                                   rabitq_corr = excluded.rabitq_corr,
                                   vec_int8 = excluded.vec_int8,
                                   vec_scale = excluded.vec_scale,
                                   updated_at = excluded.updated_at",
                                params![eid, model_id, dim as i64, bits, norm, corr, vec_bytes, scale, ts],
                            );
                            let _ = tx.execute(
                                "UPDATE semantic_index_queue SET status = 'done', model_id = ?1, last_error = NULL, attempts = attempts + 1, updated_at = ?2 WHERE entry_id = ?3",
                                params![model_id, ts, eid],
                            );
                        }
                        for (eid, err_msg, ts) in fails.drain(..) {
                            let _ = tx.execute(
                                "UPDATE semantic_index_queue SET status = 'failed', last_error = ?1, attempts = attempts + 1, updated_at = ?2 WHERE entry_id = ?3",
                                params![err_msg, ts, eid],
                            );
                        }
                        let _ = tx.commit();
                    }
                };

                for (eid, stored_thumb, thumb_key) in pending_rows {
                    if INDEX_PAUSED.load(Ordering::Relaxed) {
                        break;
                    }
                    let img_path = stored_thumb
                        .map(PathBuf::from)
                        .filter(|p| p.is_file())
                        .or_else(|| resolve_existing_thumb(&vault_dir, &thumb_key));
                    let now = now_iso();
                    let Some(target_path) = img_path else {
                        batch_failed.push((eid, "missing thumbnail".into(), now));
                        if batch_embeddings.len() + batch_failed.len() >= 16 {
                            flush_batch(&mut db, &model_id, &mut batch_embeddings, &mut batch_failed);
                        }
                        continue;
                    };

                    let req = json!({
                        "id": eid,
                        "op": "embed_image",
                        "path": target_path.to_string_lossy()
                    });
                    if writeln!(stdin, "{req}").is_err() || stdin.flush().is_err() {
                        INDEX_PAUSED.store(true, Ordering::Relaxed);
                        break;
                    }
                    line.clear();
                    if reader.read_line(&mut line).is_err() {
                        INDEX_PAUSED.store(true, Ordering::Relaxed);
                        break;
                    }
                    let resp: Value = match serde_json::from_str(line.trim()) {
                        Ok(v) => v,
                        Err(e) => {
                            batch_failed.push((eid, e.to_string(), now));
                            continue;
                        }
                    };
                    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
                        let err_msg = resp
                            .get("error")
                            .and_then(Value::as_str)
                            .unwrap_or("embed_image failed")
                            .to_string();
                        batch_failed.push((eid, err_msg, now));
                        continue;
                    }
                    let vec: Vec<f32> = resp
                        .get("vector")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|v| v.as_f64().map(|f| f as f32))
                                .collect()
                        })
                        .unwrap_or_default();
                    if vec.is_empty() {
                        batch_failed.push((eid, "empty vector".into(), now));
                        continue;
                    }
                    let dim = vec.len();
                    let space = vvault_brain::RabitqSpace::from_model_id(dim, &model_id);
                    let enc = space.encode(&vec);
                    let vec_int8_bytes: Vec<u8> = enc.vec_int8.iter().map(|&v| v as u8).collect();
                    batch_embeddings.push((
                        eid,
                        dim,
                        enc.bits,
                        enc.norm as f64,
                        enc.corr as f64,
                        vec_int8_bytes,
                        enc.vec_scale as f64,
                        now,
                    ));
                    if batch_embeddings.len() + batch_failed.len() >= 16 {
                        flush_batch(&mut db, &model_id, &mut batch_embeddings, &mut batch_failed);
                    }
                }
                flush_batch(&mut db, &model_id, &mut batch_embeddings, &mut batch_failed);
            }

            let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
            let _ = child.wait();
        });

    if spawned.is_err() {
        INDEX_RUNNING.store(false, Ordering::Relaxed);
        false
    } else {
        true
    }
}

/// Persistent 30s-idle text worker used by `handlers/search.rs`.
/// Reuses the warm SigLIP 2 text tower across keystrokes (~15 ms instead of 3 to 22s)
/// with `CREATE_NO_WINDOW` on Windows, and automatically exits after 30s idle so 0 MB RAM lingers.
pub fn embed_text_via_worker(text: &str) -> Option<Vec<f32>> {
    let dir = pack_dir(DEFAULT_SIGLIP_MODEL_ID);
    if !dir.join("text_model_quantized.onnx").is_file() || !dir.join("tokenizer.json").is_file() {
        return None;
    }
    let cli_bin = crate::ocr::find_vvault_cli_binary().ok()?;
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};

    let slot = TEXT_WORKER.get_or_init(|| Mutex::new(None));
    let mut guard = slot.lock().ok()?;

    // Verify existing worker is still alive.
    if let Some(ref mut w) = *guard {
        if w.child.try_wait().ok().flatten().is_some() {
            *guard = None;
        }
    }

    if guard.is_none() {
        let mut cmd = Command::new(cli_bin);
        cmd.args([
            "embed-worker",
            "--model-dir",
            &dir.to_string_lossy(),
            "--mode",
            "text",
            "--idle-timeout-secs",
            "30",
            "--threads",
            "2",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child = cmd.spawn().ok()?;
        let mut stdin = child.stdin.take()?;
        let stdout = child.stdout.take()?;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let _ = reader.read_line(&mut line);
        let ready: Value = serde_json::from_str(line.trim()).ok()?;
        if ready.get("engine_ready").and_then(Value::as_bool) != Some(true) {
            let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
            let _ = child.wait();
            return None;
        }
        *guard = Some(PersistentTextWorker {
            child,
            stdin,
            reader,
        });
    }

    let worker = guard.as_mut()?;
    let req = json!({ "op": "embed_text", "text": text });
    if writeln!(worker.stdin, "{req}").is_err() || worker.stdin.flush().is_err() {
        *guard = None;
        return None;
    }
    let mut line = String::new();
    if worker.reader.read_line(&mut line).is_err() || line.trim().is_empty() {
        *guard = None;
        return None;
    }
    let resp: Value = serde_json::from_str(line.trim()).ok()?;
    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let arr = resp.get("vector")?.as_array()?;
    let vec: Vec<f32> = arr
        .iter()
        .filter_map(|v| v.as_f64().map(|f| f as f32))
        .collect();
    if vec.is_empty() {
        None
    } else {
        Some(vec)
    }
}

/// Spawns an ephemeral `vvault embed-worker --mode vision` process to embed a single
/// cropped image file for Lightbox region `Find Similar`, then exits cleanly so idle RAM stays 0.
pub fn embed_image_path_ephemeral(image_path: &Path) -> Option<(String, Vec<f32>)> {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    let model_id = DEFAULT_SIGLIP_MODEL_ID.to_string();
    let dir = pack_dir(&model_id);
    if !dir.join("manifest.json").is_file() {
        return None;
    }
    let cli_bin = crate::ocr::find_vvault_cli_binary().ok()?;
    let mut cmd = Command::new(cli_bin);
    cmd.args([
        "embed-worker",
        "--model-dir",
        &dir.to_string_lossy(),
        "--mode",
        "vision",
        "--idle-timeout-secs",
        "10",
        "--threads",
        "2",
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().ok()?;
    let mut stdin = child.stdin.take()?;
    let stdout = child.stdout.take()?;
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    let _ = reader.read_line(&mut line);
    let ready: Value = serde_json::from_str(line.trim()).ok()?;
    if ready.get("engine_ready").and_then(Value::as_bool) != Some(true) {
        let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
        let _ = child.wait();
        return None;
    }
    let req = json!({
        "id": 1,
        "op": "embed_image",
        "path": image_path.to_string_lossy()
    });
    let _ = writeln!(stdin, "{req}");
    let _ = stdin.flush();
    line.clear();
    let read_ok = reader.read_line(&mut line).is_ok();
    let _ = writeln!(stdin, r#"{{"op":"shutdown"}}"#);
    let _ = stdin.flush();
    let _ = child.wait();
    if !read_ok || line.trim().is_empty() {
        return None;
    }
    let resp: Value = serde_json::from_str(line.trim()).ok()?;
    if resp.get("ok").and_then(Value::as_bool) != Some(true) {
        return None;
    }
    let vec: Vec<f32> = resp
        .get("vector")?
        .as_array()?
        .iter()
        .filter_map(|v| v.as_f64().map(|f| f as f32))
        .collect();
    if vec.is_empty() {
        None
    } else {
        Some((model_id, vec))
    }
}

fn compute_payload_hash(
    quick_hash: Option<&str>,
    title: &str,
    note: &str,
    tags_joined: &str,
    folders_joined: &str,
) -> String {
    let mut hasher = blake3::Hasher::new();
    hasher.update(quick_hash.unwrap_or("").as_bytes());
    hasher.update(b"\0");
    hasher.update(title.as_bytes());
    hasher.update(b"\0");
    hasher.update(note.as_bytes());
    hasher.update(b"\0");
    hasher.update(tags_joined.as_bytes());
    hasher.update(b"\0");
    hasher.update(folders_joined.as_bytes());
    hasher.finalize().to_hex()[..16].to_string()
}

fn enqueue_dirty_entries(
    vault: &mut VaultDb,
    entry_ids: Vec<i64>,
    force: bool,
    model_id: Option<String>,
) -> Result<(usize, usize), CoreError> {
    let filter_set: std::collections::HashSet<i64> = entry_ids.into_iter().collect();
    let now = now_iso();
    let rows: Vec<(i64, Option<String>, String, String)> = {
        let mut stmt = vault.reader.prepare(
            "SELECT id, quick_hash_blake3, title, note
             FROM entries
             WHERE deletion_date IS NULL
               AND COALESCE(link_status, 'ok') != 'missing'
             ORDER BY id",
        )?;
        let collected: Vec<(i64, Option<String>, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter(|(id, _, _, _)| filter_set.is_empty() || filter_set.contains(id))
            .collect();
        collected
    };

    let mut enqueued = 0usize;
    let mut unchanged = 0usize;
    let tx = vault.writer.transaction()?;
    let mut tag_stmt = tx.prepare(
        "SELECT t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 ORDER BY t.name",
    )?;
    let mut folder_stmt = tx.prepare(
        "SELECT f.name FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL ORDER BY f.name",
    )?;

    for (eid, qh, title, note) in rows {
        let tags: Vec<String> = tag_stmt
            .query_map(params![eid], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let folders: Vec<String> = folder_stmt
            .query_map(params![eid], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let phash = compute_payload_hash(
            qh.as_deref(),
            &title,
            &note,
            &tags.join(","),
            &folders.join(","),
        );
        let thumb_key = qh.clone().unwrap_or_else(|| eid.to_string());
        let thumb_path = resolve_existing_thumb(&vault.vault_dir, &thumb_key)
            .map(|p| p.to_string_lossy().to_string());

        let existing: Option<(String, Option<String>, Option<String>)> = tx
            .query_row(
                "SELECT status, payload_hash, model_id FROM semantic_index_queue WHERE entry_id = ?1",
                params![eid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .ok();

        let needs_enqueue = if force {
            true
        } else {
            match existing {
                None => true,
                Some((status, old_hash, old_model)) => {
                    let model_mismatch = model_id
                        .as_deref()
                        .is_some_and(|m| old_model.as_deref() != Some(m));
                    status == "failed" || old_hash.as_deref() != Some(&phash) || model_mismatch
                }
            }
        };

        if !needs_enqueue {
            unchanged += 1;
            continue;
        }

        tx.execute(
            "INSERT INTO semantic_index_queue (entry_id, status, model_id, thumb_path, payload_hash, attempts, last_error, updated_at)
             VALUES (?1, 'pending', ?2, ?3, ?4, 0, NULL, ?5)
             ON CONFLICT(entry_id) DO UPDATE SET
               status = 'pending',
               model_id = COALESCE(excluded.model_id, semantic_index_queue.model_id),
               thumb_path = COALESCE(excluded.thumb_path, semantic_index_queue.thumb_path),
               payload_hash = excluded.payload_hash,
               last_error = NULL,
               updated_at = excluded.updated_at",
            params![eid, model_id, thumb_path, phash, now],
        )?;
        enqueued += 1;
    }
    drop(tag_stmt);
    drop(folder_stmt);
    tx.commit()?;
    Ok((enqueued, unchanged))
}

pub fn handle_semantic_action(db: &mut Option<VaultDb>, action: SemanticAction) -> HandlerResult {
    let vault = db.as_mut().ok_or(CoreError::VaultNotOpen)?;
    match action {
        SemanticAction::EnqueueDirty {
            entry_ids,
            force,
            model_id,
        } => {
            let (enqueued, unchanged) = enqueue_dirty_entries(vault, entry_ids, force, model_id)?;
            Ok((
                json!({
                    "enqueued_count": enqueued,
                    "unchanged_count": unchanged
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::AckBatch { items, model_id } => {
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut updated = 0usize;
            for item in items {
                let status = match item.status.trim().to_ascii_lowercase().as_str() {
                    "done" | "indexed" | "ok" => "done",
                    "failed" | "error" => "failed",
                    "pending" | "retry" => "pending",
                    other => {
                        return Err(CoreError::Validation(format!(
                            "invalid semantic ack status '{other}'"
                        )));
                    }
                };
                let eff_model = item.model_id.as_deref().or(model_id.as_deref());
                let affected = tx.execute(
                    "UPDATE semantic_index_queue
                     SET status = ?1,
                         model_id = COALESCE(?2, model_id),
                         last_error = ?3,
                         attempts = attempts + 1,
                         updated_at = ?4
                     WHERE entry_id = ?5",
                    params![status, eff_model, item.error, now, item.entry_id],
                )?;
                let brain_status = match status {
                    "done" => "ready",
                    "failed" => "failed",
                    _ => "pending",
                };
                if let Some(sig) = crate::pipeline_brain::entry_source_sig(&tx, item.entry_id) {
                    let _ = crate::pipeline_brain::mark_stage(
                        &tx,
                        item.entry_id,
                        crate::pipeline_brain::STAGE_SEMANTIC,
                        brain_status,
                        &sig,
                        item.error.as_deref(),
                    );
                }
                updated += affected;
            }
            tx.commit()?;
            Ok((
                json!({ "acked_count": updated }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::DownloadModel { pack_id } => {
            let target_id = pack_id.as_deref().unwrap_or(DEFAULT_SIGLIP_MODEL_ID);
            let spec = MODEL_PACKS
                .iter()
                .find(|p| p.id == target_id)
                .ok_or_else(|| CoreError::Validation(format!("unknown model pack '{target_id}'")))?;
            let dir = pack_dir(spec.id);
            fs::create_dir_all(&dir)?;

            let mut manifest_files = Vec::new();
            let file_count = spec.files.len();
            if let Ok(mut st) = dl_state().lock() {
                st.active = true;
                st.pack_id = spec.id.to_string();
                st.file_count = file_count;
                st.file_index = 0;
                st.bytes_done = 0;
                st.bytes_total = 0;
            }
            for (idx, f) in spec.files.iter().enumerate() {
                if f.extract_dll_from_zip && !cfg!(windows) {
                    continue;
                }
                if let Ok(mut st) = dl_state().lock() {
                    st.current_file = f.name.to_string();
                    st.file_index = idx + 1;
                }
                let final_path = dir.join(f.name);
                if final_path.is_file() {
                    let bytes = final_path.metadata().map(|m| m.len()).unwrap_or(0);
                    let sha = sha256_file_hex(&final_path)?;
                    manifest_files.push(json!({
                        "name": f.name,
                        "bytes": bytes,
                        "sha256": sha,
                        "cached": true
                    }));
                    continue;
                }
                if f.extract_dll_from_zip {
                    let zip_path = dir.join("onnxruntime-win-x64.zip");
                    let _ = download_file_with_sha256(f.url, &zip_path)?;
                    let extracted = extract_onnxruntime_dll(&zip_path, &dir)?;
                    let bytes = extracted.metadata().map(|m| m.len()).unwrap_or(0);
                    let sha = sha256_file_hex(&extracted)?;
                    manifest_files.push(json!({
                        "name": f.name,
                        "bytes": bytes,
                        "sha256": sha,
                        "cached": false
                    }));
                } else {
                    let (bytes, sha) = download_file_with_sha256(f.url, &final_path)?;
                    manifest_files.push(json!({
                        "name": f.name,
                        "bytes": bytes,
                        "sha256": sha,
                        "cached": false
                    }));
                }
            }

            let manifest = json!({
                "id": spec.id,
                "label": spec.label,
                "license": spec.license,
                "verified_at": now_iso(),
                "files": manifest_files
            });
            fs::write(
                dir.join("manifest.json"),
                serde_json::to_string_pretty(&manifest).unwrap_or_default(),
            )?;
            if spec.id == PADDLE_OCR_PACK_ID {
                let _ = vault.writer.execute(
                    "INSERT INTO settings (key, value_json, updated_at)
                     VALUES ('ocr_engine', '\"paddleocr-onnx\"', ?1)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
                    params![now_iso()],
                );
            }
            if let Ok(mut st) = dl_state().lock() {
                st.active = false;
                st.current_file.clear();
            }

            Ok((
                json!({
                    "downloaded_pack": spec.id,
                    "manifest": manifest,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::RemoveModel { pack_id } => {
            INDEX_PAUSED.store(true, Ordering::Relaxed);
            INDEX_RUNNING.store(false, Ordering::Relaxed);
            if let Some(slot) = TEXT_WORKER.get() {
                if let Ok(mut guard) = slot.lock() {
                    if let Some(mut w) = guard.take() {
                        let _ = writeln!(w.stdin, r#"{{"op":"shutdown"}}"#);
                        let _ = w.child.wait();
                    }
                }
            }
            let target_id = pack_id.as_deref().unwrap_or(DEFAULT_SIGLIP_MODEL_ID);
            let dir = pack_dir(target_id);
            if dir.exists() {
                fs::remove_dir_all(&dir)?;
            }
            Ok((
                json!({
                    "removed_pack": target_id,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::ClearIndex {
            include_visual_hashes,
        } => {
            INDEX_PAUSED.store(true, Ordering::Relaxed);
            INDEX_RUNNING.store(false, Ordering::Relaxed);
            let clear_hashes = include_visual_hashes.unwrap_or(false);
            let tx = vault.writer.transaction()?;
            let emb_deleted = tx.execute("DELETE FROM entry_embeddings", [])?;
            let q_deleted = tx.execute("DELETE FROM semantic_index_queue", [])?;
            let hash_deleted = if clear_hashes {
                tx.execute("DELETE FROM entry_visual_hashes", []).unwrap_or(0)
            } else {
                0
            };
            tx.commit()?;
            Ok((
                json!({
                    "cleared": true,
                    "embeddings_deleted": emb_deleted,
                    "queue_deleted": q_deleted,
                    "visual_hashes_deleted": hash_deleted,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::ReindexAll {
            include_visual_hashes,
        } => {
            INDEX_PAUSED.store(true, Ordering::Relaxed);
            INDEX_RUNNING.store(false, Ordering::Relaxed);
            let clear_hashes = include_visual_hashes.unwrap_or(false);
            {
                let tx = vault.writer.transaction()?;
                tx.execute("DELETE FROM entry_embeddings", [])?;
                tx.execute("DELETE FROM semantic_index_queue", [])?;
                if clear_hashes {
                    let _ = tx.execute("DELETE FROM entry_visual_hashes", []);
                }
                tx.commit()?;
            }
            let (enqueued, _) =
                enqueue_dirty_entries(vault, vec![], true, Some(DEFAULT_SIGLIP_MODEL_ID.into()))?;
            INDEX_PAUSED.store(false, Ordering::Relaxed);
            let worker_spawned = maybe_spawn_vision_indexer(
                vault.vault_dir.clone(),
                DEFAULT_SIGLIP_MODEL_ID.into(),
                32,
                15,
                2,
            );
            Ok((
                json!({
                    "reindexing": true,
                    "enqueued_count": enqueued,
                    "worker_spawned": worker_spawned,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::RetryFailed { stage } => {
            let retried = crate::pipeline_brain::retry_failed_stage(vault, stage.as_deref())?;
            let _ = crate::pipeline_brain::set_brain_paused(&vault.writer, false);
            crate::idle_scheduler::reset_idle_retry_caches();
            INDEX_PAUSED.store(false, Ordering::Relaxed);
            let worker_spawned = if stage.is_none() || stage.as_deref() == Some(crate::pipeline_brain::STAGE_SEMANTIC) {
                maybe_spawn_vision_indexer(
                    vault.vault_dir.clone(),
                    DEFAULT_SIGLIP_MODEL_ID.into(),
                    32,
                    15,
                    2,
                )
            } else {
                false
            };
            Ok((
                json!({
                    "retried_count": retried,
                    "stage": stage,
                    "worker_spawned": worker_spawned,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::GlobalReindex {
            force,
            include_visual_hashes,
            clear_cloud_ai,
        } => {
            let is_force = force.unwrap_or(false);
            let clear_hashes = include_visual_hashes.unwrap_or(is_force);
            let cloud_auto = crate::pipeline_brain::get_cloud_vision_mode(&vault.reader) == "automatic";
            let reset_cloud = clear_cloud_ai.unwrap_or(is_force && cloud_auto);
            if is_force {
                INDEX_PAUSED.store(true, Ordering::Relaxed);
                INDEX_RUNNING.store(false, Ordering::Relaxed);
                let tx = vault.writer.transaction()?;
                tx.execute("DELETE FROM entry_embeddings", [])?;
                tx.execute("DELETE FROM semantic_index_queue", [])?;
                tx.execute("DELETE FROM entry_palettes", [])?;
                tx.execute("UPDATE entries SET ocr_text = '' WHERE deletion_date IS NULL", [])?;
                let _ = tx.execute("DELETE FROM heavy_thumb_queue", []);
                if clear_hashes {
                    let _ = tx.execute("DELETE FROM entry_visual_hashes", []);
                }
                if reset_cloud {
                    let _ = tx.execute("DELETE FROM entry_ai_knowledge", []);
                }
                tx.commit()?;
            } else {
                // Re-queue failed heavy thumbs cleanly on incremental global reindex.
                let _ = vault.writer.execute(
                    "UPDATE heavy_thumb_queue SET status = 'pending', attempts = 0, last_error = NULL WHERE status = 'failed'",
                    [],
                );
            }

            // Reconcile the centralized asset brain and unpause background engines.
            let _ = crate::pipeline_brain::set_brain_paused(&vault.writer, false);
            let brain_report = crate::pipeline_brain::reconcile_vault_pipeline(
                vault,
                None,
                is_force,
                reset_cloud,
            )?;

            // Reset idle retry caches and wake the background thumb/OKLab/OCR scheduler immediately.
            crate::idle_scheduler::reset_idle_retry_caches();

            let eff_model = DEFAULT_SIGLIP_MODEL_ID.to_string();
            let (enqueued, unchanged) =
                enqueue_dirty_entries(vault, vec![], is_force, Some(eff_model.clone()))?;
            INDEX_PAUSED.store(false, Ordering::Relaxed);

            let eff_preset: String = vault
                .reader
                .query_row(
                    "SELECT value_json FROM settings WHERE key = 'semantic_ram_preset'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|s| serde_json::from_str::<String>(&s).ok())
                .unwrap_or_else(|| "balanced_8gb".into());
            let eff_batch = if eff_preset == "ultra_light_4gb" { 16 } else { 32 };
            let eff_threads = if eff_preset == "ultra_light_4gb" { 1 } else { 2 };
            let worker_spawned = maybe_spawn_vision_indexer(
                vault.vault_dir.clone(),
                eff_model.clone(),
                eff_batch,
                15,
                eff_threads,
            );

            Ok((
                json!({
                    "reindexing": true,
                    "force": is_force,
                    "enqueued_count": enqueued,
                    "unchanged_count": unchanged,
                    "brain_marked_pending": brain_report.marked_pending,
                    "brain_preserved_ready": brain_report.preserved_ready,
                    "worker_spawned": worker_spawned,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::IndexStart {
            batch_size,
            model_id,
            ram_preset,
        } => {
            let _ = crate::pipeline_brain::set_brain_paused(&vault.writer, false);
            let _ = crate::pipeline_brain::reconcile_vault_pipeline(vault, None, false, false);
            crate::idle_scheduler::mark_enrichment_dirty();
            let eff_model = model_id
                .clone()
                .unwrap_or_else(|| DEFAULT_SIGLIP_MODEL_ID.to_string());
            if let Some(ref preset) = ram_preset {
                let _ = vault.writer.execute(
                    "INSERT INTO settings (key, value_json) VALUES ('semantic_ram_preset', ?1)
                     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                    params![serde_json::to_string(preset).unwrap_or_else(|_| "\"balanced_8gb\"".into())],
                );
            }
            let (enqueued, unchanged) =
                enqueue_dirty_entries(vault, vec![], false, Some(eff_model.clone()))?;
            INDEX_PAUSED.store(false, Ordering::Relaxed);

            let eff_preset = ram_preset.unwrap_or_else(|| {
                vault
                    .reader
                    .query_row(
                        "SELECT value_json FROM settings WHERE key = 'semantic_ram_preset'",
                        [],
                        |r| r.get::<_, String>(0),
                    )
                    .ok()
                    .and_then(|s| serde_json::from_str::<String>(&s).ok())
                    .unwrap_or_else(|| "balanced_8gb".into())
            });
            let tuning = {
                #[cfg(feature = "nightly")]
                {
                    vault
                        .reader
                        .query_row(
                            "SELECT value_json FROM settings WHERE key = 'brain_tuning_dev'",
                            [],
                            |r| r.get::<_, String>(0),
                        )
                        .ok()
                        .and_then(|raw| {
                            serde_json::from_str::<vvault_brain::BrainTuningConfig>(&raw).ok()
                        })
                        .map(|c| c.sanitized())
                        .unwrap_or_default()
                }
                #[cfg(not(feature = "nightly"))]
                {
                    vvault_brain::BrainTuningConfig::default()
                }
            };
            let eff_batch = batch_size
                .unwrap_or(if eff_preset == "ultra_light_4gb" { 16 } else { 32 })
                .clamp(1, 128) as usize;
            let eff_threads = if eff_preset == "ultra_light_4gb" {
                1
            } else {
                tuning.ort_intra_threads.max(1)
            };
            let worker_spawned = maybe_spawn_vision_indexer(
                vault.vault_dir.clone(),
                eff_model.clone(),
                eff_batch,
                tuning.worker_idle_exit_secs.max(5),
                eff_threads,
            );

            Ok((
                json!({
                    "started": true,
                    "worker_spawned": worker_spawned,
                    "model_id": eff_model,
                    "enqueued_count": enqueued,
                    "unchanged_count": unchanged,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::IndexPause => {
            INDEX_PAUSED.store(true, Ordering::Relaxed);
            INDEX_RUNNING.store(false, Ordering::Relaxed);
            let _ = crate::pipeline_brain::set_brain_paused(&vault.writer, true);
            Ok((
                json!({
                    "paused": true,
                    "status": build_model_status(vault),
                }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
        SemanticAction::StoreEmbeddings { model_id, items } => {
            if items.is_empty() {
                return Ok((
                    json!({ "stored_count": 0 }),
                    StateDelta::default(),
                    vec![],
                    None,
                ));
            }
            let now = now_iso();
            let tx = vault.writer.transaction()?;
            let mut stored = 0usize;
            for item in items {
                if item.vector.is_empty() {
                    continue;
                }
                let dim = item.vector.len();
                let space = vvault_brain::RabitqSpace::from_model_id(dim, &model_id);
                let enc = space.encode(&item.vector);
                let vec_int8_bytes: Vec<u8> = enc.vec_int8.iter().map(|&v| v as u8).collect();
                tx.execute(
                    "INSERT INTO entry_embeddings (entry_id, model_id, dim, rabitq_bits, rabitq_norm, rabitq_corr, vec_int8, vec_scale, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT(entry_id) DO UPDATE SET
                       model_id = excluded.model_id,
                       dim = excluded.dim,
                       rabitq_bits = excluded.rabitq_bits,
                       rabitq_norm = excluded.rabitq_norm,
                       rabitq_corr = excluded.rabitq_corr,
                       vec_int8 = excluded.vec_int8,
                       vec_scale = excluded.vec_scale,
                       updated_at = excluded.updated_at",
                    params![
                        item.entry_id,
                        model_id,
                        dim as i64,
                        enc.bits,
                        enc.norm as f64,
                        enc.corr as f64,
                        vec_int8_bytes,
                        enc.vec_scale as f64,
                        now
                    ],
                )?;
                tx.execute(
                    "INSERT INTO semantic_index_queue (entry_id, status, model_id, attempts, last_error, updated_at)
                     VALUES (?1, 'done', ?2, 1, NULL, ?3)
                     ON CONFLICT(entry_id) DO UPDATE SET
                       status = 'done',
                       model_id = excluded.model_id,
                       last_error = NULL,
                       updated_at = excluded.updated_at",
                    params![item.entry_id, model_id, now],
                )?;
                if let Some(sig) = crate::pipeline_brain::entry_source_sig(&tx, item.entry_id) {
                    let _ = crate::pipeline_brain::mark_stage(
                        &tx,
                        item.entry_id,
                        crate::pipeline_brain::STAGE_SEMANTIC,
                        "ready",
                        &sig,
                        None,
                    );
                }
                stored += 1;
            }
            tx.commit()?;
            Ok((
                json!({ "stored_count": stored, "model_id": model_id }),
                StateDelta::default(),
                vec![],
                None,
            ))
        }
    }
}

pub fn query_semantic(db: Option<&VaultDb>, q: SemanticQuery) -> Result<Value, CoreError> {
    let vault = db.ok_or(CoreError::VaultNotOpen)?;
    match q {
        SemanticQuery::ModelStatus => Ok(build_model_status(vault)),
        SemanticQuery::DownloadProgress => {
            let st = dl_state()
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            Ok(json!({
                "active": st.active,
                "pack_id": st.pack_id,
                "current_file": st.current_file,
                "file_index": st.file_index,
                "file_count": st.file_count,
                "bytes_done": st.bytes_done,
                "bytes_total": st.bytes_total,
            }))
        }
        SemanticQuery::FailedItems { limit } => {
            let max_rows = limit.unwrap_or(100).clamp(1, 500) as i64;
            let mut stmt = vault.reader.prepare(
                "SELECT q.entry_id, e.title, e.filename, q.attempts, q.last_error, q.updated_at
                 FROM semantic_index_queue q
                 LEFT JOIN entries e ON e.id = q.entry_id
                 WHERE q.status = 'failed'
                 ORDER BY q.updated_at DESC
                 LIMIT ?1",
            )?;
            let items: Vec<Value> = stmt
                .query_map(params![max_rows], |r| {
                    Ok(json!({
                        "entry_id": r.get::<_, i64>(0)?,
                        "title": r.get::<_, Option<String>>(1)?,
                        "filename": r.get::<_, Option<String>>(2)?,
                        "attempts": r.get::<_, i64>(3)?,
                        "last_error": r.get::<_, Option<String>>(4)?,
                        "updated_at": r.get::<_, String>(5)?,
                    }))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!({
                "count": items.len(),
                "vault_db_path": vault.vault_dir.join("vault.sqlite").to_string_lossy(),
                "models_dir": default_models_dir().to_string_lossy(),
                "items": items
            }))
        }
        SemanticQuery::StageFailedItems { stage, limit } => {
            let items = crate::pipeline_brain::list_stage_failed_items(
                &vault.reader,
                stage.as_deref(),
                limit.unwrap_or(100) as usize,
            )?;
            Ok(json!({
                "count": items.len(),
                "stage": stage,
                "vault_db_path": vault.vault_dir.join("vault.sqlite").to_string_lossy(),
                "items": items
            }))
        }
        SemanticQuery::QueueStatus => {
            let total_entries: i64 = vault
                .reader
                .query_row(
                    "SELECT COUNT(*) FROM entries WHERE deletion_date IS NULL",
                    [],
                    |r| r.get(0),
                )
                .unwrap_or(0);
            let mut pending = 0i64;
            let mut processing = 0i64;
            let mut done = 0i64;
            let mut failed = 0i64;
            let mut stmt = vault
                .reader
                .prepare("SELECT status, COUNT(*) FROM semantic_index_queue GROUP BY status")?;
            for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
                let (st, cnt) = row?;
                match st.as_str() {
                    "pending" => pending = cnt,
                    "processing" => processing = cnt,
                    "done" => done = cnt,
                    "failed" => failed = cnt,
                    _ => {}
                }
            }
            let mut mstmt = vault.reader.prepare(
                "SELECT DISTINCT model_id FROM semantic_index_queue WHERE model_id IS NOT NULL ORDER BY model_id",
            )?;
            let models: Vec<String> = mstmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let total_embeddings: i64 = vault
                .reader
                .query_row("SELECT COUNT(*) FROM entry_embeddings", [], |r| r.get(0))
                .unwrap_or(0);
            Ok(json!({
                "total_entries": total_entries,
                "queued_total": pending + processing + done + failed,
                "pending": pending,
                "processing": processing,
                "done": done,
                "failed": failed,
                "total_embeddings": total_embeddings,
                "default_batch_size": 32,
                "models": models
            }))
        }
        SemanticQuery::NextBatch {
            batch_size,
            model_id,
        } => {
            let limit = batch_size.unwrap_or(32).clamp(1, 128) as i64;
            let mut stmt = vault.reader.prepare(
                "SELECT q.entry_id, q.thumb_path, q.payload_hash, q.attempts, q.model_id,
                        e.title, e.filename, e.ext, e.note, e.width, e.height,
                        COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
                 FROM semantic_index_queue q
                 JOIN entries e ON e.id = q.entry_id
                 WHERE q.status = 'pending' AND e.deletion_date IS NULL
                   AND (?1 IS NULL OR q.model_id IS NULL OR q.model_id = ?1)
                 ORDER BY q.updated_at ASC, q.entry_id ASC
                 LIMIT ?2",
            )?;
            let mut tag_stmt = vault.reader.prepare(
                "SELECT t.name FROM entry_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entry_id = ?1 ORDER BY t.name",
            )?;
            let mut folder_stmt = vault.reader.prepare(
                "SELECT f.name FROM entry_folders ef JOIN folders f ON f.id = ef.folder_id WHERE ef.entry_id = ?1 AND f.deletion_date IS NULL ORDER BY f.name",
            )?;
            let mut color_stmt = vault.reader.prepare(
                "SELECT hex FROM entry_palettes WHERE entry_id = ?1 ORDER BY rank ASC LIMIT 5",
            )?;

            let mut items: Vec<Value> = Vec::new();
            let rows = stmt.query_map(params![model_id, limit], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, i64>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, String>(11)?,
                ))
            })?;

            for row in rows {
                let (
                    eid,
                    stored_thumb,
                    phash,
                    attempts,
                    item_model,
                    title,
                    filename,
                    ext,
                    note,
                    width,
                    height,
                    thumb_key,
                ) = row?;
                let thumb_path = stored_thumb.or_else(|| {
                    resolve_existing_thumb(&vault.vault_dir, &thumb_key)
                        .map(|p| p.to_string_lossy().to_string())
                });
                let tags: Vec<String> = tag_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let folders: Vec<String> = folder_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                let colors: Vec<String> = color_stmt
                    .query_map(params![eid], |r| r.get(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                items.push(json!({
                    "entry_id": eid,
                    "thumb_path": thumb_path,
                    "max_thumb_px": 384,
                    "payload_hash": phash,
                    "attempts": attempts,
                    "model_id": item_model,
                    "title": title,
                    "filename": filename,
                    "ext": ext,
                    "note": note,
                    "tags": tags,
                    "folders": folders,
                    "colors": colors,
                    "width": width,
                    "height": height
                }));
            }

            Ok(json!({
                "batch_size": items.len(),
                "items": items
            }))
        }
    }
}
