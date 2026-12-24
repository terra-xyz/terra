use anchor_lang::prelude::*;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

#[error_code]
pub enum IdentityError {
    #[msg("Identity hash is required")]
    EmptyIdentityHash,
    #[msg("Recovery wallet is required")]
    EmptyRecovery,
    #[msg("Successor wallet is required")]
    EmptySuccessor,
    #[msg("Invalid succession kind")]
    InvalidSuccessionKind,
    #[msg("Successor must differ from the current primary admin")]
    SuccessorIsOwner,
    #[msg("Not authorized to perform this action")]
    NotAuthorized,
    #[msg("Signing wallet is not a declared validator for this succession")]
    NotValidator,
    #[msg("A validator cannot be the owner of the asset being validated")]
    ValidatorOwnsAsset,
    #[msg("Succession has already become effective")]
    SuccessionAlreadyEffective,
    #[msg("No more validators may endorse this succession (limit reached)")]
    ValidationLimitReached,
    #[msg("Only the named successor may claim this succession")]
    NotSuccessor,
    #[msg("Succession is not yet effective")]
    SuccessionNotYetEffective,
    #[msg("Succession requires validator endorsements before it can be claimed")]
    InsufficientValidations,
    #[msg("Attestation does not belong to this parcel")]
    AttestationMismatch,
    #[msg("Identity owner does not match the parcel owner")]
    IdentityMismatch,
    #[msg("Only the current authority can perform this action")]
    NotOwner,
    #[msg("Required threshold exceeds the number of validators")]
    InvalidThreshold,
    #[msg("Court case hash is required")]
    EmptyCaseHash,
    #[msg("Notes exceed the maximum length of 128")]
    NotesTooLong,
    #[msg("Guardianship grace period is below the 90-day minimum")]
    GuardianshipGraceTooShort,
    #[msg("Guardianship requires at least 3 validator endorsements")]
    GuardianshipThresholdTooLow,
    #[msg("No proposal found")]
    NoProposalFound,
    #[msg("A revocation request is already pending for this identity")]
    GuardianshipAlreadyActive,
    #[msg("Settlement not yet effective")]
    SettlementNotYetEffective,
    // Deprecated (B6, 2026-09-25): parcel state is registry-domain and this
    // program no longer touches it. Codes retained so numbering never shifts.
    #[msg("Parcel account data is too short for deserialization")]
    ParcelDataTooShort,
    #[msg("Failed to deserialize parcel account data")]
    ParcelDeserializeFailed,
    #[msg("Parcel owner does not match the identity owner")]
    ParcelOwnerMismatch,
    #[msg("This validator has already endorsed this succession")]
    AlreadyEndorsed,
    #[msg("Duplicate validator in the declared validator set")]
    DuplicateValidator,
    /// Institutional identity is already created for this name.
    InstitutionalIdentityExists,
    /// Institutional identity is not active (SUSPENDED or REVOKED).
    InstitutionalNotActive,
    /// Wallet is not a member of this institutional identity.
    NotInstitutionalMember,
    /// Wallet is not the authority wallet of this institutional identity.
    NotInstitutionalAuthority,
    /// Institutional signature threshold not met.
    InsufficientInstitutionalSignatures,
    /// Institutional signature already recorded for this member and action.
    AlreadySigned,
    /// Member count exceeds maximum.
    TooManyMembers,
    /// Required signatures exceed member count.
    InvalidInstitutionalThreshold,
    /// The supplied PQ keyset root is all zeros or otherwise invalid.
    PqKeysetRootInvalid,
    #[msg("Recovery wallet cannot assign the primary admin role to itself")]
    RecoveryCannotSelfAssign,
    #[msg("PQ keyset rotation timelock has not elapsed")]
    PqRotationNotReady,
    #[msg("PQ rotation epoch must equal the current epoch plus one")]
    PqRotationEpochMismatch,
    #[msg("PQ rotation root must differ from the current root")]
    PqRotationRootUnchanged,
    /// The institutional signature record does not match the requested
    /// identity or action hash.
    InvalidInstitutionalSignature,
    /// Personhood issuer name is required.
    EmptyPersonhoodIssuerName,
    /// Invalid personhood issuer status code.
    InvalidPersonhoodIssuerStatus,
    /// Personhood issuer is suspended or otherwise not active.
    PersonhoodIssuerNotActive,
    /// Personhood issuer is revoked and cannot be reactivated or used.
    PersonhoodIssuerRevoked,
    /// Personhood nullifier must be non-zero.
    EmptyPersonhoodNullifier,
    /// Personhood credential hash must be non-zero.
    EmptyPersonhoodCredentialHash,
    /// This nullifier is already bound to another identity.
    PersonhoodNullifierAlreadyUsed,
    /// Re-attestation must reuse the identity's existing nullifier.
    PersonhoodNullifierMismatch,
    /// This identity already has an active personhood attestation.
    PersonhoodAlreadyAttested,
    /// Personhood attestation is revoked.
    PersonhoodAttestationRevoked,
    /// Personhood attestation expiry must be zero or in the future.
    InvalidPersonhoodExpiry,
    /// Personhood attestation has expired.
    PersonhoodAttestationExpired,
    /// Personhood nullifier scope/domain must be non-zero.
    EmptyPersonhoodScope,
    /// Timelocked admin transfer has not matured yet.
    PersonhoodTransferNotReady,
    /// Invalid personhood parameters.
    InvalidPersonhoodParameters,
    /// Invalid MHE relationship action.
    InvalidRelationshipAction,
    /// A relationship edge cannot target the same identity.
    SelfRelationshipEdge,
    /// Relationship claim reference is required.
    InvalidRelationshipClaim,
    /// Relationship evidence manifest reference is required.
    InvalidRelationshipEvidence,
    /// Relationship expiry must be zero (default) or within bounds/future.
    InvalidRelationshipExpiry,
    /// Relationship edge has expired.
    RelationshipExpired,
    /// Relationship edge has already been revoked/rejected.
    RelationshipRevoked,
    /// Per-epoch relationship issuance cap reached.
    RelationshipCapReached,
    /// Signer is not a party to the relationship edge.
    NotRelationshipParty,
    /// Wallet binding role is not one of PRIMARY_ADMIN / OPERATOR / READ_ONLY.
    InvalidWalletRole,
    /// Wallet binding has expired.
    WalletBindingExpired,
    /// Wallet binding has been revoked.
    WalletBindingRevoked,
    /// The primary admin binding cannot be revoked directly; rotate the
    /// identity's primary admin through succession/guardianship instead.
    CannotRevokePrimaryAdmin,
    /// This wallet already has a binding for the identity.
    WalletAlreadyBound,
    /// No binding exists for this identity and wallet.
    WalletNotBound,
    /// The identity has reached the maximum number of active wallets.
    TooManyIdentityWallets,
    /// Member already has a different PQ key registered; rotate instead.
    MemberPqKeyAlreadyRegistered,
    /// Member has no registered PQ key; register one first.
    MemberPqKeyNotRegistered,
    /// Member key hash must be non-zero.
    InvalidMemberPqKeyHash,
    /// Member PQ algorithm id must be ML-DSA-44/65/87.
    InvalidMemberPqAlgorithm,
    /// Member PQ rotation reason code is out of range.
    InvalidMemberPqReasonCode,
    /// Member already has a pending PQ key rotation.
    MemberPqKeyRotationPending,
    /// Member PQ rotation timelock (72 h) has not elapsed.
    MemberPqKeyRotationNotReady,
    /// Member has not consented with the new ML-DSA key proof of possession.
    MemberPqKeyRotationNotConsented,
    /// Member PQ rotation consent was already recorded with a different digest.
    MemberPqKeyRotationAlreadyConsented,
    /// Member PQ key is suspended and cannot authorise new attestations.
    MemberPqKeySuspended,
    /// Member PQ rotation record is no longer pending.
    MemberPqKeyRotationNotPending,
    /// Caller is not the institution authority or the affected member.
    NotMemberPqKeyAuthority,
    /// Private agreement hash is required.
    EmptyAgreementHash,
    /// The two parties must be different wallets.
    PartiesMustDiffer,
    /// Invalid private agreement status code.
    InvalidPrivateAgreementStatus,
    /// Only the counterparty (party_b) can accept a proposed agreement.
    NotCounterparty,
    /// Only a party to the agreement can revoke it.
    NotAgreementParty,
    /// Agreement is already accepted, revoked, or executed.
    AgreementAlreadyFinalized,
    /// Agreement is not yet accepted; cannot revoke or execute.
    AgreementNotAccepted,
    /// Both parties must sign to execute the agreement.
    BothPartiesMustSign,
    /// Scope notes exceed the maximum length of 128.
    AgreementNotesTooLong,
}
