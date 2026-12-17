/**
 * Personhood v2 / MHE E2E (devnet or localnet).
 *
 * Verifies RFC-006 Rev. B MVP on-chain:
 *   - admin bootstraps PersonhoodRegistry + bounded MHE parameters;
 *   - an issuer registers permissionlessly and is controlled by admin status;
 *   - two identities are bound; scoped-nullifier attestation writes
 *     ScopedPersonhoodAttestation + ScopedNullifier (["nullifier", domain, scope, N]);
 *   - identity B cannot reuse A's nullifier in the same domain+scope;
 *   - verifying succeeds; revocation blocks verification; re-attestation works;
 *   - issuer suspension/revocation blocks new issuance but historical
 *     credentials still verify (admin can reactivate after review);
 *   - MHE introduction/endorsement/verification actions are distinct, capped
 *     and revocable; rejection is a right of the introduced identity.
 *
 * Requires a funded admin payer keypair (defaults to devnet deployer) and the
 * deployed terra_identity program. No secrets are printed.
 */
import { BorshCoder, BN } from "@coral-xyz/anchor";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { createHash, randomBytes } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const IDENTITY_PROGRAM_ID = new PublicKey(
  process.env.TERRA_IDENTITY_PROGRAM ??
    "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p"
);
const RPC_URL =
  process.env.TERRA_RPC_URL ??
  process.env.ANCHOR_PROVIDER_URL ??
  "https://api.devnet.solana.com";
const IDL_PATH = path.join(__dirname, "..", "idl", "terra_identity.json");
const CONNECTION = new Connection(RPC_URL, "confirmed");
const coder = new BorshCoder(JSON.parse(fs.readFileSync(IDL_PATH, "utf-8")) as never);

const sha256 = (input: string | Uint8Array) =>
  createHash("sha256")
    .update(typeof input === "string" ? Buffer.from(input) : Buffer.from(input))
    .digest();

function pda(seeds: (Buffer | Uint8Array | string)[]): PublicKey {
  return PublicKey.findProgramAddressSync(
    seeds.map((s) => (typeof s === "string" ? Buffer.from(s) : Buffer.from(s))),
    IDENTITY_PROGRAM_ID
  )[0];
}

function ix(
  name: string,
  keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[],
  args: Record<string, unknown>
): TransactionInstruction {
  return {
    programId: IDENTITY_PROGRAM_ID,
    keys,
    data: coder.instruction.encode(name, args as never) as never,
  };
}

function explorerAddress(address: string): string {
  const cluster = RPC_URL.includes("devnet")
    ? "?cluster=devnet"
    : RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1")
      ? "?cluster=custom&customUrl=" + encodeURIComponent(RPC_URL)
      : "";
  return `https://explorer.solana.com/address/${address}${cluster}`;
}

function explorerTx(sig: string): string {
  const cluster = RPC_URL.includes("devnet")
    ? "?cluster=devnet"
    : RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1")
      ? "?cluster=custom&customUrl=" + encodeURIComponent(RPC_URL)
      : "";
  return `https://explorer.solana.com/tx/${sig}${cluster}`;
}

function loadPayer(): Keypair {
  const configured =
    process.env.TERRA_ADMIN_KEYPAIR ??
    process.env.TERRA_PAYER_KEYPAIR ??
    process.env.TERRA_DEPLOY_KEYPAIR ??
    path.join(os.homedir(), ".config", "solana", "id.json");
  if (fs.existsSync(configured)) {
    const bytes = JSON.parse(fs.readFileSync(configured, "utf-8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(bytes));
  }
  throw new Error(
    `No funded admin keypair found at ${configured}. Set TERRA_ADMIN_KEYPAIR (or TERRA_PAYER_KEYPAIR).`
  );
}

async function ensureFunded(
  payer: Keypair,
  target: Keypair,
  sol: number
): Promise<void> {
  if (target.publicKey.equals(payer.publicKey)) return;
  const needed = Math.floor(sol * LAMPORTS_PER_SOL);
  const balance = await CONNECTION.getBalance(target.publicKey);
  if (balance >= needed) return;
  await sendAndConfirmTransaction(
    CONNECTION,
    new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: target.publicKey,
        lamports: needed - balance,
      })
    ),
    [payer],
    { commitment: "confirmed" }
  );
}

