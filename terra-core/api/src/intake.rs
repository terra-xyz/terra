//! Secure evidence intake limits (RFC-017 §2 / REQ-047).
//!
//! Pure, dependency-free checks that run before an upload is persisted:
//! allow-list + size cap, magic-byte MIME sniffing, image dimension/pixel
//! limits, and ZIP/GZIP expansion limits. The uploader still quarantines
//! flagged files (stored but not served) instead of silently accepting them.
//! Sandbox scanning, CDR and keyed commitments remain separate gaps.

use std::env;

pub const ALLOWED_CONTENT_TYPES: &[&str] = &[
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/svg+xml",
    "application/pdf",
    "text/plain",
    "text/csv",
    "text/html",
    "application/json",
    "application/zip",
    "application/gzip",
];

pub const DEFAULT_MAX_IMAGE_PIXELS: u64 = 50_000_000;
pub const DEFAULT_MAX_IMAGE_DIMENSION: u32 = 32_768;
pub const DEFAULT_MAX_ARCHIVE_ENTRIES: usize = 1_000;
pub const DEFAULT_MAX_ARCHIVE_EXPANSION_RATIO: u64 = 100;
pub const DEFAULT_MAX_ARCHIVE_UNCOMPRESSED_BYTES: u64 = 256 * 1024 * 1024;

const MAX_IMAGE_DIMENSION_HARD_CAP: u32 = 100_000;
const MAX_ARCHIVE_ENTRIES_HARD_CAP: usize = 100_000;
const MAX_ARCHIVE_RATIO_HARD_CAP: u64 = 10_000;

/// Intake limits. Defaults are conservative and every limit can be tuned with
/// environment variables (`EVIDENCE_*`) without a redeploy.
#[derive(Debug, Clone, Copy)]
pub struct IntakePolicy {
    pub max_size_bytes: usize,
    pub max_image_pixels: u64,
    pub max_image_dimension: u32,
    pub max_archive_entries: usize,
    pub max_archive_expansion_ratio: u64,
    pub max_archive_uncompressed_bytes: u64,
}

impl Default for IntakePolicy {
    fn default() -> Self {
        Self {
            max_size_bytes: 50 * 1024 * 1024,
            max_image_pixels: DEFAULT_MAX_IMAGE_PIXELS,
            max_image_dimension: DEFAULT_MAX_IMAGE_DIMENSION,
            max_archive_entries: DEFAULT_MAX_ARCHIVE_ENTRIES,
            max_archive_expansion_ratio: DEFAULT_MAX_ARCHIVE_EXPANSION_RATIO,
            max_archive_uncompressed_bytes: DEFAULT_MAX_ARCHIVE_UNCOMPRESSED_BYTES,
        }
    }
}

impl IntakePolicy {
    pub fn from_env() -> Self {
        let mut policy = Self::default();
        if let Some(value) = env_usize("EVIDENCE_MAX_SIZE_BYTES") {
            policy.max_size_bytes = value;
        }
        if let Some(value) = env_u64("EVIDENCE_MAX_IMAGE_PIXELS") {
            policy.max_image_pixels = value;
        }
        if let Some(value) = env_u32("EVIDENCE_MAX_IMAGE_DIMENSION") {
            policy.max_image_dimension = value.min(MAX_IMAGE_DIMENSION_HARD_CAP);
        }
        if let Some(value) = env_usize("EVIDENCE_MAX_ARCHIVE_ENTRIES") {
            policy.max_archive_entries = value.min(MAX_ARCHIVE_ENTRIES_HARD_CAP);
        }
        if let Some(value) = env_u64("EVIDENCE_MAX_ARCHIVE_EXPANSION") {
            policy.max_archive_expansion_ratio = value.clamp(1, MAX_ARCHIVE_RATIO_HARD_CAP);
        }
        if let Some(value) = env_u64("EVIDENCE_MAX_ARCHIVE_UNCOMPRESSED_BYTES") {
            policy.max_archive_uncompressed_bytes = value;
        }
        policy
    }
}

