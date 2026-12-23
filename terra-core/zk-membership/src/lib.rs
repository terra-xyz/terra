//! Development and protocol implementation for private land-membership proofs.
//!
//! Production use requires independently generated and audited Groth16 setup
//! artifacts. The API's development prover is explicitly loopback-only.
//!
//! Production ceremony: use `scripts/zk-ceremony.sh` (snarkjs + zkpick.com +
//! drand beacon) to produce a multi-party zkey, then load it here with
//! `load_zkey` (ark-circom read_zkey -> CircomReduction) and prove with
//! `prove_with_zkey` (Groth16::<Bn254, CircomReduction>::prove).

pub mod circuit;
pub mod frame;
pub mod merkle;
pub mod statement;

pub use ark_bn254::Fr;
pub use ark_groth16::{ProvingKey, VerifyingKey};
pub use circuit::MembershipCircuit;
pub use frame::{Frame, TG16_FRAME_LEN, TG16_PROOF_LEN, TG16_VK_LEN, decode_frame, encode_frame};
pub use merkle::TREE_DEPTH;
pub use merkle::{
    MerklePath, compute_root, derive_nullifier, field_from_be, field_to_be, poseidon_hash_pair,
};
pub use statement::{
    OWNERSHIP_PROOF_DOMAIN, OWNERSHIP_STATEMENT_LEN, canonical_ownership_statement,
};

use ark_bn254::Bn254;
use ark_circom::circom::CircomReduction;
use ark_circom::read_zkey;
use ark_ec::{AffineRepr, CurveGroup};
use ark_ff::{Field, UniformRand, Zero};
use ark_groth16::Groth16;
use ark_relations::r1cs::ConstraintMatrices;
use ark_serialize::{CanonicalDeserialize, CanonicalSerialize};
use ark_snark::{CircuitSpecificSetupSNARK, SNARK};
use ark_std::rand::SeedableRng;
use ark_std::rand::rngs::StdRng;
use std::fs::File;
use std::path::Path;

/// Load a snarkjs-produced Groth16 zkey via ark-circom's `read_zkey`.
///
/// Returns the Arkworks `ProvingKey<Bn254>` and the constraint matrices.
/// The proving key is interoperable with the on-chain verifier
/// (`verify_ownership_proof` in terra_registry): same BN254 curve, same
/// pairing equation, same 576-byte VK frame.
pub fn load_zkey(
    path: &Path,
) -> Result<(ProvingKey<Bn254>, ConstraintMatrices<Fr>), Box<dyn std::error::Error + Send + Sync>> {
    let mut file = File::open(path)?;
    Ok(read_zkey(&mut file)?)
}

/// Generate a Groth16 proof using a ceremony-produced zkey loaded via
/// ark-circom's `read_zkey` + `Groth16::<Bn254, CircomReduction>::prove`.
///
/// The proof is compatible with the on-chain verifier
/// (`verify_ownership_proof` in terra_registry) because both use BN254 and
/// the same pairing equation.
pub fn prove_with_zkey(
    proving_key: &ProvingKey<Bn254>,
    witness: MembershipWitness,
) -> Result<ark_groth16::Proof<Bn254>, Box<dyn std::error::Error + Send + Sync>> {
    let circuit = witness.into_circuit();
    let mut rng = StdRng::from_entropy();
    Ok(Groth16::<Bn254, CircomReduction>::prove(
        proving_key,
        circuit,
        &mut rng,
    )?)
}

/// Verify a Groth16 proof against a verifying key and statement.
pub fn verify(
    verifying_key: &VerifyingKey<Bn254>,
    statement: &[u8],
    proof: &ark_groth16::Proof<Bn254>,
) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    use ark_ff::PrimeField;
    use sha2::{Digest, Sha256};

    let digest = Sha256::digest(statement);
    let mut public_input_bytes = [0u8; 32];
    public_input_bytes[1..].copy_from_slice(&digest[..31]);
    let public_input = Fr::from_be_bytes_mod_order(&public_input_bytes);
    Ok(ark_groth16::Groth16::<Bn254>::verify(
        verifying_key,
        &[public_input],
        proof,
    )?)
}

/// Legacy: run a local, development-only Groth16 setup. These keys must never
/// be represented as audited or production ceremony artifacts.
pub fn generate_development_setup(
    proving_key_path: &Path,
    verifying_key_path: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let circuit = MembershipCircuit::blank();
    let (proving_key, verifying_key) =
        ark_groth16::Groth16::<Bn254>::setup(circuit, &mut StdRng::from_entropy())?;

    let mut pk_bytes = Vec::new();
    proving_key.serialize_compressed(&mut pk_bytes)?;
    std::fs::write(proving_key_path, pk_bytes)?;

    let mut vk_bytes = Vec::new();
    verifying_key.serialize_compressed(&mut vk_bytes)?;
    std::fs::write(verifying_key_path, vk_bytes)?;
    Ok(())
}

/// Legacy: load an ark-groth16 proving key from a file.
pub fn load_proving_key(
    path: &Path,
) -> Result<ProvingKey<Bn254>, Box<dyn std::error::Error + Send + Sync>> {
    Ok(ProvingKey::deserialize_compressed(
        std::fs::read(path)?.as_slice(),
    )?)
}

/// Legacy: load an ark-groth16 verifying key from a file.
pub fn load_verifying_key(
    path: &Path,
) -> Result<VerifyingKey<Bn254>, Box<dyn std::error::Error + Send + Sync>> {
    Ok(VerifyingKey::deserialize_compressed(
        std::fs::read(path)?.as_slice(),
    )?)
}

