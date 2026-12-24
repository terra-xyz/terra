use anchor_lang::prelude::*;

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

#[event]
pub struct IdentityBound {
    pub identity: Pubkey,
    pub identity_hash: [u8; 32],
    pub primary_admin: Pubkey,
    pub recovery: Pubkey,
}

#[event]
pub struct IdentityWalletAdded {
    pub identity: Pubkey,
    pub wallet: Pubkey,
    pub role: u8,
    pub expires_at: i64,
    pub added_by: Pubkey,
}

#[event]
pub struct IdentityWalletRevoked {
    pub identity: Pubkey,
    pub wallet: Pubkey,
    pub revoked_by: Pubkey,
    pub revoked_at: i64,
}

#[event]
pub struct SuccessionRequested {
    pub identity: Pubkey,
    pub successor: Pubkey,
    pub kind: u8,
    pub grace_secs: i64,
    pub required: u8,
    pub count: u8,
    pub effective_at: i64,
}

#[event]
pub struct SuccessionEndorsed {
    pub identity: Pubkey,
    pub successor: Pubkey,
    pub validator: Pubkey,
    pub validations_count: u8,
    pub required: u8,
}

#[event]
pub struct SuccessionCancelled {
    pub identity: Pubkey,
    pub successor: Pubkey,
    pub kind: u8,
}

#[event]
pub struct SuccessionClaimed {
    pub identity: Pubkey,
    pub from: Pubkey,
    pub to: Pubkey,
    pub kind: u8,
}

#[event]
pub struct CourtGuardianshipRequested {
    pub identity: Pubkey,
    pub successor: Pubkey,
    pub grace_secs: i64,
    pub required: u8,
    pub count: u8,
    pub effective_at: i64,
    pub case_hash: [u8; 32],
    pub scope_notes: String,
}

#[event]
pub struct GuardianshipRevocationRequested {
    pub identity: Pubkey,
    pub previous_guardian: Pubkey,
    pub new_admin: Pubkey,
    pub requested_by: Pubkey,
    pub revoke_after: i64,
    pub block_time: i64,
}

#[event]
pub struct GuardianshipRevoked {
    pub identity: Pubkey,
    pub previous_guardian: Pubkey,
    pub new_admin: Pubkey,
    pub revoked_by: Pubkey,
    pub block_time: i64,
}

#[event]
pub struct InstitutionalIdentityCreated {
    pub institutional_identity: Pubkey,
    pub name: String,
    pub authority_wallet: Pubkey,
    pub required_signatures: u8,
}

#[event]
pub struct InstitutionalMemberAdded {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub added_by: Pubkey,
}

#[event]
pub struct InstitutionalMemberRemoved {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub removed_by: Pubkey,
}

#[event]
pub struct InstitutionalSigned {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub action_hash: [u8; 32],
    pub signatures_count: u8,
    pub required: u8,
}

#[event]
pub struct InstitutionalThresholdUpdated {
    pub institutional_identity: Pubkey,
    pub previous: u8,
    pub required_signatures: u8,
    pub updated_by: Pubkey,
}

#[event]
pub struct InstitutionalIdentitySuspended {
    pub institutional_identity: Pubkey,
    pub suspended_by: Pubkey,
}

#[event]
pub struct InstitutionalIdentityRevoked {
    pub institutional_identity: Pubkey,
    pub revoked_by: Pubkey,
}

#[event]
pub struct MemberPqKeyRegistered {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub algorithm_id: u8,
    pub key_hash: [u8; 32],
    pub key_version: u64,
}

#[event]
pub struct MemberPqKeyRotationRequested {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub rotation: Pubkey,
    pub previous_key_hash: [u8; 32],
    pub new_key_hash: [u8; 32],
    pub previous_key_version: u64,
    pub new_key_version: u64,
    pub algorithm_id: u8,
    pub reason_code: u8,
    pub requested_by: Pubkey,
    pub requested_at: i64,
    pub effective_at: i64,
}

#[event]
pub struct MemberPqKeyRotationConsented {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub rotation: Pubkey,
    pub new_key_hash: [u8; 32],
    pub consent_digest: [u8; 32],
    pub consented_by: Pubkey,
    pub consented_at: i64,
}

#[event]
pub struct MemberPqKeyRotationActivated {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub rotation: Pubkey,
    pub previous_key_hash: [u8; 32],
    pub new_key_hash: [u8; 32],
    pub key_version: u64,
    pub requested_by: Pubkey,
    pub consent_digest: [u8; 32],
    pub applied_by: Pubkey,
    pub applied_at: i64,
}

#[event]
pub struct MemberPqKeyRotationCancelled {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub rotation: Pubkey,
    pub new_key_hash: [u8; 32],
    pub cancelled_by: Pubkey,
    pub cancelled_at: i64,
}