fn env_usize(name: &str) -> Option<usize> {
    env::var(name).ok()?.trim().parse().ok()
}

fn env_u32(name: &str) -> Option<u32> {
    env::var(name).ok()?.trim().parse().ok()
}

fn env_u64(name: &str) -> Option<u64> {
    env::var(name).ok()?.trim().parse().ok()
}

/// Apply the intake policy. Returns `(quarantined, reason)`.
pub fn quarantine_decision(
    content_type: &str,
    bytes: &[u8],
    policy: &IntakePolicy,
) -> (bool, Option<String>) {
    let declared = content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim()
        .to_ascii_lowercase();

    if !ALLOWED_CONTENT_TYPES.contains(&declared.as_str()) {
        return (true, Some(format!("disallowed content type: {declared}")));
    }
    if bytes.len() > policy.max_size_bytes {
        return (
            true,
            Some(format!(
                "file too large: {} bytes (max {})",
                bytes.len(),
                policy.max_size_bytes
            )),
        );
    }

    let detected = sniff_content_type(bytes);
    if !content_type_matches(&declared, detected) {
        let described = detected.unwrap_or("unrecognized binary");
        return (
            true,
            Some(format!(
                "content type mismatch: declared {declared}, detected {described}"
            )),
        );
    }

    if declared.starts_with("image/") && declared != "image/svg+xml" {
        match image_dimensions(&declared, bytes) {
            Ok((width, height)) => {
                if width == 0 || height == 0 {
                    return (true, Some("malformed image: zero dimension".into()));
                }
                if width > policy.max_image_dimension || height > policy.max_image_dimension {
                    return (
                        true,
                        Some(format!(
                            "image dimensions too large: {width}x{height} (max side {})",
                            policy.max_image_dimension
                        )),
                    );
                }
                let pixels = u64::from(width).saturating_mul(u64::from(height));
                if pixels > policy.max_image_pixels {
                    return (
                        true,
                        Some(format!(
                            "image pixel count too large: {pixels} (max {})",
                            policy.max_image_pixels
                        )),
                    );
                }
            }
            Err(reason) => return (true, Some(reason)),
        }
    }

    if declared == "application/zip" {
        match zip_summary(bytes) {
            Ok(summary) => {
                if summary.entries > policy.max_archive_entries {
                    return (
                        true,
                        Some(format!(
                            "archive has too many entries: {} (max {})",
                            summary.entries, policy.max_archive_entries
                        )),
                    );
                }
                if summary.uncompressed_bytes > policy.max_archive_uncompressed_bytes {
                    return (
                        true,
                        Some(format!(
                            "archive uncompressed size too large: {} (max {})",
                            summary.uncompressed_bytes, policy.max_archive_uncompressed_bytes
                        )),
                    );
                }
                if expansion_exceeds(
                    summary.uncompressed_bytes,
                    bytes.len(),
                    policy.max_archive_expansion_ratio,
                ) {
                    return (
                        true,
                        Some(format!(
                            "archive expansion ratio too high: {} bytes uncompressed from {} bytes (max {}x)",
                            summary.uncompressed_bytes,
                            bytes.len(),
                            policy.max_archive_expansion_ratio
                        )),
                    );
                }
            }
            Err(reason) => return (true, Some(reason)),
        }
    }

    if declared == "application/gzip" {
        match gzip_uncompressed_size(bytes) {
            Ok(uncompressed_bytes) => {
                if uncompressed_bytes > policy.max_archive_uncompressed_bytes {
                    return (
                        true,
                        Some(format!(
                            "gzip uncompressed size too large: {uncompressed_bytes} (max {})",
                            policy.max_archive_uncompressed_bytes
                        )),
                    );
                }
                if expansion_exceeds(
                    uncompressed_bytes,
                    bytes.len(),
                    policy.max_archive_expansion_ratio,
                ) {
                    return (
                        true,
                        Some(format!(
                            "gzip expansion ratio too high: {uncompressed_bytes} bytes uncompressed from {} bytes (max {}x)",
                            bytes.len(),
                            policy.max_archive_expansion_ratio
                        )),
                    );
                }
            }
            Err(reason) => return (true, Some(reason)),
        }
    }

    (false, None)
}

