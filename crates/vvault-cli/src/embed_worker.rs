use std::io::{self, BufRead, Write};
use std::path::Path;
#[cfg(feature = "onnx")]
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use anyhow::{Context, Result};
use image::imageops::FilterType;
use image::ImageFormat;
use serde_json::{json, Value};

/// Crash- and memory-isolated single-thumbnail generator for heavy images.
/// Spawns, decodes one image, saves a bounded thumbnail, and exits so the OS
/// reclaims 100% of peak decode memory immediately.
pub fn run_thumb_one(input: &Path, output: &Path, max_dim: u32) -> Result<()> {
    let img = image::open(input).with_context(|| format!("failed to open {}", input.display()))?;
    let orig_w = img.width();
    let orig_h = img.height();
    let target = max_dim.clamp(64, 2048);
    let thumb = if orig_w.max(orig_h) > target {
        img.resize(target, target, FilterType::Triangle)
    } else {
        img
    };
    if let Some(parent) = output.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let ext = output
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("webp")
        .to_ascii_lowercase();
    let fmt = match ext.as_str() {
        "png" => ImageFormat::Png,
        "jpg" | "jpeg" => ImageFormat::Jpeg,
        _ => ImageFormat::WebP,
    };
    thumb
        .save_with_format(output, fmt)
        .with_context(|| format!("failed to save {}", output.display()))?;
    let out = json!({
        "ok": true,
        "width": orig_w,
        "height": orig_h,
        "thumb_width": thumb.width(),
        "thumb_height": thumb.height(),
        "output": output.to_string_lossy(),
    });
    println!("{out}");
    io::stdout().flush()?;
    Ok(())
}

