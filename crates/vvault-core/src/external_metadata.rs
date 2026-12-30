use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use image::ImageDecoder as _;
use regex::Regex;
use rusqlite::params;
use serde_json::{json, Map, Value};

use crate::db::{now_iso, VaultDb};
use crate::CoreError;

const MAX_METADATA_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_EXIF_CHUNK_BYTES: usize = 4 * 1024 * 1024;
const MAX_XMP_CHUNK_BYTES: usize = 1024 * 1024;
const MAX_BACKGROUND_JOBS: usize = 256;

fn type_size(typ: u16) -> Option<usize> {
    match typ {
        1 | 2 | 6 | 7 => Some(1),
        3 | 8 => Some(2),
        4 | 9 | 11 => Some(4),
        5 | 10 | 12 => Some(8),
        _ => None,
    }
}

struct TiffReader<'a> {
    data: &'a [u8],
    little_endian: bool,
}

impl<'a> TiffReader<'a> {
    fn read_u16(&self, offset: usize) -> Option<u16> {
        let bytes = self.data.get(offset..offset + 2)?;
        Some(if self.little_endian {
            u16::from_le_bytes([bytes[0], bytes[1]])
        } else {
            u16::from_be_bytes([bytes[0], bytes[1]])
        })
    }

    fn read_u32(&self, offset: usize) -> Option<u32> {
        let bytes = self.data.get(offset..offset + 4)?;
        Some(if self.little_endian {
            u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
        } else {
            u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
        })
    }

    #[allow(clippy::chunks_exact_to_as_chunks)]
    fn read_value(&self, typ: u16, count: u32, value_field: usize) -> Option<Value> {
        let unit = type_size(typ)?;
        let count = usize::try_from(count).ok()?;
        if count == 0 || count > 1_000_000 {
            return None;
        }
        let total = unit.checked_mul(count)?;
        if total > self.data.len() {
            return None;
        }
        let start = if total <= 4 {
            value_field
        } else {
            usize::try_from(self.read_u32(value_field)?).ok()?
        };
        let bytes = self.data.get(start..start + total)?;
        let values: Vec<Value> = match typ {
            2 => {
                let text = String::from_utf8_lossy(bytes)
                    .trim_end_matches('\0')
                    .to_string();
                return Some(Value::String(text));
            }
            1 | 7 => bytes
                .iter()
                .map(|byte| json!(*byte))
                .collect(),
            3 => bytes
                .chunks_exact(2)
                .map(|chunk| {
                    let value = if self.little_endian {
                        u16::from_le_bytes([chunk[0], chunk[1]])
                    } else {
                        u16::from_be_bytes([chunk[0], chunk[1]])
                    };
                    json!(value)
                })
                .collect(),
            4 => bytes
                .chunks_exact(4)
                .map(|chunk| {
                    let value = if self.little_endian {
                        u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    } else {
                        u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    };
                    json!(value)
                })
                .collect(),
            5 => bytes
                .chunks_exact(8)
                .filter_map(|chunk| {
                    let numerator = if self.little_endian {
                        u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    } else {
                        u32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    };
                    let denominator = if self.little_endian {
                        u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]])
                    } else {
                        u32::from_be_bytes([chunk[4], chunk[5], chunk[6], chunk[7]])
                    };
                    (denominator != 0).then(|| json!(numerator as f64 / denominator as f64))
                })
                .collect(),
            10 => bytes
                .chunks_exact(8)
                .filter_map(|chunk| {
                    let numerator = if self.little_endian {
                        i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    } else {
                        i32::from_be_bytes([chunk[0], chunk[1], chunk[2], chunk[3]])
                    };
                    let denominator = if self.little_endian {
                        i32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]])
                    } else {
                        i32::from_be_bytes([chunk[4], chunk[5], chunk[6], chunk[7]])
                    };
                    (denominator != 0).then(|| json!(numerator as f64 / denominator as f64))
                })
                .collect(),
            _ => Vec::new(),
        };
        if values.len() == 1 {
            Some(values[0].clone())
        } else if values.is_empty() {
            None
        } else {
            Some(Value::Array(values))
        }
    }

    fn read_ifd(
        &self,
        offset: usize,
        output: &mut Map<String, Value>,
        exif_pointer: &mut Option<usize>,
    ) {
        let Some(count) = self.read_u16(offset) else {
            return;
        };
        let end = offset
            .saturating_add(2)
            .saturating_add((count as usize).saturating_mul(12));
        if end > self.data.len() {
            return;
        }
        for index in 0..count as usize {
            let entry = offset + 2 + index * 12;
            let Some(tag) = self.read_u16(entry) else {
                continue;
            };
            let Some(typ) = self.read_u16(entry + 2) else {
                continue;
            };
            let Some(value_count) = self.read_u32(entry + 4) else {
                continue;
            };
            if tag == 0x8769 {
                if let Some(pointer) = self.read_u32(entry + 8) {
                    *exif_pointer = Some(pointer as usize);
                }
                continue;
            }
            let Some(key) = exif_key(tag) else {
                continue;
            };
            let Some(value) = self.read_value(typ, value_count, entry + 8) else {
                continue;
            };
            output.insert(key.to_string(), normalize_exif_value(key, value));
        }
    }
}