fn expansion_exceeds(uncompressed: u64, archive_len: usize, max_ratio: u64) -> bool {
    let cap = (archive_len as u64).saturating_mul(max_ratio);
    uncompressed > cap
}

/// Sniff the content kind from leading bytes only (never parse arbitrary
/// formats in the API process). Returns `None` when no supported signature or
/// safe text form is detected.
pub fn sniff_content_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    if bytes.len() >= 4 && (&bytes[..4] == b"PK\x03\x04" || &bytes[..4] == b"PK\x05\x06") {
        return Some("application/zip");
    }
    if bytes.starts_with(&[0x1F, 0x8B]) {
        return Some("application/gzip");
    }

    let head_len = bytes.len().min(8_192);
    let head = String::from_utf8_lossy(&bytes[..head_len]);
    let trimmed = head.trim_start();
    let lower = head.to_ascii_lowercase();
    if (trimmed.starts_with("<?xml") || trimmed.starts_with("<svg")) && lower.contains("<svg") {
        return Some("image/svg+xml");
    }
    if lower.contains("<html") || lower.contains("<!doctype html") {
        return Some("text/html");
    }
    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        return Some("application/json");
    }
    if !bytes.contains(&0) && std::str::from_utf8(bytes).is_ok() {
        return Some("text/plain");
    }
    None
}

fn content_type_matches(declared: &str, detected: Option<&str>) -> bool {
    match detected {
        Some(detected) if detected == declared => return true,
        // CSV is plain text with a different extension/label.
        Some("text/plain") if declared == "text/csv" => return true,
        // A declared text/plain or text/csv file is served as text; valid
        // UTF-8 payloads that happen to look like JSON/HTML/SVG are still
        // text and are not an execution risk under the declared type.
        Some("application/json") | Some("text/html") | Some("image/svg+xml")
            if matches!(declared, "text/plain" | "text/csv") =>
        {
            return true;
        }
        _ => {}
    }
    false
}

/// Parse image dimensions from headers without decoding pixels.
pub fn image_dimensions(declared: &str, bytes: &[u8]) -> Result<(u32, u32), String> {
    match declared {
        "image/png" => {
            if bytes.len() < 24
                || !bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
            {
                return Err("malformed image: truncated or invalid PNG header".into());
            }
            if &bytes[12..16] != b"IHDR" {
                return Err("malformed image: PNG missing IHDR".into());
            }
            let width = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
            let height = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
            Ok((width, height))
        }
        "image/gif" => {
            if bytes.len() < 10 || !(bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a")) {
                return Err("malformed image: truncated or invalid GIF header".into());
            }
            let width = u16::from_le_bytes(bytes[6..8].try_into().unwrap()) as u32;
            let height = u16::from_le_bytes(bytes[8..10].try_into().unwrap()) as u32;
            Ok((width, height))
        }
        "image/jpeg" => jpeg_dimensions(bytes),
        "image/webp" => webp_dimensions(bytes),
        _ => Err(format!("unsupported image type: {declared}")),
    }
}

fn jpeg_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() < 4 || !bytes.starts_with(&[0xFF, 0xD8]) {
        return Err("malformed image: JPEG missing SOI".into());
    }
    let mut i = 2usize;
    while i + 1 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        while i < bytes.len() && bytes[i] == 0xFF {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0xD9 || marker == 0xDA {
            break; // EOI or start of scan before a frame header
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue; // standalone markers without length
        }
        if i + 2 > bytes.len() {
            return Err("malformed image: truncated JPEG segment".into());
        }
        let segment_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if segment_len < 2 || i + segment_len > bytes.len() {
            return Err("malformed image: invalid JPEG segment length".into());
        }
        let is_sof = matches!(
            marker,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
        );
        if is_sof {
            if segment_len < 7 {
                return Err("malformed image: JPEG SOF too short".into());
            }
            let height = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
            let width = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            return Ok((width, height));
        }
        i += segment_len;
    }
    Err("malformed image: JPEG missing frame header".into())
}

