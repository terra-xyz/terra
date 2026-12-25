//! Secure ID-document intake primitives (RFC-006 §1.B.6, folded from RFC-017).
//!
//! This module is deliberately pure/crypto-only so the pipeline can be tested
//! without a database:
//! - allow-list + magic-byte sniffing, size/page/pixel/decode-expansion limits;
//! - keyed commitments (HMAC-SHA256) and keyed actor pseudonyms for quotas and
//!   non-identifying audit;
//! - per-document AES-256-GCM encryption with the document key wrapped under
//!   an intake escrow key (API never unwraps/decrypts originals; only a
//!   sandbox boundary may unwrap; the mock sandbox exists for tests only);
//! - the `DocumentProcessor` trait with a fail-closed default that returns
//!   `Unavailable` (503 at the route layer) until a real sandbox is wired.
//!
//! Raw document bytes are never returned by any public view, stored in the
//! database, or anchored on-chain.

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, OnceLock};

use aes_gcm::aead::Payload;
use aes_gcm::{Aes256Gcm, KeyInit, Nonce, aead::Aead};
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;
use zeroize::Zeroize;

pub const ALLOWED_DOCUMENT_TYPES: &[&str] = &["application/pdf", "image/jpeg", "image/png"];

pub const DEFAULT_MAX_DOCUMENT_SIZE_BYTES: usize = 20 * 1024 * 1024;
pub const DEFAULT_MAX_DOCUMENT_PAGES: u32 = 20;
pub const DEFAULT_MAX_DOCUMENT_IMAGE_PIXELS: u64 = 25_000_000;
pub const DEFAULT_MAX_DOCUMENT_IMAGE_DIMENSION: u32 = 8192;
pub const DEFAULT_MAX_DOCUMENT_DECODE_EXPANSION_RATIO: u64 = 200;
pub const DEFAULT_DOCUMENT_TTL_SECONDS: i64 = 24 * 60 * 60;
pub const DEFAULT_DOCUMENT_QUOTA_WINDOW_SECONDS: i64 = 60 * 60;
pub const DEFAULT_DOCUMENT_MAX_UPLOADS_PER_WINDOW: i64 = 10;
pub const DEFAULT_DOCUMENT_DAILY_WINDOW_SECONDS: i64 = 24 * 60 * 60;
pub const DEFAULT_DOCUMENT_MAX_UPLOADS_PER_DAY: i64 = 30;
pub const DEFAULT_DOCUMENT_MAX_PENDING: i64 = 5;

const HARD_MAX_DOCUMENT_SIZE_BYTES: usize = 64 * 1024 * 1024;
const HARD_MAX_DOCUMENT_PAGES: u32 = 200;
const HARD_MAX_IMAGE_DIMENSION: u32 = 32_768;
const HARD_MAX_IMAGE_PIXELS: u64 = 200_000_000;
const HARD_MAX_EXPANSION_RATIO: u64 = 10_000;

const SEALED_VERSION: u8 = 1;
const NONCE_LEN: usize = 12;

const COMMITMENT_KEY_DOMAIN: &str = "terra.document.commitment.v1";
const ACTOR_KEY_DOMAIN: &str = "terra.document.actor.v1";
const KEYWRAP_KEY_DOMAIN: &str = "terra.document.keywrap.v1";
const KEYWRAP_AAD_PREFIX: &str = "terra.document.keywrap.v1|";
const CIPHERTEXT_AAD_PREFIX: &str = "terra.document.ciphertext.v1|";

/// EICAR test string marker detected by the test mock sandbox only.
#[cfg(test)]
const EICAR_TEST_MARKER: &[u8] =
    b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

#[derive(Debug, thiserror::Error)]
#[allow(dead_code)] // Some variants are only constructed by the test-only sandbox boundary.
pub enum DocumentIntakeError {
    #[error("document encryption failed")]
    Encryption,
    #[error("document decryption failed")]
    Decryption,
    #[error("document key wrap failed")]
    KeyWrap,
    #[error("document key unwrap failed")]
    KeyUnwrap,
}

/// Intake limits. Defaults are conservative; every limit is env-tunable so a
/// deployment can tighten without a redeploy, with hard caps preventing a
/// misconfigured value from removing protection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DocumentIntakePolicy {
    pub max_size_bytes: usize,
    pub max_pages: u32,
    pub max_image_pixels: u64,
    pub max_image_dimension: u32,
    pub max_decode_expansion_ratio: u64,
    pub ttl_seconds: i64,
    pub quota_window_seconds: i64,
    pub max_uploads_per_window: i64,
    pub daily_window_seconds: i64,
    pub max_uploads_per_day: i64,
    pub max_pending_requests: i64,
}