/// Ephemeral ONNX worker speaking newline-delimited JSON over stdin/stdout.
/// Exits automatically after `idle_timeout_secs` of inactivity so zero RAM lingers.
pub fn run_embed_worker(
    model_dir: &Path,
    mode: &str,
    idle_timeout_secs: u64,
    threads: usize,
) -> Result<()> {
    let eff_mode = mode.trim().to_ascii_lowercase();
    let timeout = Duration::from_secs(idle_timeout_secs.max(1));
    let eff_threads = threads.clamp(1, 8);

    #[cfg(feature = "onnx")]
    let mut engine = match OnnxEngineState::init(model_dir, &eff_mode, eff_threads) {
        Ok(e) => Ok(e),
        Err(e) => Err(e.to_string()),
    };
    #[cfg(not(feature = "onnx"))]
    let engine: Result<(), String> = {
        let _ = (model_dir, eff_threads);
        Err("vvault-cli built without --features onnx".to_string())
    };

    let stdout = io::stdout();
    let mut out = stdout.lock();
    let ready = json!({
        "event": "ready",
        "mode": eff_mode,
        "onnx_enabled": cfg!(feature = "onnx"),
        "engine_ready": engine.is_ok(),
        "engine_error": engine.as_ref().err(),
        "idle_timeout_secs": idle_timeout_secs.max(1),
        "threads": eff_threads,
    });
    writeln!(out, "{ready}")?;
    out.flush()?;

    // Read stdin lines on a background thread so recv_timeout enforces idle exit cleanly.
    let (tx, rx) = mpsc::channel::<Option<String>>();
    thread::spawn(move || {
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(l) => {
                    if tx.send(Some(l)).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = tx.send(None);
    });

    loop {
        match rx.recv_timeout(timeout) {
            Ok(Some(raw_line)) => {
                let trimmed = raw_line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let req: Value = match serde_json::from_str(trimmed) {
                    Ok(v) => v,
                    Err(e) => {
                        let resp = json!({ "ok": false, "error": format!("invalid json: {e}") });
                        writeln!(out, "{resp}")?;
                        out.flush()?;
                        continue;
                    }
                };
                let req_id = req.get("id").cloned();
                let op = req.get("op").and_then(Value::as_str).unwrap_or("");
                if op == "shutdown" {
                    let mut resp = json!({ "ok": true, "bye": true });
                    if let Some(id) = req_id {
                        resp["id"] = id;
                    }
                    writeln!(out, "{resp}")?;
                    out.flush()?;
                    break;
                }

                let mut resp = if op == "ping" {
                    json!({ "ok": true, "pong": true, "mode": eff_mode })
                } else {
                    #[cfg(feature = "onnx")]
                    {
                        match &mut engine {
                            Ok(st) => st.handle_op(op, &req),
                            Err(msg) => json!({ "ok": false, "error": msg }),
                        }
                    }
                    #[cfg(not(feature = "onnx"))]
                    {
                        let _ = op;
                        json!({
                            "ok": false,
                            "error": "vvault-cli was compiled without --features onnx"
                        })
                    }
                };
                if let Some(id) = req_id {
                    resp["id"] = id;
                }
                writeln!(out, "{resp}")?;
                out.flush()?;
            }
            Ok(None) => {
                // Stdin closed by parent process.
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let evt = json!({
                    "event": "idle_exit",
                    "idle_secs": idle_timeout_secs.max(1),
                });
                let _ = writeln!(out, "{evt}");
                let _ = out.flush();
                break;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    Ok(())
}

#[cfg(feature = "onnx")]
struct OnnxEngineState {
    mode: String,
    _env: ort::environment::Environment,
    vision_session: Option<ort::session::Session>,
    text_session: Option<ort::session::Session>,
    tokenizer: Option<tokenizers::Tokenizer>,
    ocr_det_session: Option<ort::session::Session>,
    ocr_rec_session: Option<ort::session::Session>,
}

#[cfg(feature = "onnx")]
impl OnnxEngineState {
    fn init(model_dir: &Path, mode: &str, threads: usize) -> Result<Self> {
        let dll_name = if cfg!(windows) {
            "onnxruntime.dll"
        } else if cfg!(target_os = "macos") {
            "libonnxruntime.dylib"
        } else {
            "libonnxruntime.so"
        };
        let dll_path = find_file_in_dir(model_dir, dll_name)
            .with_context(|| format!("missing {dll_name} in {}", model_dir.display()))?;
        let env = ort::init_from(dll_path.to_string_lossy().as_ref())
            .map_err(|e| anyhow::anyhow!("init_from failed: {e}"))?
            .with_name("vvault-embed-worker")
            .build()
            .map_err(|e| anyhow::anyhow!("environment build failed: {e}"))?;

        let make_session = |env: &ort::environment::Environment, path: &Path| -> Result<ort::session::Session> {
            let sess = ort::session::Session::builder(env)
                .map_err(|e| anyhow::anyhow!("{e}"))?
                .with_intra_threads(threads)
                .map_err(|e| anyhow::anyhow!("{e}"))?
                .commit_from_file(path)
                .map_err(|e| anyhow::anyhow!("{e}"))?;
            Ok(sess)
        };

        let mut st = Self {
            mode: mode.to_string(),
            _env: env,
            vision_session: None,
            text_session: None,
            tokenizer: None,
            ocr_det_session: None,
            ocr_rec_session: None,
        };

        match mode {
            "vision" => {
                let p = find_file_in_dir(model_dir, "vision_model_quantized.onnx")
                    .or_else(|| find_file_in_dir(model_dir, "vision_model.onnx"))
                    .context("missing vision_model_quantized.onnx")?;
                st.vision_session = Some(make_session(&st._env, &p)?);
            }
            "text" => {
                let p = find_file_in_dir(model_dir, "text_model_quantized.onnx")
                    .or_else(|| find_file_in_dir(model_dir, "text_model.onnx"))
                    .context("missing text_model_quantized.onnx")?;
                let tok_p = find_file_in_dir(model_dir, "tokenizer.json")
                    .context("missing tokenizer.json")?;
                st.text_session = Some(make_session(&st._env, &p)?);
                st.tokenizer = Some(
                    tokenizers::Tokenizer::from_file(tok_p)
                        .map_err(|e| anyhow::anyhow!("tokenizer load failed: {e}"))?,
                );
            }
            "ocr" => {
                let det_p = find_file_in_dir(model_dir, "ch_PP-OCRv4_det_infer.onnx")
                    .context("missing ch_PP-OCRv4_det_infer.onnx")?;
                let rec_p = find_file_in_dir(model_dir, "ch_PP-OCRv4_rec_infer.onnx")
                    .context("missing ch_PP-OCRv4_rec_infer.onnx")?;
                st.ocr_det_session = Some(make_session(&st._env, &det_p)?);
                st.ocr_rec_session = Some(make_session(&st._env, &rec_p)?);
            }
            other => anyhow::bail!("unsupported worker mode '{other}'"),
        }
        Ok(st)
    }

    fn handle_op(&mut self, op: &str, req: &Value) -> Value {
        let res = match op {
            "embed_image" => {
                let Some(path_str) = req.get("path").and_then(Value::as_str) else {
                    return json!({ "ok": false, "error": "missing path" });
                };
                self.embed_image(Path::new(path_str)).map(|vec| {
                    let dim = vec.len();
                    json!({ "ok": true, "dim": dim, "vector": vec })
                })
            }
            "embed_text" => {
                let Some(text) = req.get("text").and_then(Value::as_str) else {
                    return json!({ "ok": false, "error": "missing text" });
                };
                self.embed_text(text).map(|vec| {
                    let dim = vec.len();
                    json!({ "ok": true, "dim": dim, "vector": vec })
                })
            }
            "ocr" => {
                let Some(path_str) = req.get("path").and_then(Value::as_str) else {
                    return json!({ "ok": false, "error": "missing path" });
                };
                let max_edge = req
                    .get("max_edge_px")
                    .and_then(Value::as_u64)
                    .unwrap_or(1800) as u32;
                self.run_ocr(Path::new(path_str), max_edge)
                    .map(|text| json!({ "ok": true, "text": text, "engine": "paddleocr-onnx" }))
            }
            other => Err(anyhow::anyhow!(
                "unsupported op '{other}' for mode '{}'",
                self.mode
            )),
        };
        match res {
            Ok(v) => v,
            Err(e) => json!({ "ok": false, "error": e.to_string() }),
        }
    }

    fn embed_image(&mut self, path: &Path) -> Result<Vec<f32>> {
        let sess = self
            .vision_session
            .as_mut()
            .context("vision session not initialized")?;
        let img = image::open(path)?
            .resize_exact(224, 224, FilterType::Triangle)
            .to_rgb8();
        let mut input = ndarray::Array4::<f32>::zeros((1, 3, 224, 224));
        for y in 0..224 {
            for x in 0..224 {
                let p = img.get_pixel(x as u32, y as u32);
                input[[0, 0, y, x]] = (p[0] as f32 / 255.0 - 0.5) / 0.5;
                input[[0, 1, y, x]] = (p[1] as f32 / 255.0 - 0.5) / 0.5;
                input[[0, 2, y, x]] = (p[2] as f32 / 255.0 - 0.5) / 0.5;
            }
        }
        let tensor = ort::value::Tensor::from_array(input)?;
        let outputs = sess.run(ort::inputs![tensor])?;
        let vec = extract_pooled_embedding(&outputs)?;
        Ok(l2_normalize(&vec))
    }

    fn embed_text(&mut self, text: &str) -> Result<Vec<f32>> {
        let sess = self
            .text_session
            .as_mut()
            .context("text session not initialized")?;
        let tok = self
            .tokenizer
            .as_ref()
            .context("tokenizer not initialized")?;
        let enc = tok
            .encode(text, true)
            .map_err(|e| anyhow::anyhow!("tokenize failed: {e}"))?;
        let seq_len = 64usize;
        let mut ids = vec![0i64; seq_len];
        for (i, &id) in enc.get_ids().iter().take(seq_len).enumerate() {
            ids[i] = id as i64;
        }
        let arr = ndarray::Array2::from_shape_vec((1, seq_len), ids)?;
        let tensor = ort::value::Tensor::from_array(arr)?;
        let outputs = sess.run(ort::inputs![tensor])?;
        let vec = extract_pooled_embedding(&outputs)?;
        Ok(l2_normalize(&vec))
    }

    fn run_ocr(&mut self, path: &Path, max_edge_px: u32) -> Result<String> {
        let _det = self
            .ocr_det_session
            .as_mut()
            .context("paddleocr det session not initialized")?;
        let _rec = self
            .ocr_rec_session
            .as_mut()
            .context("paddleocr rec session not initialized")?;
        let img = image::open(path)?;
        let target = max_edge_px.clamp(640, 3200);
        let _scaled = if img.width().max(img.height()) > target {
            img.resize(target, target, FilterType::Triangle)
        } else {
            img
        };
        // Full DBNet polygon crop + CTC dictionary decode ships when the PaddleOCR dict file
        // is bundled in the model pack; return a clear error until the dict is present.
        anyhow::bail!("PaddleOCR ONNX sessions loaded; character dictionary file not yet installed")
    }
}

#[cfg(feature = "onnx")]
fn find_file_in_dir(dir: &Path, file_name: &str) -> Option<PathBuf> {
    let direct = dir.join(file_name);
    if direct.is_file() {
        return Some(direct);
    }
    let nested = dir.join("onnx").join(file_name);
    if nested.is_file() {
        return Some(nested);
    }
    None
}

#[cfg(feature = "onnx")]
fn extract_pooled_embedding(outputs: &ort::session::SessionOutputs<'_>) -> Result<Vec<f32>> {
    // Prefer explicit pooled embedding outputs (SigLIP 2 ONNX exposes `pooler_output` [1, 768]
    // alongside `last_hidden_state` [1, 196, 768]).
    for name in ["pooler_output", "image_embeds", "text_embeds", "embedding"] {
        if let Some(val) = outputs.get(name) {
            if let Ok((_, slice)) = val.try_extract_tensor::<f32>() {
                if !slice.is_empty() {
                    return Ok(slice.to_vec());
                }
            }
        }
    }
    // Fallback: pick any 2D output tensor [1, D] rather than a 3D token sequence.
    for (_, val) in outputs.iter() {
        if let Ok((shape, slice)) = val.try_extract_tensor::<f32>() {
            if shape.len() == 2 && shape[0] == 1 && !slice.is_empty() {
                return Ok(slice.to_vec());
            }
        }
    }
    // Last resort: mean-pool a 3D [1, T, D] tensor across tokens T so dimensions always stay D.
    for (_, val) in outputs.iter() {
        if let Ok((shape, slice)) = val.try_extract_tensor::<f32>() {
            if shape.len() == 3 && shape[0] == 1 && shape[1] > 0 && shape[2] > 0 {
                let tokens = shape[1] as usize;
                let dim = shape[2] as usize;
                let mut pooled = vec![0.0f32; dim];
                for t in 0..tokens {
                    let row = &slice[t * dim..(t + 1) * dim];
                    for d in 0..dim {
                        pooled[d] += row[d];
                    }
                }
                let inv = 1.0 / tokens as f32;
                for v in &mut pooled {
                    *v *= inv;
                }
                return Ok(pooled);
            }
        }
    }
    let (_, slice) = outputs[0].try_extract_tensor::<f32>()?;
    Ok(slice.to_vec())
}

#[cfg(feature = "onnx")]
fn l2_normalize(v: &[f32]) -> Vec<f32> {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm <= f32::EPSILON {
        return v.to_vec();
    }
    v.iter().map(|x| x / norm).collect()
}