fn webp_dimensions(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() < 16 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err("malformed image: invalid WebP header".into());
    }
    let fourcc = &bytes[12..16];
    match fourcc {
        b"VP8X" => {
            if bytes.len() < 30 {
                return Err("malformed image: truncated WebP VP8X header".into());
            }
            let width = 1 + u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0]);
            let height = 1 + u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0]);
            Ok((width, height))
        }
        b"VP8 " => {
            if bytes.len() < 30 {
                return Err("malformed image: truncated WebP VP8 header".into());
            }
            if bytes[23..26] != [0x9D, 0x01, 0x2A] {
                return Err("malformed image: WebP VP8 keyframe signature missing".into());
            }
            let width = u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF;
            let height = u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF;
            Ok((u32::from(width), u32::from(height)))
        }
        b"VP8L" => {
            if bytes.len() < 25 || bytes[20] != 0x2F {
                return Err("malformed image: invalid WebP VP8L header".into());
            }
            let bits = u32::from_le_bytes(bytes[21..25].try_into().unwrap());
            let width = 1 + (bits & 0x3FFF);
            let height = 1 + ((bits >> 14) & 0x3FFF);
            Ok((width, height))
        }
        _ => Err("malformed image: unsupported WebP chunk".into()),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ZipSummary {
    pub entries: usize,
    pub uncompressed_bytes: u64,
}

/// Read the ZIP central directory without extracting anything. ZIP64 is
/// rejected (quarantined) rather than guessed.
pub fn zip_summary(bytes: &[u8]) -> Result<ZipSummary, String> {
    if bytes.len() < 22 {
        return Err("malformed zip archive: too short".into());
    }
    let search_start = bytes.len().saturating_sub(22 + u16::MAX as usize);
    let mut eocd = None;
    for pos in (search_start..=bytes.len() - 22).rev() {
        if &bytes[pos..pos + 4] == b"PK\x05\x06" {
            let comment_len = u16::from_le_bytes(bytes[pos + 20..pos + 22].try_into().unwrap());
            if pos + 22 + comment_len as usize == bytes.len() {
                eocd = Some(pos);
                break;
            }
        }
    }
    let eocd =
        eocd.ok_or_else(|| "malformed zip archive: missing end-of-central-directory".to_string())?;
    let total_entries = u16::from_le_bytes(bytes[eocd + 10..eocd + 12].try_into().unwrap());
    let cd_size = u32::from_le_bytes(bytes[eocd + 12..eocd + 16].try_into().unwrap()) as usize;
    let cd_offset = u32::from_le_bytes(bytes[eocd + 16..eocd + 20].try_into().unwrap()) as usize;
    if total_entries == u16::MAX || cd_offset == u32::MAX as usize || cd_size == u32::MAX as usize {
        return Err("malformed zip archive: ZIP64 unsupported".into());
    }
    if cd_offset > bytes.len() || cd_offset + cd_size > bytes.len() {
        return Err("malformed zip archive: central directory out of range".into());
    }

    let cd_end = cd_offset + cd_size;
    let mut cursor = cd_offset;
    let mut entries = 0usize;
    let mut uncompressed_bytes = 0u64;
    while cursor < cd_end {
        if cursor + 46 > cd_end || &bytes[cursor..cursor + 4] != b"PK\x01\x02" {
            return Err("malformed zip archive: invalid central directory entry".into());
        }
        let compressed_size =
            u32::from_le_bytes(bytes[cursor + 20..cursor + 24].try_into().unwrap());
        let uncompressed_size =
            u32::from_le_bytes(bytes[cursor + 24..cursor + 28].try_into().unwrap());
        if compressed_size == u32::MAX || uncompressed_size == u32::MAX {
            return Err("malformed zip archive: ZIP64 entry unsupported".into());
        }
        let name_len =
            u16::from_le_bytes(bytes[cursor + 28..cursor + 30].try_into().unwrap()) as usize;
        let extra_len =
            u16::from_le_bytes(bytes[cursor + 30..cursor + 32].try_into().unwrap()) as usize;
        let comment_len =
            u16::from_le_bytes(bytes[cursor + 32..cursor + 34].try_into().unwrap()) as usize;
        let next = cursor + 46 + name_len + extra_len + comment_len;
        if next > cd_end {
            return Err("malformed zip archive: truncated central directory entry".into());
        }
        entries += 1;
        uncompressed_bytes = uncompressed_bytes.saturating_add(u64::from(uncompressed_size));
        cursor = next;
    }
    if entries != total_entries as usize {
        return Err("malformed zip archive: entry count mismatch".into());
    }
    Ok(ZipSummary {
        entries,
        uncompressed_bytes,
    })
}