fn exif_key(tag: u16) -> Option<&'static str> {
    match tag {
        0x010F => Some("make"),
        0x0110 => Some("model"),
        0x0112 => Some("orientation"),
        0x011A => Some("x_resolution"),
        0x011B => Some("y_resolution"),
        0x0128 => Some("resolution_unit"),
        0x0131 => Some("software"),
        0x0132 => Some("date_time"),
        0x829A => Some("exposure_time"),
        0x829D => Some("f_number"),
        0x8827 => Some("iso"),
        0x9003 => Some("date_time_original"),
        0x9004 => Some("date_time_digitized"),
        0x920A => Some("focal_length"),
        0x9286 => Some("user_comment"),
        0xA002 => Some("pixel_x_dimension"),
        0xA003 => Some("pixel_y_dimension"),
        0xA434 => Some("lens_model"),
        _ => None,
    }
}

fn normalize_exif_value(key: &str, value: Value) -> Value {
    match key {
        "exposure_time" => value
            .as_f64()
            .map(|seconds| {
                if seconds > 0.0 && seconds < 1.0 {
                    format!("1/{} s", (1.0 / seconds).round() as i64)
                } else {
                    format!("{seconds:.1} s")
                }
            })
            .map(Value::String)
            .unwrap_or(value),
        "f_number" => value,
        "focal_length" => value
            .as_f64()
            .map(|mm| Value::String(format!("{mm:.1} mm")))
            .unwrap_or(value),
        "resolution_unit" => match value.as_u64() {
            Some(2) => json!("inches"),
            Some(3) => json!("centimeters"),
            _ => value,
        },
        "user_comment" => value
            .as_str()
            .map(|text| {
                text.trim_start_matches("ASCII\0\0\0")
                    .trim_start_matches("UNICODE\0")
                    .to_string()
            })
            .map(Value::String)
            .unwrap_or(value),
        _ => value,
    }
}

pub(crate) fn parse_exif_chunk(chunk: &[u8]) -> Value {
    let data = chunk.strip_prefix(b"Exif\0\0").unwrap_or(chunk);
    if data.len() < 8 {
        return json!({});
    }
    let little_endian = match &data[..4] {
        b"II*\0" => true,
        b"MM\0*" => false,
        _ => return json!({}),
    };
    let reader = TiffReader {
        data,
        little_endian,
    };
    let Some(ifd_offset) = reader.read_u32(4).map(|value| value as usize) else {
        return json!({});
    };
    if ifd_offset >= data.len() {
        return json!({});
    }
    let mut output = Map::new();
    let mut exif_pointer = None;
    reader.read_ifd(ifd_offset, &mut output, &mut exif_pointer);
    if let Some(pointer) = exif_pointer {
        if pointer < data.len() {
            let mut ignored = None;
            reader.read_ifd(pointer, &mut output, &mut ignored);
        }
    }
    Value::Object(output)
}