impl Default for DocumentIntakePolicy {
    fn default() -> Self {
        Self {
            max_size_bytes: DEFAULT_MAX_DOCUMENT_SIZE_BYTES,
            max_pages: DEFAULT_MAX_DOCUMENT_PAGES,
            max_image_pixels: DEFAULT_MAX_DOCUMENT_IMAGE_PIXELS,
            max_image_dimension: DEFAULT_MAX_DOCUMENT_IMAGE_DIMENSION,
            max_decode_expansion_ratio: DEFAULT_MAX_DOCUMENT_DECODE_EXPANSION_RATIO,
            ttl_seconds: DEFAULT_DOCUMENT_TTL_SECONDS,
            quota_window_seconds: DEFAULT_DOCUMENT_QUOTA_WINDOW_SECONDS,
            max_uploads_per_window: DEFAULT_DOCUMENT_MAX_UPLOADS_PER_WINDOW,
            daily_window_seconds: DEFAULT_DOCUMENT_DAILY_WINDOW_SECONDS,
            max_uploads_per_day: DEFAULT_DOCUMENT_MAX_UPLOADS_PER_DAY,
            max_pending_requests: DEFAULT_DOCUMENT_MAX_PENDING,
        }
    }
}

impl DocumentIntakePolicy {
    pub fn from_env() -> Self {
        let mut policy = Self::default();
        if let Some(v) = env_u64("DOCUMENT_INTAKE_MAX_SIZE_BYTES") {
            policy.max_size_bytes = (v as usize).clamp(1, HARD_MAX_DOCUMENT_SIZE_BYTES);
        }
        if let Some(v) = env_u64("DOCUMENT_INTAKE_MAX_PAGES") {
            policy.max_pages = (v as u32).clamp(1, HARD_MAX_DOCUMENT_PAGES);
        }
        if let Some(v) = env_u64("DOCUMENT_INTAKE_MAX_IMAGE_PIXELS") {
            policy.max_image_pixels = v.clamp(1, HARD_MAX_IMAGE_PIXELS);
        }
        if let Some(v) = env_u64("DOCUMENT_INTAKE_MAX_IMAGE_DIMENSION") {
            policy.max_image_dimension = (v as u32).clamp(1, HARD_MAX_IMAGE_DIMENSION);
        }
        if let Some(v) = env_u64("DOCUMENT_INTAKE_MAX_DECODE_EXPANSION_RATIO") {
            policy.max_decode_expansion_ratio = v.clamp(1, HARD_MAX_EXPANSION_RATIO);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_TTL_SECONDS") {
            policy.ttl_seconds = v.clamp(60, 7 * 24 * 60 * 60);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_QUOTA_WINDOW_SECONDS") {
            policy.quota_window_seconds = v.clamp(1, 7 * 24 * 60 * 60);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_MAX_UPLOADS_PER_WINDOW") {
            policy.max_uploads_per_window = v.clamp(1, 10_000);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_DAILY_WINDOW_SECONDS") {
            policy.daily_window_seconds = v.clamp(1, 7 * 24 * 60 * 60);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_MAX_UPLOADS_PER_DAY") {
            policy.max_uploads_per_day = v.clamp(1, 100_000);
        }
        if let Some(v) = env_i64("DOCUMENT_INTAKE_MAX_PENDING") {
            policy.max_pending_requests = v.clamp(1, 1_000);
        }
        policy
    }
}

fn env_u64(name: &str) -> Option<u64> {
    std::env::var(name).ok()?.trim().parse().ok()
}

fn env_i64(name: &str) -> Option<i64> {
    std::env::var(name).ok()?.trim().parse().ok()
}

/// Intake configuration: the master escrow key plus policy. `Debug` never
/// prints key material; `Drop` zeroizes it.
#[derive(Clone)]
pub struct DocumentIntakeConfig {
    master_key: [u8; 32],
    pub policy: DocumentIntakePolicy,
}

impl fmt::Debug for DocumentIntakeConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DocumentIntakeConfig")
            .field("master_key", &"[redacted]")
            .field("policy", &self.policy)
            .finish()
    }
}

impl Drop for DocumentIntakeConfig {
    fn drop(&mut self) {
        self.master_key.zeroize();
    }
}

impl Default for DocumentIntakeConfig {
    fn default() -> Self {
        Self::from_env()
    }
}

impl DocumentIntakeConfig {
    /// Build from an explicit 32-byte master key and policy (tests / secret
    /// manager injection).
    pub fn with_policy(master_key: [u8; 32], policy: DocumentIntakePolicy) -> Self {
        Self { master_key, policy }
    }

    #[cfg(test)]
    pub fn from_master_key(master_key: [u8; 32]) -> Self {
        Self::with_policy(master_key, DocumentIntakePolicy::default())
    }

    /// Load `DOCUMENT_INTAKE_MASTER_KEY` (64 hex chars = 32 bytes) and policy
    /// limits from the environment. When the env var is absent a per-process
    /// random key is generated (outstanding requests cannot be processed after
    /// a restart, which is acceptable for quarantine TTL but must be replaced
    /// by a managed escrow key in production). Invalid env values never log
    /// key material and fall back to a random key with an error log.
    pub fn from_env() -> Self {
        let policy = DocumentIntakePolicy::from_env();
        let master_key = match std::env::var("DOCUMENT_INTAKE_MASTER_KEY") {
            Ok(raw) => match decode_master_key(&raw) {
                Some(key) => key,
                None => {
                    tracing::error!(
                        "DOCUMENT_INTAKE_MASTER_KEY is invalid (expected 64 hex chars); using a per-process random escrow key"
                    );
                    random_key()
                }
            },
            Err(_) => {
                tracing::warn!(
                    "DOCUMENT_INTAKE_MASTER_KEY not set; using a per-process random escrow key (development fallback)"
                );
                random_key()
            }
        };
        Self::with_policy(master_key, policy)
    }