#[event]
pub struct MemberPqKeySuspended {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub reason_code: u8,
    pub suspended_by: Pubkey,
    pub suspended_at: i64,
}

#[event]
pub struct MemberPqKeyReinstated {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub reinstated_by: Pubkey,
    pub reinstated_at: i64,
}

#[event]
pub struct MemberPqKeyRotated {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub rotated_by: Pubkey,
    pub key_version: u64,
}

#[event]
pub struct PqRotationRequested {
    pub identity: Pubkey,
    pub new_root: [u8; 32],
    pub new_epoch: u64,
    pub effective_at: i64,
    pub requested_by: Pubkey,
}

#[event]
pub struct PqRotationApplied {
    pub identity: Pubkey,
    pub keyset_root: [u8; 32],
    pub keyset_epoch: u64,
    pub applied_by: Pubkey,
}

#[event]
pub struct PqRotationCancelled {
    pub identity: Pubkey,
    pub cancelled_by: Pubkey,
}

#[event]
pub struct PersonhoodRegistryInitialized {
    pub registry: Pubkey,
    pub admin: Pubkey,
}

#[event]
pub struct PersonhoodAdminTransferred {
    pub registry: Pubkey,
    pub previous_admin: Pubkey,
    pub new_admin: Pubkey,
}

#[event]
pub struct PersonhoodIssuerRegistered {
    pub issuer_account: Pubkey,
    pub issuer: Pubkey,
    pub name: String,
    pub jurisdiction: [u8; 2],
}

#[event]
pub struct PersonhoodIssuerStatusChanged {
    pub issuer_account: Pubkey,
    pub issuer: Pubkey,
    pub status: u8,
    pub changed_by: Pubkey,
}

#[event]
pub struct PersonhoodAttested {
    pub attestation: Pubkey,
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub domain: [u8; 32],
    pub scope: [u8; 32],
    pub credential_hash: [u8; 32],
    pub expires_at: i64,
}

#[event]
pub struct PersonhoodAttestationRenewed {
    pub attestation: Pubkey,
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub domain: [u8; 32],
    pub scope: [u8; 32],
    pub credential_hash: [u8; 32],
    pub expires_at: i64,
}

#[event]
pub struct PersonhoodAttestationRevoked {
    pub attestation: Pubkey,
    pub identity: Pubkey,
    pub revoked_by: Pubkey,
    pub revoked_at: i64,
}

#[event]
pub struct PersonhoodAdminTransferRequested {
    pub transfer: Pubkey,
    pub previous_admin: Pubkey,
    pub new_admin: Pubkey,
    pub effective_at: i64,
}

#[event]
pub struct PersonhoodAdminTransferCancelled {
    pub transfer: Pubkey,
    pub admin: Pubkey,
}

#[event]
pub struct PersonhoodParametersUpdated {
    pub parameters: Pubkey,
    pub max_introductions_per_epoch: u16,
    pub max_endorsements_per_epoch: u16,
    pub max_verifications_per_epoch: u16,
    pub max_relationship_age_secs: i64,
    pub default_relationship_expiry_secs: i64,
    pub updated_by: Pubkey,
}

#[event]
pub struct RelationshipIntroduced {
    pub edge: Pubkey,
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    pub scope: [u8; 32],
    pub expires_at: i64,
}

#[event]
pub struct IntroductionRejected {
    pub edge: Pubkey,
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    pub rejected_by: Pubkey,
    pub rejected_at: i64,
}

#[event]
pub struct ClaimEndorsed {
    pub edge: Pubkey,
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    pub claim: Pubkey,
    pub scope: [u8; 32],
    pub expires_at: i64,
}

#[event]
pub struct ClaimVerificationRecorded {
    pub edge: Pubkey,
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    pub claim: Pubkey,
    pub evidence_manifest: Pubkey,
    pub scope: [u8; 32],
    pub expires_at: i64,
}

#[event]
pub struct RelationshipRevoked {
    pub edge: Pubkey,
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    pub action: u8,
    pub revoked_by: Pubkey,
    pub revoked_at: i64,
}

#[event]
pub struct PrivateAgreementCreated {
    pub agreement: Pubkey,
    pub party_a: Pubkey,
    pub party_b: Pubkey,
    pub agreement_hash: [u8; 32],
    pub created_at: i64,
}

#[event]
pub struct PrivateAgreementAccepted {
    pub agreement: Pubkey,
    pub party_a: Pubkey,
    pub party_b: Pubkey,
    pub accepted_at: i64,
}

#[event]
pub struct PrivateAgreementRevoked {
    pub agreement: Pubkey,
    pub party_a: Pubkey,
    pub party_b: Pubkey,
    pub revoked_by: Pubkey,
    pub revoked_at: i64,
}

#[event]
pub struct PrivateAgreementExecuted {
    pub agreement: Pubkey,
    pub party_a: Pubkey,
    pub party_b: Pubkey,
    pub executed_at: i64,
}
