//! Multi-party Groth16 ceremony tool for `terra-zk-membership`.
//!
//! Subcommands:
//!   ceremony init       --dir <dir> --label <name>
//!   ceremony contribute --dir <dir> --label <name>
//!   ceremony verify     --dir <dir>
//!   ceremony finalize   --dir <dir>
//!
//! Trust model: `init` runs `Groth16::setup` over `MembershipCircuit` as the
//! genesis ceremony state. Every subsequent `contribute` call multiplies the
//! Groth16 `delta` trapdoor by a fresh random scalar sampled from OS entropy
//! and divides the delta-dependent proving queries accordingly (certified
//! Groth16 update). The transcript chains each step with SHA-256 over the
//! previous transcript hash plus the serialized key hashes, so every
//! contribution is publicly verifiable and tamper-evident.
//!
//! Trust boundary: `init` is a single-party arkworks `Groth16::setup`; the
//! coordinator knows alpha/beta/gamma/t/initial delta. Chained delta
//! contributions protect delta, but a production ceremony still requires a
//! full distributed phase-2 setup (or constraint-equivalent circom port),
//! independent contributors on isolated machines, destroyed entropy, a
//! published transcript, and pinning the final `verification_key_hash`
//! on-chain. An external audit is recommended (advisory, never a coding gate).

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use ark_bn254::Bn254;
use ark_groth16::{Groth16, ProvingKey, VerifyingKey};
use ark_snark::CircuitSpecificSetupSNARK;
use ark_std::rand::{SeedableRng, rngs::StdRng};
use sha2::{Digest, Sha256};
use terra_zk_membership::frame::serialize_verification_key;
use terra_zk_membership::{
    MembershipCircuit, load_proving_key, load_verifying_key, rerandomize_delta,
    sample_ceremony_scalar, save_proving_key, save_verifying_key,
};

const TRANSCRIPT_FILE: &str = "transcript.json";
const PK_FILE: &str = "membership.pk";
const VK_FILE: &str = "membership.vk";

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct CeremonyEntry {
    index: usize,
    label: String,
    kind: String,
    timestamp_unix: u64,
    prev_hash: String,
    pk_sha256: String,
    vk_sha256: String,
    vk_frame_hash: String,
    contribution_commitment: Option<String>,
    transcript_hash: String,
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct CeremonyTranscript {
    version: u8,
    circuit: String,
    curve: String,
    entries: Vec<CeremonyEntry>,
    current_hash: String,
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn key_bytes<T: ark_serialize::CanonicalSerialize>(value: &T) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    value
        .serialize_compressed(&mut out)
        .map_err(|e| format!("serializing key: {e}"))?;
    Ok(out)
}

fn vk_frame_hash(vk: &VerifyingKey<Bn254>) -> Result<String, String> {
    let frame = serialize_verification_key(vk)
        .map_err(|e| format!("serializing verification key frame: {e}"))?;
    Ok(sha256_hex(&frame))
}

fn entry_hash(entry: &CeremonyEntry) -> String {
    let mut hasher = Sha256::new();
    hasher.update(entry.prev_hash.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.label.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.kind.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.timestamp_unix.to_le_bytes());
    hasher.update(b"\0");
    hasher.update(entry.pk_sha256.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.vk_sha256.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.vk_frame_hash.as_bytes());
    hasher.update(b"\0");
    hasher.update(entry.contribution_commitment.as_deref().unwrap_or(""));
    hex::encode(hasher.finalize())
}

fn now_unix() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|e| format!("system clock error: {e}"))
}

fn load_transcript(dir: &Path) -> Result<CeremonyTranscript, String> {
    let path = dir.join(TRANSCRIPT_FILE);
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("reading transcript {}: {e}", path.display()))?;
    serde_json::from_str(&raw).map_err(|e| format!("parsing transcript: {e}"))
}