    /// Keyed commitment under a caller-chosen domain. Never reversible; used
    /// for dedup/minimal provenance and safe-rendition/OCR commitments.
    pub fn commitment(&self, domain: &str, data: &[u8]) -> String {
        let key = derive_subkey(&self.master_key, COMMITMENT_KEY_DOMAIN);
        hmac_hex_domain(&key, domain, data)
    }

    /// Keyed actor pseudonym used for quotas and non-identifying audit lines.
    pub fn actor_commitment(&self, actor: &str) -> String {
        let key = derive_subkey(&self.master_key, ACTOR_KEY_DOMAIN);
        hmac_hex(&key, actor.as_bytes())
    }

    /// Encrypt a document for quarantine under a fresh per-request key and
    /// return `(sealed ciphertext, wrapped document key)`. The plaintext key is
    /// zeroized before returning. API handlers call only this direction; only
    /// the sandbox boundary (mock in tests) unwraps/decrypts.
    pub fn seal_document(
        &self,
        request_id: &str,
        plaintext: &[u8],
    ) -> Result<SealedDocument, DocumentIntakeError> {
        let mut document_key = random_key();
        let aad = format!("{CIPHERTEXT_AAD_PREFIX}{request_id}");
        let sealed = seal_with_key(&document_key, plaintext, aad.as_bytes());
        let wrapped = wrap_document_key_with_master(&self.master_key, request_id, &document_key);
        document_key.zeroize();
        Ok(SealedDocument {
            ciphertext: sealed?,
            wrapped_key: wrapped?,
        })
    }

    #[cfg(test)]
    pub(crate) fn escrow_key_for_test(&self) -> [u8; 32] {
        self.master_key
    }
}

/// Encrypted document bytes + wrapped key as persisted (never raw key/bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedDocument {
    pub ciphertext: Vec<u8>,
    pub wrapped_key: Vec<u8>,
}

fn random_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    rand::fill(&mut key);
    key
}

fn decode_master_key(raw: &str) -> Option<[u8; 32]> {
    let trimmed = raw.trim();
    if trimmed.len() != 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let bytes = hex::decode(trimmed).ok()?;
    bytes.try_into().ok()
}

type HmacSha256 = Hmac<Sha256>;

fn derive_subkey(master: &[u8; 32], domain: &str) -> [u8; 32] {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(master).expect("hmac accepts any key size");
    mac.update(domain.as_bytes());
    mac.finalize().into_bytes().into()
}

fn hmac_hex(key: &[u8; 32], data: &[u8]) -> String {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("hmac accepts any key size");
    mac.update(data);
    hex::encode(mac.finalize().into_bytes())
}

fn hmac_hex_domain(key: &[u8; 32], domain: &str, data: &[u8]) -> String {
    let mut mac = <HmacSha256 as Mac>::new_from_slice(key).expect("hmac accepts any key size");
    mac.update(domain.as_bytes());
    mac.update(b"\0");
    mac.update(data);
    hex::encode(mac.finalize().into_bytes())
}

fn seal_with_key(
    key: &[u8; 32],
    plaintext: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, DocumentIntakeError> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| DocumentIntakeError::Encryption)?;
    let mut nonce = [0u8; NONCE_LEN];
    rand::fill(&mut nonce);
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| DocumentIntakeError::Encryption)?;
    let mut out = Vec::with_capacity(1 + NONCE_LEN + ciphertext.len());
    out.push(SEALED_VERSION);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

#[cfg(test)]
fn open_with_key(
    key: &[u8; 32],
    sealed: &[u8],
    aad: &[u8],
) -> Result<Vec<u8>, DocumentIntakeError> {
    if sealed.len() < 1 + NONCE_LEN + 16 || sealed[0] != SEALED_VERSION {
        return Err(DocumentIntakeError::Decryption);
    }
    let nonce = &sealed[1..1 + NONCE_LEN];
    let ciphertext = &sealed[1 + NONCE_LEN..];
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| DocumentIntakeError::Decryption)?;
    cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map_err(|_| DocumentIntakeError::Decryption)
}

fn wrap_document_key_with_master(
    master: &[u8; 32],
    request_id: &str,
    document_key: &[u8; 32],
) -> Result<Vec<u8>, DocumentIntakeError> {
    let wrap_key = derive_subkey(master, KEYWRAP_KEY_DOMAIN);
    let aad = format!("{KEYWRAP_AAD_PREFIX}{request_id}");
    seal_with_key(&wrap_key, document_key, aad.as_bytes()).map_err(|_| DocumentIntakeError::KeyWrap)
}