pub fn gzip_uncompressed_size(bytes: &[u8]) -> Result<u64, String> {
    if bytes.len() < 18 || !bytes.starts_with(&[0x1F, 0x8B]) {
        return Err("malformed gzip archive: truncated header".into());
    }
    let isize = u32::from_le_bytes(bytes[bytes.len() - 4..].try_into().unwrap());
    Ok(u64::from(isize))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(&[0, 0, 0, 13]);
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 2, 0, 0, 0, 0, 0, 0, 0]);
        bytes
    }

    fn minimal_zip(name: &str, uncompressed_size: u32) -> Vec<u8> {
        let mut central = vec![0u8; 46];
        central[..4].copy_from_slice(b"PK\x01\x02");
        central[20..24].copy_from_slice(&uncompressed_size.to_le_bytes());
        central[24..28].copy_from_slice(&uncompressed_size.to_le_bytes());
        central[28..30].copy_from_slice(&(name.len() as u16).to_le_bytes());
        central.extend_from_slice(name.as_bytes());

        let mut bytes = b"PK\x03\x04".to_vec();
        bytes.extend_from_slice(&central);
        let cd_offset = 4u32;
        bytes.extend_from_slice(b"PK\x05\x06");
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&(central.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&cd_offset.to_le_bytes());
        bytes.extend_from_slice(&0u16.to_le_bytes());
        bytes
    }

    #[test]
    fn rejects_bad_type_oversize_and_mismatched_magic() {
        let policy = IntakePolicy {
            max_size_bytes: 64,
            ..Default::default()
        };

        let (bad_type, reason) = quarantine_decision("application/x-msdownload", b"hello", &policy);
        assert!(bad_type);
        assert!(reason.unwrap().contains("disallowed content type"));

        let (too_large, reason) = quarantine_decision("text/plain", &[b'a'; 65], &policy);
        assert!(too_large);
        assert!(reason.unwrap().contains("file too large"));

        let (mismatch, reason) = quarantine_decision("image/png", b"not a png", &policy);
        assert!(mismatch);
        assert!(reason.unwrap().contains("content type mismatch"));

        let (binary_as_text, reason) =
            quarantine_decision("text/plain", &[0, 1, 2, 0xFF, 0xFE], &policy);
        assert!(binary_as_text);
        assert!(reason.unwrap().contains("content type mismatch"));
    }

    #[test]
    fn valid_text_json_and_pdf_pass() {
        let policy = IntakePolicy::default();
        assert_eq!(
            quarantine_decision("text/plain", b"hello world", &policy),
            (false, None)
        );
        assert_eq!(
            quarantine_decision("application/json", br#"{"a":1}"#, &policy),
            (false, None)
        );
        assert_eq!(
            quarantine_decision("application/pdf", b"%PDF-1.7\nbody", &policy),
            (false, None)
        );
        assert_eq!(
            quarantine_decision("text/csv", b"a,b\n1,2\n", &policy),
            (false, None)
        );
    }

    #[test]
    fn image_pixel_and_dimension_limits_quarantine() {
        let policy = IntakePolicy {
            max_image_pixels: 1_000,
            max_image_dimension: 100,
            ..Default::default()
        };
        assert_eq!(
            quarantine_decision("image/png", &png(10, 10), &policy),
            (false, None)
        );
        let (pixels, reason) = quarantine_decision("image/png", &png(50, 50), &policy);
        assert!(pixels);
        assert!(reason.unwrap().contains("pixel count too large"));

        let (dimension, reason) = quarantine_decision("image/png", &png(101, 1), &policy);
        assert!(dimension);
        assert!(reason.unwrap().contains("dimensions too large"));

        let (malformed, reason) =
            quarantine_decision("image/png", b"\x89PNG\r\n\x1a\nshort", &policy);
        assert!(malformed);
        assert!(reason.unwrap().contains("malformed image"));
    }

    #[test]
    fn jpeg_gif_and_webp_dimensions_parse() {
        // Minimal JPEG with SOI, SOF0 (height 200, width 300), EOI.
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x11, 0x08];
        jpeg.extend_from_slice(&200u16.to_be_bytes());
        jpeg.extend_from_slice(&300u16.to_be_bytes());
        jpeg.extend_from_slice(&[3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
        assert_eq!(jpeg_dimensions(&jpeg).unwrap(), (300, 200));

        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&8u16.to_le_bytes());
        gif.extend_from_slice(&6u16.to_le_bytes());
        gif.extend_from_slice(&[0, 0, 0]);
        assert_eq!(image_dimensions("image/gif", &gif).unwrap(), (8, 6));

        let mut webp_vp8l = b"RIFF".to_vec();
        webp_vp8l.extend_from_slice(&0u32.to_le_bytes());
        webp_vp8l.extend_from_slice(b"WEBP");
        webp_vp8l.extend_from_slice(b"VP8L");
        webp_vp8l.extend_from_slice(&0u32.to_le_bytes());
        webp_vp8l.push(0x2F);
        let bits: u32 = (15u32 - 1) | ((7u32 - 1) << 14);
        webp_vp8l.extend_from_slice(&bits.to_le_bytes());
        assert_eq!(image_dimensions("image/webp", &webp_vp8l).unwrap(), (15, 7));
    }

    #[test]
    fn zip_and_gzip_expansion_limits_quarantine() {
        let policy = IntakePolicy {
            max_archive_expansion_ratio: 10,
            max_archive_uncompressed_bytes: 10_000,
            max_archive_entries: 10,
            ..Default::default()
        };

        let small = minimal_zip("a.txt", 5);
        assert_eq!(
            quarantine_decision("application/zip", &small, &policy),
            (false, None)
        );

        let bomb = minimal_zip("bomb.bin", 10_000_000);
        let (quarantined, reason) = quarantine_decision("application/zip", &bomb, &policy);
        assert!(quarantined);
        assert!(reason.unwrap().contains("uncompressed size too large"));

        let ratio_bomb = minimal_zip("ratio.bin", 5_000);
        let (quarantined, reason) = quarantine_decision("application/zip", &ratio_bomb, &policy);
        assert!(quarantined);
        assert!(reason.unwrap().contains("expansion ratio"));

        let malformed = b"PK\x03\x04not a real central directory";
        let (quarantined, reason) = quarantine_decision("application/zip", malformed, &policy);
        assert!(quarantined);
        assert!(reason.unwrap().contains("malformed zip"));

        let mut gzip = vec![0x1F, 0x8B, 0x08, 0, 0, 0, 0, 0, 0, 0];
        gzip.extend_from_slice(&[b'x'; 12]);
        gzip.extend_from_slice(&100_000u32.to_le_bytes());
        let (quarantined, reason) = quarantine_decision("application/gzip", &gzip, &policy);
        assert!(quarantined);
        assert!(reason.unwrap().contains("gzip"));
    }

    #[test]
    fn svg_is_sniffed_as_svg_not_plain_text() {
        let policy = IntakePolicy::default();
        let svg = br#"<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>"#;
        assert_eq!(sniff_content_type(svg), Some("image/svg+xml"));
        assert_eq!(
            quarantine_decision("image/svg+xml", svg, &policy),
            (false, None)
        );
        let (mismatch, reason) = quarantine_decision("image/svg+xml", b"not an svg", &policy);
        assert!(mismatch);
        assert!(reason.unwrap().contains("content type mismatch"));
    }
}
