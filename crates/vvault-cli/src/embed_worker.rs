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
            .or_else(|| {
                // Allow PaddleOCR pack to reuse the sibling SigLIP 2 onnxruntime.dll cleanly.
                model_dir
                    .parent()
                    .map(|p| p.join("siglip2-base-p16-224-int8").join(dll_name))
                    .filter(|p| p.is_file())
            })
            .with_context(|| format!("missing {dll_name} in {} (or sibling SigLIP 2 pack)", model_dir.display()))?;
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
        let det = self
            .ocr_det_session
            .as_mut()
            .context("paddleocr det session not initialized")?;
        let rec = self
            .ocr_rec_session
            .as_mut()
            .context("paddleocr rec session not initialized")?;
        // Load dictionary placed next to the ONNX models.
        let dict_path = std::env::args()
            .skip_while(|a| a != "--model-dir")
            .nth(1)
            .map(std::path::PathBuf::from)
            .and_then(|d| find_file_in_dir(&d, "ppocr_keys_v1.txt"))
            .context("missing ppocr_keys_v1.txt dictionary in PaddleOCR pack")?;
        let dict_raw = std::fs::read_to_string(&dict_path)?;
        let mut alphabet: Vec<String> = vec![String::new()]; // index 0 = CTC blank
        for line in dict_raw.lines() {
            alphabet.push(line.to_string());
        }
        alphabet.push(" ".to_string());

        let img = image::open(path)?;
        let target = max_edge_px.clamp(640, 2048);
        let scaled = if img.width().max(img.height()) > target {
            img.resize(target, target, FilterType::Triangle)
        } else {
            img
        };
        let (orig_w, orig_h) = (scaled.width(), scaled.height());
        let det_w = ((orig_w as f32 / 32.0).ceil() as u32 * 32).clamp(32, 960);
        let det_h = ((orig_h as f32 / 32.0).ceil() as u32 * 32).clamp(32, 960);
        let det_img = scaled.resize_exact(det_w, det_h, FilterType::Triangle).to_rgb8();

        let mean = [0.485f32, 0.456, 0.406];
        let std = [0.229f32, 0.224, 0.225];
        let mut det_data = vec![0f32; (det_w * det_h * 3) as usize];
        let hw = (det_w * det_h) as usize;
        for y in 0..det_h {
            for x in 0..det_w {
                let p = det_img.get_pixel(x, y);
                let idx = (y * det_w + x) as usize;
                det_data[idx] = (p[0] as f32 / 255.0 - mean[0]) / std[0];
                det_data[hw + idx] = (p[1] as f32 / 255.0 - mean[1]) / std[1];
                det_data[2 * hw + idx] = (p[2] as f32 / 255.0 - mean[2]) / std[2];
            }
        }
        let det_arr = ndarray::Array4::from_shape_vec((1, 3, det_h as usize, det_w as usize), det_data)?;
        let det_tensor = ort::value::Tensor::from_array(det_arr)?;
        let det_out = det.run(ort::inputs![det_tensor])?;
        let (_, prob_slice) = det_out[0]
            .try_extract_tensor::<f32>()
            .context("failed to extract det probability map")?;

        // Connected-component bounding boxes over thresholded DBNet probability map.
        let dw = det_w as usize;
        let dh = det_h as usize;
        let mut visited = vec![false; dw * dh];
        let mut boxes: Vec<(u32, u32, u32, u32)> = Vec::new();
        for y in 0..dh {
            for x in 0..dw {
                let idx = y * dw + x;
                if visited[idx] || prob_slice.get(idx).copied().unwrap_or(0.0) < 0.3 {
                    continue;
                }
                let mut stack = vec![(x, y)];
                visited[idx] = true;
                let (mut min_x, mut max_x, mut min_y, mut max_y) = (x, x, y, y);
                let mut area = 0usize;
                while let Some((cx, cy)) = stack.pop() {
                    area += 1;
                    min_x = min_x.min(cx);
                    max_x = max_x.max(cx);
                    min_y = min_y.min(cy);
                    max_y = max_y.max(cy);
                    for (nx, ny) in [
                        (cx.saturating_sub(1), cy),
                        ((cx + 1).min(dw - 1), cy),
                        (cx, cy.saturating_sub(1)),
                        (cx, (cy + 1).min(dh - 1)),
                    ] {
                        let nidx = ny * dw + nx;
                        if !visited[nidx] && prob_slice.get(nidx).copied().unwrap_or(0.0) >= 0.3 {
                            visited[nidx] = true;
                            stack.push((nx, ny));
                        }
                    }
                }
                if area >= 20 && max_x > min_x + 4 && max_y > min_y + 3 {
                    let sx = orig_w as f32 / det_w as f32;
                    let sy = orig_h as f32 / det_h as f32;
                    let raw_x0 = (min_x as f32 * sx) as u32;
                    let raw_y0 = (min_y as f32 * sy) as u32;
                    let raw_x1 = ((max_x + 1) as f32 * sx) as u32;
                    let raw_y1 = ((max_y + 1) as f32 * sy) as u32;
                    let pad_x = ((raw_x1 - raw_x0) as f32 * 0.08)
                        .max((raw_y1 - raw_y0) as f32 * 0.25)
                        .max(6.0) as u32;
                    let pad_y = ((raw_y1 - raw_y0) as f32 * 0.18).max(4.0) as u32;
                    let x0 = raw_x0.saturating_sub(pad_x);
                    let y0 = raw_y0.saturating_sub(pad_y);
                    let x1 = (raw_x1 + pad_x).min(orig_w);
                    let y1 = (raw_y1 + pad_y).min(orig_h);
                    if x1 > x0 + 4 && y1 > y0 + 4 {
                        boxes.push((x0, y0, x1 - x0, y1 - y0));
                    }
                }
            }
        }
        // Group boxes into horizontal lines by vertical center overlap, then sort left-to-right.
        boxes.sort_by_key(|b| b.1 + b.3 / 2);
        let mut line_groups: Vec<Vec<(u32, u32, u32, u32)>> = Vec::new();
        for b in boxes {
            let cy = (b.1 + b.3 / 2) as f32;
            let mut placed = false;
            for line in &mut line_groups {
                let ref_b = line[0];
                let ref_cy = (ref_b.1 + ref_b.3 / 2) as f32;
                let tol = 0.55 * (b.3.min(ref_b.3) as f32).max(12.0);
                if (cy - ref_cy).abs() <= tol {
                    line.push(b);
                    placed = true;
                    break;
                }
            }
            if !placed {
                line_groups.push(vec![b]);
            }
        }
        let mut ordered_boxes = Vec::new();
        for mut line in line_groups {
            line.sort_by_key(|b| b.0);
            ordered_boxes.extend(line);
        }
        let mut lines = Vec::new();
        for (bx, by, bw, bh) in ordered_boxes.into_iter().take(64) {
            let crop = scaled.crop_imm(bx, by, bw, bh);
            let rec_h = 48u32;
            let rec_w = ((bw as f32 / bh.max(1) as f32) * rec_h as f32)
                .ceil()
                .clamp(32.0, 640.0) as u32;
            let resized = crop.resize_exact(rec_w, rec_h, FilterType::Triangle).to_rgb8();
            let rhw = (rec_w * rec_h) as usize;
            let mut rdata = vec![0f32; rhw * 3];
            for y in 0..rec_h {
                for x in 0..rec_w {
                    let p = resized.get_pixel(x, y);
                    let idx = (y * rec_w + x) as usize;
                    rdata[idx] = (p[0] as f32 / 127.5) - 1.0;
                    rdata[rhw + idx] = (p[1] as f32 / 127.5) - 1.0;
                    rdata[2 * rhw + idx] = (p[2] as f32 / 127.5) - 1.0;
                }
            }
            let rarr = ndarray::Array4::from_shape_vec((1, 3, rec_h as usize, rec_w as usize), rdata)?;
            let rtensor = ort::value::Tensor::from_array(rarr)?;
            let rout = rec.run(ort::inputs![rtensor])?;
            let (shape, probs) = rout[0]
                .try_extract_tensor::<f32>()
                .context("failed to extract rec logits")?;
            if shape.len() != 3 {
                continue;
            }
            let steps = shape[1] as usize;
            let classes = shape[2] as usize;
            let mut prev = 0usize;
            let mut text = String::new();
            for t in 0..steps {
                let row = &probs[t * classes..(t + 1) * classes];
                let mut best_idx = 0usize;
                let mut best_val = f32::NEG_INFINITY;
                for (c, &v) in row.iter().enumerate() {
                    if v > best_val {
                        best_val = v;
                        best_idx = c;
                    }
                }
                if best_idx != 0 && best_idx != prev {
                    if let Some(ch) = alphabet.get(best_idx) {
                        text.push_str(ch);
                    }
                }
                prev = best_idx;
            }
            let clean = text.trim();
            if !clean.is_empty() {
                lines.push(clean.to_string());
            }
        }
        Ok(lines.join("\n"))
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