/// Legacy: prove with an ark-groth16 proving key (dev-only).
pub fn prove(
    proving_key: &ProvingKey<Bn254>,
    witness: MembershipWitness,
) -> Result<ark_groth16::Proof<Bn254>, Box<dyn std::error::Error + Send + Sync>> {
    Ok(ark_groth16::Groth16::<Bn254>::prove(
        proving_key,
        witness.into_circuit(),
        &mut StdRng::from_entropy(),
    )?)
}

/// Serialize a proving key to a file (canonical compressed form).
pub fn save_proving_key(
    path: &Path,
    proving_key: &ProvingKey<Bn254>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut bytes = Vec::new();
    proving_key.serialize_compressed(&mut bytes)?;
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Serialize a verifying key to a file (canonical compressed form).
pub fn save_verifying_key(
    path: &Path,
    verifying_key: &VerifyingKey<Bn254>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut bytes = Vec::new();
    verifying_key.serialize_compressed(&mut bytes)?;
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Rerandomize the Groth16 `delta` parameter by multiplying it by a fresh
/// nonzero scalar `s` (Groth16 phase-2 update).
///
/// The update scales `vk.delta_g2` and `pk.delta_g1` by `s` and divides every
/// delta-dependent proving query (`h_query`, `l_query`) by `s`, leaving the
/// rest of the CRS (alpha, beta, gamma, QAP point) unchanged. Existing proofs
/// remain mathematically related but only verify under the old verifying key;
/// new proofs generated with the updated proving key verify under the updated
/// verifying key. This is the primitive used by the multi-party ceremony
/// tool (`ceremony contribute`) to chain independent contributions.
pub fn rerandomize_delta(
    proving_key: &mut ProvingKey<Bn254>,
    verifying_key: &mut VerifyingKey<Bn254>,
    scalar: Fr,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    if scalar.is_zero() {
        return Err("delta contribution scalar must be nonzero".into());
    }
    let inverse = scalar
        .inverse()
        .ok_or("delta contribution scalar has no inverse")?;
    verifying_key.delta_g2 = (verifying_key.delta_g2.into_group() * scalar).into_affine();
    proving_key.delta_g1 = (proving_key.delta_g1.into_group() * scalar).into_affine();
    for point in &mut proving_key.h_query {
        *point = ((*point).into_group() * inverse).into_affine();
    }
    for point in &mut proving_key.l_query {
        *point = ((*point).into_group() * inverse).into_affine();
    }
    proving_key.vk = verifying_key.clone();
    Ok(())
}

/// Sample a fresh nonzero random scalar from OS entropy for a ceremony
/// contribution.
pub fn sample_ceremony_scalar() -> Fr {
    let mut rng = StdRng::from_entropy();
    loop {
        let scalar = Fr::rand(&mut rng);
        if !scalar.is_zero() {
            return scalar;
        }
    }
}

#[derive(Clone)]
pub struct MembershipWitness {
    pub statement: Vec<u8>,
    pub secret: Fr,
    pub path: MerklePath,
}

impl MembershipWitness {
    pub fn into_circuit(self) -> MembershipCircuit {
        MembershipCircuit::new(Some(self.statement), Some(self.secret), Some(self.path))
    }
}

#[cfg(test)]
mod ceremony_tests {
    use super::*;
    use ark_bn254::Fr;
    use ark_ff::UniformRand;
    use ark_groth16::Groth16;
    use ark_r1cs_std::alloc::AllocVar;
    use ark_r1cs_std::eq::EqGadget;
    use ark_r1cs_std::fields::FieldVar;
    use ark_r1cs_std::fields::fp::FpVar;
    use ark_relations::r1cs::{ConstraintSynthesizer, ConstraintSystemRef, SynthesisError};
    use ark_snark::{CircuitSpecificSetupSNARK, SNARK};
    use ark_std::rand::{SeedableRng, rngs::StdRng};

    #[derive(Clone)]
    struct SquareCircuit {
        x: Option<Fr>,
        public: Option<Fr>,
    }

    impl ConstraintSynthesizer<Fr> for SquareCircuit {
        fn generate_constraints(self, cs: ConstraintSystemRef<Fr>) -> Result<(), SynthesisError> {
            let x = FpVar::new_witness(cs.clone(), || {
                self.x.ok_or(SynthesisError::AssignmentMissing)
            })?;
            let public = FpVar::new_input(cs.clone(), || {
                self.public.ok_or(SynthesisError::AssignmentMissing)
            })?;
            let square = x.square()?;
            square.enforce_equal(&public)?;
            Ok(())
        }
    }

    #[test]
    fn delta_rerandomization_keeps_crs_provable_and_verifiable() {
        let mut rng = StdRng::from_seed([42u8; 32]);
        let (mut pk, mut vk) = Groth16::<Bn254>::setup(
            SquareCircuit {
                x: None,
                public: None,
            },
            &mut rng,
        )
        .unwrap();
        let secret = Fr::rand(&mut rng);
        let public = secret * secret;
        let circuit = SquareCircuit {
            x: Some(secret),
            public: Some(public),
        };
        let proof_before = Groth16::<Bn254>::prove(&pk, circuit.clone(), &mut rng).unwrap();
        assert!(Groth16::<Bn254>::verify(&vk, &[public], &proof_before).unwrap());

        let scalar = sample_ceremony_scalar();
        rerandomize_delta(&mut pk, &mut vk, scalar).unwrap();
        let proof_after = Groth16::<Bn254>::prove(&pk, circuit, &mut rng).unwrap();
        assert!(Groth16::<Bn254>::verify(&vk, &[public], &proof_after).unwrap());
        // A proof made for the old delta no longer verifies under the new VK.
        assert!(!Groth16::<Bn254>::verify(&vk, &[public], &proof_before).unwrap_or(false));
    }
}