fn decode_xml_entities(text: &str) -> String {
    text.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn strip_xml_tags(text: &str) -> String {
    let without_tags = Regex::new(r"(?s)<[^>]+>")
        .map(|regex| regex.replace_all(text, " "))
        .unwrap_or_else(|_| text.into());
    decode_xml_entities(&without_tags)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn xmp_tag_values(xml: &str, tag: &str) -> Vec<String> {
    let pattern = format!(r"(?is)<{tag}\b[^>]*>(.*?)</{tag}>");
    let Ok(regex) = Regex::new(&pattern) else {
        return Vec::new();
    };
    let li_regex = Regex::new(r"(?is)<rdf:li\b[^>]*>(.*?)</rdf:li>").ok();
    let mut out = Vec::new();
    for captures in regex.captures_iter(xml) {
        let inner = &captures[1];
        let items = li_regex
            .as_ref()
            .map(|li| {
                li.captures_iter(inner)
                    .map(|capture| strip_xml_tags(&capture[1]))
                    .filter(|text| !text.is_empty())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        if items.is_empty() {
            let text = strip_xml_tags(inner);
            if !text.is_empty() {
                out.push(text);
            }
        } else {
            out.extend(items);
        }
    }
    out
}

pub(crate) fn parse_xmp_chunk(chunk: &[u8]) -> Value {
    let xml = String::from_utf8_lossy(chunk);
    let xml = xml.trim_start_matches('\u{feff}');
    let mut output = Map::new();
    let mappings = [
        ("dc:title", "title"),
        ("dc:description", "description"),
        ("dc:creator", "creator"),
        ("dc:rights", "rights"),
        ("dc:subject", "subject"),
        ("photoshop:Headline", "headline"),
        ("xmp:Rating", "rating"),
    ];
    for (tag, key) in mappings {
        let values = xmp_tag_values(xml, tag);
        if values.is_empty() {
            continue;
        }
        if values.len() == 1 {
            output.insert(key.to_string(), Value::String(values[0].clone()));
        } else {
            output.insert(key.to_string(), json!(values));
        }
    }
    Value::Object(output)
}

fn extract_from_path(path: &Path, ext: &str) -> Result<(Value, Value), CoreError> {
    let metadata = fs::metadata(path)?;
    if metadata.len() > MAX_METADATA_FILE_BYTES {
        return Err(CoreError::Validation(format!(
            "metadata extraction skipped for file larger than {} MB",
            MAX_METADATA_FILE_BYTES / (1024 * 1024)
        )));
    }
    let extension = ext.to_ascii_lowercase();
    if !matches!(
        extension.as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "tif" | "tiff"
    ) {
        return Ok((json!({}), json!({})));
    }
    let reader = image::ImageReader::open(path)?
        .with_guessed_format()
        .map_err(|err| CoreError::Validation(format!("metadata reader failed: {err}")))?;
    let mut decoder = reader
        .into_decoder()
        .map_err(|err| CoreError::Validation(format!("metadata decoder failed: {err}")))?;
    let exif = decoder
        .exif_metadata()
        .ok()
        .flatten()
        .filter(|chunk| chunk.len() <= MAX_EXIF_CHUNK_BYTES)
        .map(|chunk| parse_exif_chunk(&chunk))
        .unwrap_or_else(|| json!({}));
    let xmp = decoder
        .xmp_metadata()
        .ok()
        .flatten()
        .filter(|chunk| chunk.len() <= MAX_XMP_CHUNK_BYTES)
        .map(|chunk| parse_xmp_chunk(&chunk))
        .unwrap_or_else(|| json!({}));
    Ok((exif, xmp))
}

fn persist_metadata(
    vault: &VaultDb,
    entry_id: i64,
    source_hash: &str,
    exif: &Value,
    xmp: &Value,
    error: Option<&str>,
) -> Result<(), CoreError> {
    vault.writer.execute(
        "INSERT INTO entry_external_metadata
            (entry_id, exif_json, xmp_json, source_hash, extracted_at, error)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(entry_id) DO UPDATE SET
            exif_json = excluded.exif_json,
            xmp_json = excluded.xmp_json,
            source_hash = excluded.source_hash,
            extracted_at = excluded.extracted_at,
            error = excluded.error",
        params![
            entry_id,
            serde_json::to_string(exif)?,
            serde_json::to_string(xmp)?,
            source_hash,
            now_iso(),
            error
        ],
    )?;
    Ok(())
}

fn entry_file(vault: &VaultDb, entry_id: i64) -> Result<(PathBuf, String, String, String), CoreError> {
    let row: (Option<String>, Option<String>, String, String, String) = vault
        .reader
        .query_row(
            "SELECT r.abs_path, e.rel_path, e.ext, e.link_status,
                    COALESCE(e.quick_hash_blake3, CAST(e.id AS TEXT))
             FROM entries e LEFT JOIN roots r ON r.id = e.root_id
             WHERE e.id = ?1 AND e.deletion_date IS NULL",
            params![entry_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .map_err(|_| CoreError::NotFound(format!("entry {entry_id} not found")))?;
    let (root, rel, ext, link_status, source_hash) = row;
    if link_status == "cloud_offline" {
        return Err(CoreError::Validation(
            "metadata extraction skipped for a cloud-only placeholder".into(),
        ));
    }
    let root = root.ok_or_else(|| {
        CoreError::Validation("metadata extraction needs a filesystem root".into())
    })?;
    let rel = rel.ok_or_else(|| {
        CoreError::Validation("metadata extraction needs a relative file path".into())
    })?;
    Ok((Path::new(&root).join(rel), ext, link_status, source_hash))
}

pub fn extract_entry_metadata(vault: &VaultDb, entry_id: i64) -> Result<Value, CoreError> {
    let (path, ext, _link_status, source_hash) = entry_file(vault, entry_id)?;
    let (exif, xmp) = extract_from_path(&path, &ext)?;
    persist_metadata(vault, entry_id, &source_hash, &exif, &xmp, None)?;
    Ok(json!({
        "entry_id": entry_id,
        "source_hash": source_hash,
        "exif": exif,
        "xmp": xmp,
        "extracted": true,
    }))
}

fn background_extract(vault: &VaultDb, entry_id: i64) {
    let Ok((path, ext, _link_status, source_hash)) = entry_file(vault, entry_id) else {
        return;
    };
    match extract_from_path(&path, &ext) {
        Ok((exif, xmp)) => {
            let _ = persist_metadata(vault, entry_id, &source_hash, &exif, &xmp, None);
        }
        Err(err) => {
            let _ = persist_metadata(
                vault,
                entry_id,
                &source_hash,
                &json!({}),
                &json!({}),
                Some(&err.to_string()),
            );
        }
    }
}

pub fn spawn_background_metadata_worker(
    vault_dir: PathBuf,
    jobs: Vec<(i64, PathBuf, String, String)>,
) -> Option<std::thread::JoinHandle<()>> {
    if jobs.is_empty() {
        return None;
    }
    let jobs: Vec<(i64, PathBuf, String, String)> = jobs
        .into_iter()
        .filter(|(_, path, ext, _)| {
            path.is_file()
                && matches!(
                    ext.to_ascii_lowercase().as_str(),
                    "jpg" | "jpeg" | "png" | "webp" | "tif" | "tiff"
                )
        })
        .take(MAX_BACKGROUND_JOBS)
        .collect();
    if jobs.is_empty() {
        return None;
    }
    Some(std::thread::spawn(move || {
        let Ok(vault) = VaultDb::open(&vault_dir) else {
            return;
        };
        let mut seen: HashSet<i64> = HashSet::new();
        for (entry_id, _path, _ext, _hash) in jobs {
            if !seen.insert(entry_id) {
                continue;
            }
            background_extract(&vault, entry_id);
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write_u16(buf: &mut Vec<u8>, value: u16) {
        buf.extend_from_slice(&value.to_le_bytes());
    }

    fn write_u32(buf: &mut Vec<u8>, value: u32) {
        buf.extend_from_slice(&value.to_le_bytes());
    }

    fn tiff_with_exif() -> Vec<u8> {
        let mut data = Vec::new();
        data.extend_from_slice(b"II*\0");
        write_u32(&mut data, 8);
        // IFD0 at 8: Make, Model, ExifIFD pointer.
        write_u16(&mut data, 3);
        write_u16(&mut data, 0x010F);
        write_u16(&mut data, 2);
        write_u32(&mut data, 6);
        write_u32(&mut data, 50);
        write_u16(&mut data, 0x0110);
        write_u16(&mut data, 2);
        write_u32(&mut data, 3);
        data.extend_from_slice(b"R5\0\0");
        write_u16(&mut data, 0x8769);
        write_u16(&mut data, 4);
        write_u32(&mut data, 1);
        write_u32(&mut data, 60);
        write_u32(&mut data, 0);
        data.extend_from_slice(b"Canon\0");
        data.extend_from_slice(&[0, 0, 0, 0]);
        // Exif IFD at 60: exposure time and f-number.
        write_u16(&mut data, 2);
        write_u16(&mut data, 0x829A);
        write_u16(&mut data, 5);
        write_u32(&mut data, 1);
        write_u32(&mut data, 90);
        write_u16(&mut data, 0x829D);
        write_u16(&mut data, 5);
        write_u32(&mut data, 1);
        write_u32(&mut data, 98);
        write_u32(&mut data, 0);
        write_u32(&mut data, 1);
        write_u32(&mut data, 125);
        write_u32(&mut data, 56);
        write_u32(&mut data, 10);
        data
    }

    #[test]
    fn exif_parser_reads_common_camera_fields_and_nested_exif_ifd() {
        let parsed = parse_exif_chunk(&tiff_with_exif());
        assert_eq!(parsed["make"], json!("Canon"));
        assert_eq!(parsed["model"], json!("R5"));
        assert_eq!(parsed["exposure_time"], json!("1/125 s"));
        assert!((parsed["f_number"].as_f64().unwrap() - 5.6).abs() < 0.001);
    }

    #[test]
    fn xmp_parser_normalizes_rdf_alt_and_bag_fields() {
        let xmp = br#"
            <x:xmpmeta xmlns:x="adobe:ns:meta/">
              <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"
                                 xmlns:xmp="http://ns.adobe.com/xap/1.0/"
                                 xmp:Rating="4">
                  <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Harbor &amp; Fog</rdf:li></rdf:Alt></dc:title>
                  <dc:creator><rdf:Seq><rdf:li>Ada</rdf:li><rdf:li>Bo</rdf:li></rdf:Seq></dc:creator>
                  <dc:subject><rdf:Bag><rdf:li>harbor</rdf:li><rdf:li>fog</rdf:li></rdf:Bag></dc:subject>
                </rdf:Description>
              </rdf:RDF>
            </x:xmpmeta>
        "#;
        let parsed = parse_xmp_chunk(xmp);
        assert_eq!(parsed["title"], json!("Harbor & Fog"));
        assert_eq!(parsed["creator"], json!(["Ada", "Bo"]));
        assert_eq!(parsed["subject"], json!(["harbor", "fog"]));
    }
}