#[cfg(test)]
fn unwrap_document_key_with_master(
    master: &[u8; 32],
    request_id: &str,
    wrapped: &[u8],
) -> Result<[u8; 32], DocumentIntakeError> {
    let wrap_key = derive_subkey(master, KEYWRAP_KEY_DOMAIN);
    let aad = format!("{KEYWRAP_AAD_PREFIX}{request_id}");
    let opened = open_with_key(&wrap_key, wrapped, aad.as_bytes())
        .map_err(|_| DocumentIntakeError::KeyUnwrap)?;
    opened
        .try_into()
        .map_err(|_| DocumentIntakeError::KeyUnwrap)
}

/// Normalize a declared content type (lowercase, no parameters).
pub fn normalize_content_type(content_type: &str) -> String {
    content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim()
        .to_ascii_lowercase()
}

/// Pure intake validation failure with a non-identifying machine code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocumentValidationError {
    pub code: &'static str,
    pub message: String,
}

impl fmt::Display for DocumentValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for DocumentValidationError {}

fn validation_error(code: &'static str, message: impl Into<String>) -> DocumentValidationError {
    DocumentValidationError {
        code,
        message: message.into(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedDocument {
    pub content_type: String,
    pub page_count: i32,
}

/// Validate a document upload before encryption/quarantine:
/// allow-list, non-empty/size cap, magic-byte match, PDF page count cap, image
/// dimension/pixel caps and image decode-expansion cap.
pub fn validate_document_upload(
    content_type: &str,
    bytes: &[u8],
    policy: &DocumentIntakePolicy,
) -> Result<ValidatedDocument, DocumentValidationError> {
    let declared = normalize_content_type(content_type);
    if !ALLOWED_DOCUMENT_TYPES.contains(&declared.as_str()) {
        return Err(validation_error(
            "content_type_not_allowed",
            format!("content type '{declared}' is not allowed for document intake"),
        ));
    }
    if bytes.is_empty() {
        return Err(validation_error("empty_document", "document is empty"));
    }
    if bytes.len() > policy.max_size_bytes {
        return Err(validation_error(
            "document_too_large",
            format!(
                "document is {} bytes (max {})",
                bytes.len(),
                policy.max_size_bytes
            ),
        ));
    }

    match declared.as_str() {
        "application/pdf" => {
            if !bytes.starts_with(b"%PDF-") {
                return Err(validation_error(
                    "content_type_mismatch",
                    "declared application/pdf but magic bytes do not match",
                ));
            }
            let pages = count_pdf_pages(bytes).map_err(|reason| {
                validation_error("malformed_pdf", format!("malformed PDF: {reason}"))
            })?;
            if pages == 0 {
                return Err(validation_error(
                    "malformed_pdf",
                    "malformed PDF: no page objects detected",
                ));
            }
            if pages > policy.max_pages {
                return Err(validation_error(
                    "pdf_page_limit",
                    format!("PDF has {pages} pages (max {})", policy.max_pages),
                ));
            }
            Ok(ValidatedDocument {
                content_type: declared,
                page_count: pages as i32,
            })
        }
        "image/jpeg" | "image/png" => {
            let sniffed = crate::intake::sniff_content_type(bytes);
            if sniffed != Some(declared.as_str()) {
                return Err(validation_error(
                    "content_type_mismatch",
                    format!(
                        "declared {declared} but magic bytes detect {}",
                        sniffed.unwrap_or("unrecognized binary")
                    ),
                ));
            }
            let (width, height) = crate::intake::image_dimensions(&declared, bytes)
                .map_err(|reason| validation_error("malformed_image", reason))?;
            if width == 0 || height == 0 {
                return Err(validation_error(
                    "malformed_image",
                    "malformed image: zero dimension",
                ));
            }
            if width > policy.max_image_dimension || height > policy.max_image_dimension {
                return Err(validation_error(
                    "image_dimension_limit",
                    format!(
                        "image dimensions {width}x{height} exceed max side {}",
                        policy.max_image_dimension
                    ),
                ));
            }
            let pixels = u64::from(width).saturating_mul(u64::from(height));
            if pixels > policy.max_image_pixels {
                return Err(validation_error(
                    "image_pixel_limit",
                    format!(
                        "image pixel count {pixels} exceeds max {}",
                        policy.max_image_pixels
                    ),
                ));
            }
            // RGBA decode expansion guard: a tiny compressed header claiming a
            // huge raster is rejected before any decoder touches it.
            let decoded_bytes = pixels.saturating_mul(4);
            let allowed =
                (bytes.len() as u64).saturating_mul(policy.max_decode_expansion_ratio.max(1));
            if decoded_bytes > allowed {
                return Err(validation_error(
                    "decode_expansion_limit",
                    format!(
                        "image decode expansion {decoded_bytes} bytes exceeds {}x uploaded size",
                        policy.max_decode_expansion_ratio
                    ),
                ));
            }
            Ok(ValidatedDocument {
                content_type: declared,
                page_count: 1,
            })
        }
        _ => Err(validation_error(
            "content_type_not_allowed",
            format!("content type '{declared}' is not allowed for document intake"),
        )),
    }
}

/// Conservative PDF page count over `/Type /Page` dictionaries (explicitly
/// excluding `/Type /Pages`). Returns 0 when none are found so the caller can
/// fail closed on malformed/camouflaged PDFs.
fn count_pdf_pages(bytes: &[u8]) -> Result<u32, &'static str> {
    if !bytes.starts_with(b"%PDF-") {
        return Err("missing %PDF- header");
    }
    let mut count: u32 = 0;
    let mut i = 0usize;
    while i + 6 <= bytes.len() {
        if &bytes[i..i + 5] == b"/Type" {
            let mut j = i + 5;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if bytes[j..].starts_with(b"/Page") {
                let next = bytes.get(j + 5).copied();
                let is_page = next.is_none_or(|b| !b.is_ascii_alphanumeric() && b != b'_');
                if is_page {
                    count = count.saturating_add(1);
                    if count > 1_000_000 {
                        return Err("too many page objects");
                    }
                }
            }
        }
        i += 1;
    }
    Ok(count)
}

/// Result of sandbox/CDR/OCR processing. `safe_rendition` and OCR come only
/// from the sandbox-produced safe rendition; the API never modifies originals.
#[derive(Debug, Clone)]
#[allow(dead_code)] // Fields are the sandbox boundary contract; a real processor reads them.
pub struct SandboxRequest {
    pub request_id: String,
    pub content_type: String,
    pub page_count: i32,
    pub forensic_session: String,
    /// Encrypted document bytes loaded from private storage.
    pub ciphertext: Vec<u8>,
    /// Wrapped per-document key; only the sandbox boundary unwraps it.
    pub escrowed_key: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SandboxOutcome {
    pub scan_passed: bool,
    pub scan_engine: String,
    /// Non-identifying rejection code when `scan_passed` is false.
    pub threat_code: Option<String>,
    pub cdr_applied: bool,
    /// CDR-derived safe rendition bytes (never the original).
    pub safe_rendition: Option<Vec<u8>>,
    /// Per-session forensic mark applied to derived renditions; must bind the
    /// request's `forensic_session`.
    pub forensic_mark: Option<String>,
    /// OCR/AI extraction performed only on the safe rendition. Extraction is
    /// signal, never personhood/identity authority.
    pub ocr_extraction: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[allow(dead_code)] // `Failed` is constructed by the test/replaceable sandbox implementation.
pub enum DocumentProcessorError {
    #[error("document processing sandbox unavailable: {0}")]
    Unavailable(String),
    #[error("document processing sandbox failed: {0}")]
    Failed(String),
}

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Replaceable isolated sandbox boundary (unprivileged, no-network in a real
/// deployment). The API only passes ciphertext + wrapped key and receives a
/// scan verdict, CDR safe rendition, forensic mark and OCR extraction.
pub trait DocumentProcessor: Send + Sync {
    fn process(
        &self,
        request: SandboxRequest,
    ) -> BoxFuture<'_, Result<SandboxOutcome, DocumentProcessorError>>;
}

/// Fail-closed default: no sandbox wired means processing returns 503 and the
/// encrypted request stays quarantined until TTL purge.
#[derive(Debug, Default, Clone, Copy)]
pub struct UnavailableDocumentProcessor;

impl DocumentProcessor for UnavailableDocumentProcessor {
    fn process(
        &self,
        _request: SandboxRequest,
    ) -> BoxFuture<'_, Result<SandboxOutcome, DocumentProcessorError>> {
        Box::pin(async {
            Err(DocumentProcessorError::Unavailable(
                "no isolated document processing sandbox is configured".into(),
            ))
        })
    }
}

static DEFAULT_PROCESSOR: OnceLock<Arc<dyn DocumentProcessor>> = OnceLock::new();

/// Process-wide fail-closed processor used by the HTTP handlers.
pub fn default_processor() -> Arc<dyn DocumentProcessor> {
    DEFAULT_PROCESSOR
        .get_or_init(|| Arc::new(UnavailableDocumentProcessor))
        .clone()
}

/// Test-only mock sandbox. It unwraps/decrypts inside the simulated sandbox
/// boundary (holding an escrow key copy), rejects EICAR, produces a sanitized
/// rendition and OCR extraction from that rendition, and emits a per-session
/// forensic mark. Never compiled into production binaries.
#[cfg(test)]
pub(crate) mod testing {
    use super::*;

    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(crate) enum MockMode {
        Clean,
        Malware,
        NoCdr,
        BadMark,
        Unavailable,
        Failed,
    }

    pub(crate) struct MockSandboxProcessor {
        escrow_key: [u8; 32],
        mode: MockMode,
    }

    impl MockSandboxProcessor {
        pub(crate) fn new(escrow_key: [u8; 32], mode: MockMode) -> Self {
            Self { escrow_key, mode }
        }
    }

    impl Drop for MockSandboxProcessor {
        fn drop(&mut self) {
            self.escrow_key.zeroize();
        }
    }

    fn sanitize_demo_rendition(plaintext: &[u8]) -> Vec<u8> {
        let text = String::from_utf8_lossy(plaintext);
        let bytes = text.as_bytes();
        let mut pairs: Vec<(String, String)> = Vec::new();
        let mut i = 0usize;
        while i < bytes.len() {
            if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
                let start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                if i < bytes.len() && bytes[i] == b'=' && (2..=64).contains(&(i - start)) {
                    let key = text[start..i].to_string();
                    let value_start = i + 1;
                    let mut j = value_start;
                    while j < bytes.len()
                        && (bytes[j].is_ascii_alphanumeric()
                            || matches!(bytes[j], b'-' | b'_' | b'.'))
                    {
                        j += 1;
                    }
                    if j > value_start {
                        let value = text[value_start..j].to_string();
                        if !pairs.iter().any(|(existing, _)| existing == &key) {
                            pairs.push((key, value));
                        }
                        i = j;
                        continue;
                    }
                }
                continue;
            }
            i += 1;
        }
        let mut safe = String::from("terra-safe-rendition\n");
        for (index, (key, value)) in pairs.iter().enumerate() {
            if index > 0 {
                safe.push(';');
            }
            safe.push_str(key);
            safe.push('=');
            safe.push_str(value);
        }
        safe.into_bytes()
    }

    fn ocr_from_safe_rendition(safe: &[u8]) -> Value {
        let text = String::from_utf8_lossy(safe);
        let mut map = serde_json::Map::new();
        for line in text.lines() {
            if line == "terra-safe-rendition" {
                continue;
            }
            for pair in line.split(';') {
                if let Some((key, value)) = pair.split_once('=')
                    && !key.is_empty()
                    && !value.is_empty()
                {
                    map.insert(key.to_string(), Value::String(value.to_string()));
                }
            }
        }
        Value::Object(map)
    }

    impl DocumentProcessor for MockSandboxProcessor {
        fn process(
            &self,
            request: SandboxRequest,
        ) -> BoxFuture<'_, Result<SandboxOutcome, DocumentProcessorError>> {
            Box::pin(async move {
                match self.mode {
                    MockMode::Unavailable => {
                        return Err(DocumentProcessorError::Unavailable(
                            "mock sandbox unavailable".into(),
                        ));
                    }
                    MockMode::Failed => {
                        return Err(DocumentProcessorError::Failed(
                            "mock sandbox failure".into(),
                        ));
                    }
                    _ => {}
                }
                let mut key = unwrap_document_key_with_master(
                    &self.escrow_key,
                    &request.request_id,
                    &request.escrowed_key,
                )
                .map_err(|_| {
                    DocumentProcessorError::Failed("mock sandbox failed to unwrap key".into())
                })?;
                let aad = format!("{CIPHERTEXT_AAD_PREFIX}{}", request.request_id);
                let opened = open_with_key(&key, &request.ciphertext, aad.as_bytes());
                key.zeroize();
                let plaintext = opened.map_err(|_| {
                    DocumentProcessorError::Failed("mock sandbox failed to decrypt document".into())
                })?;

                let is_malware = self.mode == MockMode::Malware
                    || plaintext
                        .windows(EICAR_TEST_MARKER.len())
                        .any(|window| window == EICAR_TEST_MARKER);
                if is_malware {
                    return Ok(SandboxOutcome {
                        scan_passed: false,
                        scan_engine: "mock-sandbox".into(),
                        threat_code: Some("mock_malware".into()),
                        cdr_applied: false,
                        safe_rendition: None,
                        forensic_mark: None,
                        ocr_extraction: None,
                    });
                }

                let mark = if self.mode == MockMode::BadMark {
                    "terra-forensic:wrong-session".to_string()
                } else {
                    format!("terra-forensic:{}", request.forensic_session)
                };

                if self.mode == MockMode::NoCdr {
                    return Ok(SandboxOutcome {
                        scan_passed: true,
                        scan_engine: "mock-sandbox".into(),
                        threat_code: None,
                        cdr_applied: false,
                        safe_rendition: None,
                        forensic_mark: Some(mark),
                        ocr_extraction: None,
                    });
                }

                let safe = sanitize_demo_rendition(&plaintext);
                let ocr = ocr_from_safe_rendition(&safe);
                Ok(SandboxOutcome {
                    scan_passed: true,
                    scan_engine: "mock-sandbox".into(),
                    threat_code: None,
                    cdr_applied: true,
                    safe_rendition: Some(safe),
                    forensic_mark: Some(mark),
                    ocr_extraction: Some(ocr),
                })
            })
        }
    }
}

/// Normalize a sandbox-provided threat code into a bounded, non-identifying
/// snake_case token suitable for the audit trail.
pub fn normalize_reason_code(raw: Option<&str>, fallback: &'static str) -> String {
    let candidate = raw.unwrap_or(fallback).trim().to_ascii_lowercase();
    let mut out = String::new();
    for ch in candidate.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' {
            out.push(ch);
        } else if !out.ends_with('_') {
            out.push('_');
        }
        if out.len() >= 64 {
            break;
        }
    }
    let trimmed = out.trim_matches('_');
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{MockMode, MockSandboxProcessor};
    use super::*;

    fn policy() -> DocumentIntakePolicy {
        DocumentIntakePolicy::default()
    }

    fn png_bytes(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(&[0, 0, 0, 13]);
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&width.to_be_bytes());
        bytes.extend_from_slice(&height.to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
        // Pad enough that the decode-expansion guard is satisfied for the
        // small test images.
        bytes.resize(64, 0);
        bytes
    }

    fn jpeg_header() -> Vec<u8> {
        // SOI + SOF0 segment declaring 1x1 with enough padding.
        let mut bytes = vec![0xFF, 0xD8];
        bytes.extend_from_slice(&[0xFF, 0xC0, 0x00, 0x0B, 0x08]);
        bytes.extend_from_slice(&1u16.to_be_bytes());
        bytes.extend_from_slice(&1u16.to_be_bytes());
        bytes.extend_from_slice(&[0x01, 0x01, 0x11, 0x00]);
        bytes.resize(64, 0);
        bytes
    }

    fn pdf_bytes(pages: usize) -> Vec<u8> {
        let mut doc = b"%PDF-1.4\n".to_vec();
        for _ in 0..pages {
            doc.extend_from_slice(b"1 0 obj <</Type /Page>> endobj\n");
        }
        doc.extend_from_slice(b"full_name=Ada;birth_date=1990-01-01\n%%EOF\n");
        doc
    }

    #[test]
    fn allowlist_magic_and_limits_are_enforced() {
        // Disallowed type.
        let err = validate_document_upload("text/plain", b"hello", &policy()).unwrap_err();
        assert_eq!(err.code, "content_type_not_allowed");
        // Mismatched magic.
        let err = validate_document_upload("image/png", b"not a png", &policy()).unwrap_err();
        assert_eq!(err.code, "content_type_mismatch");
        // Valid PNG / JPEG / PDF.
        assert_eq!(
            validate_document_upload("image/png", &png_bytes(2, 2), &policy())
                .unwrap()
                .page_count,
            1
        );
        assert!(
            validate_document_upload("image/jpeg; charset=binary", &jpeg_header(), &policy())
                .is_ok()
        );
        let validated = validate_document_upload("application/pdf", &pdf_bytes(2), &policy())
            .expect("valid pdf");
        assert_eq!(validated.page_count, 2);
        assert_eq!(validated.content_type, "application/pdf");

        // Size cap.
        let mut tiny = policy();
        tiny.max_size_bytes = 8;
        let err = validate_document_upload("application/pdf", &pdf_bytes(1), &tiny).unwrap_err();
        assert_eq!(err.code, "document_too_large");

        // Page cap.
        let mut page_policy = policy();
        page_policy.max_pages = 2;
        let err =
            validate_document_upload("application/pdf", &pdf_bytes(3), &page_policy).unwrap_err();
        assert_eq!(err.code, "pdf_page_limit");

        // Malformed PDF without page objects.
        let err =
            validate_document_upload("application/pdf", b"%PDF-1.4\n%%EOF", &policy()).unwrap_err();
        assert_eq!(err.code, "malformed_pdf");
    }

    #[test]
    fn image_dimension_pixel_and_decode_expansion_limits_are_enforced() {
        let mut dim_policy = policy();
        dim_policy.max_image_dimension = 100;
        let err =
            validate_document_upload("image/png", &png_bytes(101, 10), &dim_policy).unwrap_err();
        assert_eq!(err.code, "image_dimension_limit");

        let mut pixel_policy = policy();
        pixel_policy.max_image_pixels = 50;
        let err =
            validate_document_upload("image/png", &png_bytes(10, 10), &pixel_policy).unwrap_err();
        assert_eq!(err.code, "image_pixel_limit");

        // 100x100 = 10,000 px => 40,000 decoded bytes from a 64-byte upload
        // (625x). Ratio cap 100 rejects it even though pixel/dimension caps pass.
        let mut expansion_policy = policy();
        expansion_policy.max_decode_expansion_ratio = 100;
        let err = validate_document_upload("image/png", &png_bytes(100, 100), &expansion_policy)
            .unwrap_err();
        assert_eq!(err.code, "decode_expansion_limit");
    }

    #[test]
    fn document_is_encrypted_and_key_is_wrapped_under_escrow_key() {
        let config = DocumentIntakeConfig::from_master_key([0x42u8; 32]);
        let plaintext = b"%PDF-1.4\nID=secret-document-body\n";
        let sealed = config.seal_document("req-1", plaintext).unwrap();
        assert_ne!(sealed.ciphertext, plaintext);
        assert!(!sealed.ciphertext.windows(8).any(|w| w == b"secret-d"));
        // Wrapped key is ciphertext of the key, not the raw key.
        assert_eq!(sealed.wrapped_key.len(), 1 + NONCE_LEN + 32 + 16);

        // Sandbox boundary can unwrap + open.
        let mut key =
            unwrap_document_key_with_master(&[0x42u8; 32], "req-1", &sealed.wrapped_key).unwrap();
        let aad = format!("{CIPHERTEXT_AAD_PREFIX}req-1");
        assert_eq!(
            open_with_key(&key, &sealed.ciphertext, aad.as_bytes()).unwrap(),
            plaintext
        );
        key.zeroize();

        // Wrong request id / master key / tampered ciphertext fail closed.
        let other_key =
            unwrap_document_key_with_master(&[0x43u8; 32], "req-1", &sealed.wrapped_key);
        assert!(other_key.is_err());
        assert!(
            unwrap_document_key_with_master(&[0x42u8; 32], "req-2", &sealed.wrapped_key).is_err()
        );
        let mut tampered = sealed.ciphertext.clone();
        tampered[20] ^= 0x01;
        let key =
            unwrap_document_key_with_master(&[0x42u8; 32], "req-1", &sealed.wrapped_key).unwrap();
        assert!(open_with_key(&key, &tampered, aad.as_bytes()).is_err());
    }

    #[test]
    fn config_debug_redacts_master_key_and_commitments_are_domain_separated() {
        let config = DocumentIntakeConfig::from_master_key([0xABu8; 32]);
        let debug = format!("{config:?}");
        assert!(!debug.contains("abababab"));
        assert!(debug.contains("redacted"));

        let commitment = config.commitment("document", b"id-doc");
        assert_eq!(commitment, config.commitment("document", b"id-doc"));
        assert_ne!(commitment, config.commitment("ocr", b"id-doc"));
        assert_ne!(commitment, config.commitment("document", b"other-doc"));

        let actor = config.actor_commitment("wallet-a");
        assert_ne!(actor, "wallet-a");
        assert_ne!(actor, config.actor_commitment("wallet-b"));
        assert_eq!(actor, config.actor_commitment("wallet-a"));

        // Key derivation is deterministic across configs with the same key.
        let same = DocumentIntakeConfig::from_master_key([0xABu8; 32]);
        assert_eq!(same.commitment("document", b"id-doc"), commitment);
    }

    #[tokio::test]
    async fn unavailable_processor_fails_closed() {
        let err = UnavailableDocumentProcessor
            .process(SandboxRequest {
                request_id: "r".into(),
                content_type: "application/pdf".into(),
                page_count: 1,
                forensic_session: "s".into(),
                ciphertext: vec![],
                escrowed_key: vec![],
            })
            .await
            .unwrap_err();
        assert!(matches!(err, DocumentProcessorError::Unavailable(_)));
    }

    #[tokio::test]
    async fn mock_sandbox_detects_malware_and_extracts_ocr_after_cdr() {
        let config = DocumentIntakeConfig::from_master_key([0x11u8; 32]);
        let clean = config.seal_document("req-clean", &pdf_bytes(1)).unwrap();
        let mock = MockSandboxProcessor::new([0x11u8; 32], MockMode::Clean);
        let outcome = mock
            .process(SandboxRequest {
                request_id: "req-clean".into(),
                content_type: "application/pdf".into(),
                page_count: 1,
                forensic_session: "sess-1".into(),
                ciphertext: clean.ciphertext,
                escrowed_key: clean.wrapped_key,
            })
            .await
            .unwrap();
        assert!(outcome.scan_passed);
        assert!(outcome.cdr_applied);
        let safe = outcome.safe_rendition.expect("safe rendition");
        assert!(String::from_utf8_lossy(&safe).starts_with("terra-safe-rendition"));
        assert_eq!(
            outcome
                .ocr_extraction
                .as_ref()
                .and_then(|v| v.get("full_name"))
                .and_then(Value::as_str),
            Some("Ada")
        );
        assert_eq!(
            outcome.forensic_mark.as_deref(),
            Some("terra-forensic:sess-1")
        );

        // EICAR marker is rejected by the mock scan.
        let malicious = config.seal_document("req-bad", EICAR_TEST_MARKER).unwrap();
        let bad_outcome = mock
            .process(SandboxRequest {
                request_id: "req-bad".into(),
                content_type: "application/pdf".into(),
                page_count: 1,
                forensic_session: "sess-2".into(),
                ciphertext: malicious.ciphertext,
                escrowed_key: malicious.wrapped_key,
            })
            .await
            .unwrap();
        assert!(!bad_outcome.scan_passed);
        assert_eq!(bad_outcome.threat_code.as_deref(), Some("mock_malware"));
    }

    #[test]
    fn reason_codes_are_bounded_and_non_identifying() {
        assert_eq!(
            normalize_reason_code(Some("Test Malware!!"), "fallback"),
            "test_malware"
        );
        assert_eq!(normalize_reason_code(Some("!!!"), "fallback"), "fallback");
        assert_eq!(normalize_reason_code(None, "scan_failed"), "scan_failed");
        let long = "a".repeat(200);
        assert_eq!(normalize_reason_code(Some(&long), "fallback").len(), 64);
    }
}