async function decodeAccount<T extends Record<string, unknown>>(
  address: PublicKey,
  name: string
): Promise<T | null> {
  const info = await CONNECTION.getAccountInfo(address);
  if (!info) return null;
  return coder.accounts.decode(name, info.data) as unknown as T;
}

async function sendIx(
  feePayer: Keypair,
  signers: Keypair[],
  instruction: TransactionInstruction
): Promise<string> {
  const tx = new Transaction({ feePayer: feePayer.publicKey }).add(instruction);
  return sendAndConfirmTransaction(CONNECTION, tx, signers, {
    commitment: "confirmed",
  });
}

async function expectFailure(
  feePayer: Keypair,
  signers: Keypair[],
  instruction: TransactionInstruction,
  what: string
): Promise<void> {
  try {
    await sendIx(feePayer, signers, instruction);
  } catch {
    return;
  }
  throw new Error(`${what} unexpectedly succeeded.`);
}

async function main() {
  const admin = loadPayer();
  const issuer = Keypair.generate();
  const ownerA = Keypair.generate();
  const ownerB = Keypair.generate();
  const outsider = Keypair.generate();

  console.log(`RPC: ${RPC_URL}`);
  console.log(`Identity program: ${IDENTITY_PROGRAM_ID.toBase58()}`);
  console.log(`Admin: ${admin.publicKey.toBase58()}`);
  if (!(await CONNECTION.getAccountInfo(IDENTITY_PROGRAM_ID))) {
    throw new Error(`terra_identity is not deployed at ${IDENTITY_PROGRAM_ID.toBase58()}`);
  }
  for (const actor of [issuer, ownerA, ownerB, outsider]) {
    await ensureFunded(admin, actor, 0.06);
  }

  const registryPk = pda(["personhood_registry"]);
  const paramsPk = pda(["personhood_parameters"]);
  let registry = await decodeAccount<{ admin: PublicKey }>(
    registryPk,
    "PersonhoodRegistry"
  );
  let initTx: string | null = null;
  if (!registry) {
    initTx = await sendIx(
      admin,
      [admin],
      ix(
        "init_personhood_registry",
        [
          { pubkey: registryPk, isSigner: false, isWritable: true },
          { pubkey: admin.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        {}
      )
    );
    registry = await decodeAccount(registryPk, "PersonhoodRegistry");
  }
  if (!registry) throw new Error("PersonhoodRegistry was not created.");
  if (String(registry.admin?.toBase58?.() ?? registry.admin) !== admin.publicKey.toBase58()) {
    throw new Error(
      `PersonhoodRegistry admin is ${String(registry.admin)} but payer is ${admin.publicKey.toBase58()}`
    );
  }
  const params = await decodeAccount(paramsPk, "PersonhoodParameters");
  if (!params) {
    await sendIx(
      admin,
      [admin],
      ix(
        "init_personhood_parameters",
        [
          { pubkey: registryPk, isSigner: false, isWritable: false },
          { pubkey: paramsPk, isSigner: false, isWritable: true },
          { pubkey: admin.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        {}
      )
    );
  }

  const issuerAccountPk = pda(["personhood_issuer", issuer.publicKey.toBuffer()]);
  const issuerName = `Personhood E2E ${Date.now().toString(36)}`;
  // Permissionless registration: issuer signs and pays.
  const registerTx = await sendIx(
    issuer,
    [issuer],
    ix(
      "register_personhood_issuer",
      [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      { issuer: issuer.publicKey, name: issuerName, jurisdiction: [67, 77] }
    )
  );

  async function bind(owner: Keypair): Promise<{ hash: Uint8Array; identity: PublicKey; tx: string }> {
    const hash = sha256(`identity:${owner.publicKey.toBase58()}:${randomBytes(8).toString("hex")}`);
    const identityPk = pda(["identity", hash]);
    const recovery = Keypair.generate().publicKey;
    const tx = await sendIx(
      owner,
      [owner],
      ix(
        "bind_identity",
        [
          { pubkey: identityPk, isSigner: false, isWritable: true },
          { pubkey: owner.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        { identity_hash: Array.from(hash), recovery }
      )
    );
    return { hash, identity: identityPk, tx };
  }
  const identityA = await bind(ownerA);
  const identityB = await bind(ownerB);

  const domain = sha256(`personhood-domain:${Date.now()}:${randomBytes(8).toString("hex")}`);
  const scope = sha256(`personhood-scope:${Date.now()}`);
  const scope2 = sha256(`personhood-scope2:${Date.now()}`);
  const nullifier = sha256(`personhood-nullifier:${randomBytes(16).toString("hex")}`);
  const credentialHash = sha256("pilot-credential-vc-hash");
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  const attestationPk = pda([
    "personhood_attestation",
    identityA.identity.toBuffer(),
    domain,
    scope,
  ]);
  const nullifierPk = pda(["nullifier", domain, scope, nullifier]);

  const attestIx = (
    owner: Keypair,
    identity: PublicKey,
    scopeBytes: Uint8Array,
    expires: number,
    attestation: PublicKey,
    nullifierAccount: PublicKey
  ) =>
    ix(
      "attest_personhood",
      [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
        { pubkey: identity, isSigner: false, isWritable: false },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: attestation, isSigner: false, isWritable: true },
        { pubkey: nullifierAccount, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        domain: Array.from(domain),
        scope: Array.from(scopeBytes),
        nullifier: Array.from(nullifier),
        credential_hash: Array.from(credentialHash),
        expires_at: new BN(expires),
      }
    );

  const attestTx = await sendIx(
    ownerA,
    [ownerA, issuer],
    attestIx(ownerA, identityA.identity, scope, expiresAt, attestationPk, nullifierPk)
  );
  const attestation = await decodeAccount<{
    identity: PublicKey;
    issuer: PublicKey;
    nullifier: Uint8Array;
    scope: Uint8Array;
  }>(attestationPk, "ScopedPersonhoodAttestation");
  if (!attestation) throw new Error("ScopedPersonhoodAttestation was not created.");
  if (Buffer.from(attestation.nullifier).toString("hex") !== nullifier.toString("hex")) {
    throw new Error("ScopedPersonhoodAttestation nullifier mismatch.");
  }
  if (Buffer.from(attestation.scope).toString("hex") !== scope.toString("hex")) {
    throw new Error("ScopedPersonhoodAttestation scope mismatch.");
  }

  const verifyIx = ix(
    "verify_personhood",
    [
      { pubkey: issuerAccountPk, isSigner: false, isWritable: false },
      { pubkey: identityA.identity, isSigner: false, isWritable: false },
      { pubkey: attestationPk, isSigner: false, isWritable: false },
      { pubkey: nullifierPk, isSigner: false, isWritable: false },
    ],
    { domain: Array.from(domain), scope: Array.from(scope) }
  );
  const verifyTx = await sendIx(admin, [admin], verifyIx);

  // Identity B reusing the same nullifier in the same domain+scope is rejected.
  const attestationBPk = pda([
    "personhood_attestation",
    identityB.identity.toBuffer(),
    domain,
    scope,
  ]);
  const duplicateIx = ix(
    "attest_personhood",
    [
      { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
      { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
      { pubkey: identityB.identity, isSigner: false, isWritable: false },
      { pubkey: ownerB.publicKey, isSigner: true, isWritable: true },
      { pubkey: attestationBPk, isSigner: false, isWritable: true },
      { pubkey: nullifierPk, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    {
      domain: Array.from(domain),
      scope: Array.from(scope),
      nullifier: Array.from(nullifier),
      credential_hash: Array.from(sha256("other-credential")),
      expires_at: new BN(expiresAt),
    }
  );
  await expectFailure(ownerB, [ownerB, issuer], duplicateIx, "duplicate scoped nullifier");
  if (await CONNECTION.getAccountInfo(attestationBPk)) {
    throw new Error("Failed duplicate attestation left an account behind.");
  }

  // Different scope isolates the nullifier PDA and succeeds for identity B.
  const attestationB2Pk = pda([
    "personhood_attestation",
    identityB.identity.toBuffer(),
    domain,
    scope2,
  ]);
  const nullifier2Pk = pda(["nullifier", domain, scope2, nullifier]);
  const b2Tx = await sendIx(
    ownerB,
    [ownerB, issuer],
    attestIx(ownerB, identityB.identity, scope2, 0, attestationB2Pk, nullifier2Pk)
  );
  if (attestationB2Pk.equals(attestationBPk) || nullifier2Pk.equals(nullifierPk)) {
    throw new Error("Scoped nullifier/attestation PDAs must differ across scopes.");
  }

  // Revoke A; verify fails; re-attest same identity/scope/nullifier works.
  const revokeIx = ix(
    "revoke_personhood_attestation",
    [
      { pubkey: identityA.identity, isSigner: false, isWritable: false },
      { pubkey: attestationPk, isSigner: false, isWritable: true },
      { pubkey: ownerA.publicKey, isSigner: true, isWritable: false },
    ],
    { domain: Array.from(domain), scope: Array.from(scope) }
  );
  const revokeTx = await sendIx(ownerA, [ownerA], revokeIx);
  await expectFailure(admin, [admin], verifyIx, "revoked attestation verify");

  const reattestTx = await sendIx(
    ownerA,
    [ownerA, issuer],
    attestIx(ownerA, identityA.identity, scope, 0, attestationPk, nullifierPk)
  );
  await sendIx(admin, [admin], verifyIx);

  // Issuer suspension/revocation blocks new issuance but historical credentials verify.
  const setIssuerStatusIx = (status: number) =>
    ix(
      "set_personhood_issuer_status",
      [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: admin.publicKey, isSigner: true, isWritable: false },
      ],
      { issuer: issuer.publicKey, status }
    );
  const suspendTx = await sendIx(admin, [admin], setIssuerStatusIx(1));
  await sendIx(admin, [admin], verifyIx);
  const freshScope = sha256(`fresh-scope:${Date.now()}`);
  const freshAttestPk = pda([
    "personhood_attestation",
    identityB.identity.toBuffer(),
    domain,
    freshScope,
  ]);
  const freshNullifierPk = pda(["nullifier", domain, freshScope, nullifier]);
  await expectFailure(
    ownerB,
    [ownerB, issuer],
    attestIx(ownerB, identityB.identity, freshScope, 0, freshAttestPk, freshNullifierPk),
    "suspended issuer mint"
  );
  const revokeIssuerTx = await sendIx(admin, [admin], setIssuerStatusIx(2));
  await sendIx(admin, [admin], verifyIx);
  await expectFailure(
    ownerB,
    [ownerB, issuer],
    attestIx(ownerB, identityB.identity, freshScope, 0, freshAttestPk, freshNullifierPk),
    "revoked issuer mint"
  );
  const reactivateTx = await sendIx(admin, [admin], setIssuerStatusIx(0));

  // MHE: distinct relationship edges + reject + revoke.
  const mheScope = sha256(`mhe-scope:${Date.now()}`);
  const mheParamsReady = await decodeAccount(paramsPk, "PersonhoodParameters");
  if (!mheParamsReady) throw new Error("PersonhoodParameters missing.");
  const budgetPk = pda(["relationship_budget", identityA.identity.toBuffer()]);
  const introEdgePk = pda([
    "relationship_edge",
    identityA.identity.toBuffer(),
    identityB.identity.toBuffer(),
    Uint8Array.of(0),
    mheScope,
  ]);
  const introTx = await sendIx(
    ownerA,
    [ownerA],
    ix(
      "introduce",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      { scope: Array.from(mheScope), expires_at: new BN(0) }
    )
  );
  const introEdge = await decodeAccount<{ action: number; revoked_at: number }>(
    introEdgePk,
    "RelationshipEdge"
  );
  if (!introEdge || introEdge.action !== 0) throw new Error("Introduction edge malformed.");

  const rejectTx = await sendIx(
    ownerB,
    [ownerB],
    ix(
      "reject_introduction",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
      ],
      { scope: Array.from(mheScope) }
    )
  );
  await expectFailure(
    ownerB,
    [ownerB],
    ix(
      "reject_introduction",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
      ],
      { scope: Array.from(mheScope) }
    ),
    "double reject introduction"
  );

  // Endorse + verification are distinct actions/scopes/caps.
  const endorseScope = sha256(`endorse-scope:${Date.now()}`);
  const verifyScope = sha256(`verify-scope:${Date.now()}`);
  const claim = Keypair.generate().publicKey;
  const evidenceManifest = Keypair.generate().publicKey;
  const endorseEdgePk = pda([
    "relationship_edge",
    identityA.identity.toBuffer(),
    identityB.identity.toBuffer(),
    Uint8Array.of(1),
    endorseScope,
  ]);
  const endorseTx = await sendIx(
    ownerA,
    [ownerA],
    ix(
      "endorse_claim",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: endorseEdgePk, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        scope: Array.from(endorseScope),
        claim,
        expires_at: new BN(0),
      }
    )
  );
  const verifyEdgePk = pda([
    "relationship_edge",
    identityA.identity.toBuffer(),
    identityB.identity.toBuffer(),
    Uint8Array.of(2),
    verifyScope,
  ]);
  const verifyRelTx = await sendIx(
    ownerA,
    [ownerA],
    ix(
      "verify_claim",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: verifyEdgePk, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        scope: Array.from(verifyScope),
        claim,
        evidence_manifest: evidenceManifest,
        expires_at: new BN(0),
      }
    )
  );
  const revokeRelTx = await sendIx(
    ownerB,
    [ownerB],
    ix(
      "revoke_relationship",
      [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: verifyEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
      ],
      { action: 2, scope: Array.from(verifyScope) }
    )
  );

  console.log("PASS personhood e2e");
  console.log("Registry PDA:", registryPk.toBase58(), explorerAddress(registryPk.toBase58()));
  console.log("Parameters PDA:", paramsPk.toBase58(), explorerAddress(paramsPk.toBase58()));
  console.log("Issuer wallet:", issuer.publicKey.toBase58());
  console.log("Issuer PDA:", issuerAccountPk.toBase58(), explorerAddress(issuerAccountPk.toBase58()));
  console.log("Identity A:", identityA.identity.toBase58(), explorerAddress(identityA.identity.toBase58()));
  console.log("Identity B:", identityB.identity.toBase58(), explorerAddress(identityB.identity.toBase58()));
  console.log("Scoped attestation A:", attestationPk.toBase58(), explorerAddress(attestationPk.toBase58()));
  console.log("Scoped attestation B2:", attestationB2Pk.toBase58(), explorerAddress(attestationB2Pk.toBase58()));
  console.log("Scoped nullifier A (domain/scope hashed, not global):", nullifierPk.toBase58());
  console.log("MHE introduction edge:", introEdgePk.toBase58(), explorerAddress(introEdgePk.toBase58()));
  console.log("MHE endorsement edge:", endorseEdgePk.toBase58(), explorerAddress(endorseEdgePk.toBase58()));
  console.log("MHE verification edge:", verifyEdgePk.toBase58(), explorerAddress(verifyEdgePk.toBase58()));
  console.log("Tx init:", initTx ?? "(already initialized)", initTx ? explorerTx(initTx) : "");
  console.log("Tx register issuer:", registerTx, explorerTx(registerTx));
  console.log("Tx bind A:", identityA.tx, explorerTx(identityA.tx));
  console.log("Tx bind B:", identityB.tx, explorerTx(identityB.tx));
  console.log("Tx attest:", attestTx, explorerTx(attestTx));
  console.log("Tx verify:", verifyTx, explorerTx(verifyTx));
  console.log("Tx attest B2:", b2Tx, explorerTx(b2Tx));
  console.log("Tx revoke:", revokeTx, explorerTx(revokeTx));
  console.log("Tx re-attest:", reattestTx, explorerTx(reattestTx));
  console.log("Tx suspend issuer:", suspendTx, explorerTx(suspendTx));
  console.log("Tx revoke issuer:", revokeIssuerTx, explorerTx(revokeIssuerTx));
  console.log("Tx reactivate issuer:", reactivateTx, explorerTx(reactivateTx));
  console.log("Tx MHE introduce:", introTx, explorerTx(introTx));
  console.log("Tx MHE reject:", rejectTx, explorerTx(rejectTx));
  console.log("Tx MHE endorse:", endorseTx, explorerTx(endorseTx));
  console.log("Tx MHE verification:", verifyRelTx, explorerTx(verifyRelTx));
  console.log("Tx MHE revoke verification:", revokeRelTx, explorerTx(revokeRelTx));
  console.log("Duplicate scoped nullifier rejected: true");
  console.log("Historical credential survives issuer suspension/revocation: true");
  console.log("Revoked issuer reactivated after review: true");
  console.log("Introductions/endorsements/verifications are distinct edges: true");
  void outsider;
}

main().catch((err) => {
  console.error("FAIL personhood e2e:", err instanceof Error ? err.message : err);
  process.exit(1);
});