fn write_transcript(dir: &Path, transcript: &CeremonyTranscript) -> Result<(), String> {
    let path = dir.join(TRANSCRIPT_FILE);
    let json = serde_json::to_string_pretty(transcript)
        .map_err(|e| format!("serializing transcript: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("writing transcript: {e}"))
}

fn run_init(dir: &Path, label: &str) -> Result<(), String> {
    if dir.exists()
        && dir
            .read_dir()
            .map(|mut i| i.next().is_some())
            .unwrap_or(false)
    {
        return Err(format!(
            "ceremony directory {} is not empty; refusing to overwrite",
            dir.display()
        ));
    }
    fs::create_dir_all(dir).map_err(|e| format!("creating ceremony directory: {e}"))?;

    let pair = Groth16::<Bn254>::setup(MembershipCircuit::blank(), &mut StdRng::from_entropy())
        .map_err(|e| format!("Groth16 setup failed: {e}"))?;
    let pk: ProvingKey<Bn254> = pair.0;
    let vk: VerifyingKey<Bn254> = pair.1;
    save_proving_key(&dir.join(PK_FILE), &pk).map_err(|e| e.to_string())?;
    save_verifying_key(&dir.join(VK_FILE), &vk).map_err(|e| e.to_string())?;

    let pk_hash = sha256_hex(&key_bytes(&pk)?);
    let vk_hash = sha256_hex(&key_bytes(&vk)?);
    let frame_hash = vk_frame_hash(&vk)?;
    let mut entry = CeremonyEntry {
        index: 0,
        label: label.to_string(),
        kind: "genesis".to_string(),
        timestamp_unix: now_unix()?,
        prev_hash: "0".repeat(64),
        pk_sha256: pk_hash,
        vk_sha256: vk_hash,
        vk_frame_hash: frame_hash,
        contribution_commitment: None,
        transcript_hash: String::new(),
    };
    entry.transcript_hash = entry_hash(&entry);
    let transcript = CeremonyTranscript {
        version: 1,
        circuit: "terra-zk-membership::MembershipCircuit".to_string(),
        curve: "BN254".to_string(),
        current_hash: entry.transcript_hash.clone(),
        entries: vec![entry],
    };
    write_transcript(dir, &transcript)?;
    println!("WARNING: genesis ran single-party Groth16::setup; destroy coordinator entropy now.");
    println!("genesis ceremony state written to {}", dir.display());
    println!("transcript_hash = {}", transcript.current_hash);
    println!("vk_frame_hash   = {}", transcript.entries[0].vk_frame_hash);
    Ok(())
}

fn run_contribute(dir: &Path, label: &str) -> Result<(), String> {
    let mut transcript = load_transcript(dir)?;
    let mut pk = load_proving_key(&dir.join(PK_FILE)).map_err(|e| e.to_string())?;
    let mut vk = load_verifying_key(&dir.join(VK_FILE)).map_err(|e| e.to_string())?;
    if key_bytes(&pk.vk)? != key_bytes(&vk)? {
        return Err("proving key and verifying key do not belong to the same setup".into());
    }

    let scalar = sample_ceremony_scalar();
    let delta_before = key_bytes(&vk.delta_g2)?;
    rerandomize_delta(&mut pk, &mut vk, scalar).map_err(|e| e.to_string())?;
    if key_bytes(&vk.delta_g2)? == delta_before {
        return Err("delta contribution did not change the verifying key".into());
    }
    save_proving_key(&dir.join(PK_FILE), &pk).map_err(|e| e.to_string())?;
    save_verifying_key(&dir.join(VK_FILE), &vk).map_err(|e| e.to_string())?;

    let pk_hash = sha256_hex(&key_bytes(&pk)?);
    let vk_hash = sha256_hex(&key_bytes(&vk)?);
    let frame_hash = vk_frame_hash(&vk)?;
    let commitment = sha256_hex(&key_bytes(&vk.delta_g2)?);
    let mut entry = CeremonyEntry {
        index: transcript.entries.len(),
        label: label.to_string(),
        kind: "delta-contribution".to_string(),
        timestamp_unix: now_unix()?,
        prev_hash: transcript.current_hash.clone(),
        pk_sha256: pk_hash,
        vk_sha256: vk_hash,
        vk_frame_hash: frame_hash,
        contribution_commitment: Some(commitment),
        transcript_hash: String::new(),
    };
    entry.transcript_hash = entry_hash(&entry);
    transcript.current_hash = entry.transcript_hash.clone();
    transcript.entries.push(entry);
    write_transcript(dir, &transcript)?;

    println!(
        "contribution #{} recorded for {}",
        transcript.entries.len() - 1,
        label
    );
    println!("transcript_hash = {}", transcript.current_hash);
    println!(
        "vk_frame_hash   = {}",
        transcript.entries.last().unwrap().vk_frame_hash
    );
    Ok(())
}

fn verify_transcript(dir: &Path) -> Result<CeremonyTranscript, String> {
    let transcript = load_transcript(dir)?;
    if transcript.entries.is_empty() {
        return Err("transcript has no entries".into());
    }
    let mut expected_prev = "0".repeat(64);
    for (i, entry) in transcript.entries.iter().enumerate() {
        if entry.index != i {
            return Err(format!(
                "entry {i} has non-sequential index {}",
                entry.index
            ));
        }
        if entry.prev_hash != expected_prev {
            return Err(format!("entry {i} prev_hash does not chain to prior entry"));
        }
        if entry.transcript_hash != entry_hash(entry) {
            return Err(format!("entry {i} transcript_hash does not match contents"));
        }
        expected_prev = entry.transcript_hash.clone();
    }
    if transcript.current_hash != expected_prev {
        return Err("transcript current_hash does not match last entry".into());
    }
    let pk = load_proving_key(&dir.join(PK_FILE)).map_err(|e| e.to_string())?;
    let vk = load_verifying_key(&dir.join(VK_FILE)).map_err(|e| e.to_string())?;
    if key_bytes(&pk.vk)? != key_bytes(&vk)? {
        return Err("proving key and verifying key are inconsistent".into());
    }
    let last = transcript.entries.last().unwrap();
    if sha256_hex(&key_bytes(&pk)?) != last.pk_sha256 {
        return Err("final proving key does not match transcript".into());
    }
    if sha256_hex(&key_bytes(&vk)?) != last.vk_sha256 {
        return Err("final verifying key does not match transcript".into());
    }
    if vk_frame_hash(&vk)? != last.vk_frame_hash {
        return Err("final verifying key frame hash does not match transcript".into());
    }
    Ok(transcript)
}

fn run_verify(dir: &Path) -> Result<(), String> {
    let transcript = verify_transcript(dir)?;
    let vk = load_verifying_key(&dir.join(VK_FILE)).map_err(|e| e.to_string())?;
    let frame = serialize_verification_key(&vk)
        .map_err(|e| format!("serializing verification key frame: {e}"))?;
    let frame_hash = sha256_hex(&frame);
    println!("ceremony transcript verified");
    println!("participants = {}", transcript.entries.len());
    println!("verification_key_hash = {frame_hash}");
    println!("verification_key_frame = {}", hex::encode(frame));
    Ok(())
}

fn run_finalize(dir: &Path) -> Result<(), String> {
    let transcript = verify_transcript(dir)?;
    let vk = load_verifying_key(&dir.join(VK_FILE)).map_err(|e| e.to_string())?;
    let frame = serialize_verification_key(&vk)
        .map_err(|e| format!("serializing verification key frame: {e}"))?;
    let frame_hash = sha256_hex(&frame);
    fs::write(
        dir.join("verification_key_hash.txt"),
        format!("{frame_hash}\n"),
    )
    .map_err(|e| format!("writing vk hash: {e}"))?;
    fs::write(dir.join("verification_key_frame.hex"), hex::encode(frame))
        .map_err(|e| format!("writing vk frame: {e}"))?;
    let summary = serde_json::json!({
        "verification_key_hash": frame_hash,
        "verification_key_frame": hex::encode(frame),
        "proving_key_path": dir.join(PK_FILE).display().to_string(),
        "verifying_key_path": dir.join(VK_FILE).display().to_string(),
        "participants": transcript.entries.iter().map(|e| e.label.clone()).collect::<Vec<_>>(),
        "transcript_hash": transcript.current_hash,
    });
    fs::write(
        dir.join("ceremony_summary.json"),
        serde_json::to_string_pretty(&summary).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("writing ceremony summary: {e}"))?;
    println!(
        "{}",
        serde_json::to_string_pretty(&summary).map_err(|e| e.to_string())?
    );
    println!();
    println!("Pin on-chain: update_verification_key_hash({frame_hash})");
    Ok(())
}

fn parse_dir_and_label(
    args: &mut impl Iterator<Item = std::ffi::OsString>,
) -> Result<(PathBuf, Option<String>), String> {
    let mut dir: Option<PathBuf> = None;
    let mut label: Option<String> = None;
    while let Some(arg) = args.next() {
        match arg.to_str() {
            Some("--dir") => {
                dir = Some(PathBuf::from(args.next().ok_or("--dir requires a path")?));
            }
            Some("--label") => {
                label = Some(
                    args.next()
                        .ok_or("--label requires a value")?
                        .to_string_lossy()
                        .into_owned(),
                );
            }
            Some(other) => return Err(format!("unexpected argument: {other}")),
            None => return Err("arguments must be valid UTF-8".into()),
        }
    }
    let dir = dir.ok_or("--dir <directory> is required")?;
    Ok((dir, label))
}

fn main() {
    if let Err(error) = run() {
        eprintln!("ceremony error: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut args = std::env::args_os().skip(1);
    let command = args
        .next()
        .ok_or("usage: ceremony <init|contribute|verify|finalize> --dir <dir> [--label <name>]")?
        .to_string_lossy()
        .into_owned();
    let (dir, label) = parse_dir_and_label(&mut args)?;
    match command.as_str() {
        "init" => run_init(&dir, label.as_deref().unwrap_or("coordinator")),
        "contribute" => run_contribute(&dir, label.as_deref().unwrap_or("contributor")),
        "verify" => run_verify(&dir),
        "finalize" => run_finalize(&dir),
        other => Err(format!(
            "unknown ceremony command '{other}' (expected init|contribute|verify|finalize)"
        )),
    }
}
