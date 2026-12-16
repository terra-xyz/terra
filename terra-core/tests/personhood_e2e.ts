/**
 * Personhood / nullifier credential E2E (devnet or localnet).
 *
 * Verifies the privacy-preserving identity uniqueness MVP:
 *   - admin bootstraps PersonhoodRegistry and allowlists an issuer;
 *   - two identities are bound; issuer + owner attest identity A;
 *   - identity B cannot reuse identity A's nullifier (global uniqueness);
 *   - verify_personhood succeeds, then revocation blocks verification;
 *   - re-attestation with the same nullifier works after revocation;
 *   - revoking the issuer blocks verification and is terminal.
 *
 * Requires a funded admin payer keypair (defaults to the devnet deployer) and
 * the deployed terra_identity program. No secrets are printed.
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

async function main() {
  const admin = loadPayer();
  const issuer = Keypair.generate();
  const ownerA = Keypair.generate();
  const ownerB = Keypair.generate();

  console.log(`RPC: ${RPC_URL}`);
  console.log(`Identity program: ${IDENTITY_PROGRAM_ID.toBase58()}`);
  console.log(`Admin: ${admin.publicKey.toBase58()}`);
  if (!(await CONNECTION.getAccountInfo(IDENTITY_PROGRAM_ID))) {
    throw new Error(`terra_identity is not deployed at ${IDENTITY_PROGRAM_ID.toBase58()}`);
  }
  for (const actor of [issuer, ownerA, ownerB]) {
    await ensureFunded(admin, actor, 0.05);
  }

  const registryPk = pda(["personhood_registry"]);
  const issuerAccountPk = pda(["personhood_issuer", issuer.publicKey.toBuffer()]);
  let registry = await decodeAccount<{ admin: PublicKey; issuer_count: number }>(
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

  const issuerName = `Personhood E2E ${Date.now().toString(36)}`;
  const registerTx = await sendIx(
    admin,
    [admin],
    ix(
      "register_personhood_issuer",
      [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: admin.publicKey, isSigner: true, isWritable: true },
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

  const nullifier = sha256(`personhood-nullifier:${randomBytes(16).toString("hex")}`);
  const credentialHash = sha256("pilot-credential-vc-hash");
  const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
  const attestationPk = pda(["personhood_attestation", identityA.identity.toBuffer()]);
  const nullifierPk = pda(["personhood_nullifier", nullifier]);

  const attestInstruction = (owner: Keypair, identity: PublicKey, expires: number) =>
    ix(
      "attest_personhood",
      [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
        { pubkey: identity, isSigner: false, isWritable: false },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: attestationPk, isSigner: false, isWritable: true },
        { pubkey: nullifierPk, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        nullifier: Array.from(nullifier),
        credential_hash: Array.from(credentialHash),
        expires_at: new BN(expires),
      }
    );

  const attestTx = await sendIx(ownerA, [ownerA, issuer], attestInstruction(ownerA, identityA.identity, expiresAt));
  const attestation = await decodeAccount<{
    identity: PublicKey;
    issuer: PublicKey;
    nullifier: Uint8Array;
    credential_hash: Uint8Array;
  }>(attestationPk, "PersonhoodAttestation");
  if (!attestation) throw new Error("PersonhoodAttestation was not created.");
  if (Buffer.from(attestation.nullifier).toString("hex") !== nullifier.toString("hex")) {
    throw new Error("PersonhoodAttestation nullifier mismatch.");
  }

  const verifyIx = ix(
    "verify_personhood",
    [
      { pubkey: issuerAccountPk, isSigner: false, isWritable: false },
      { pubkey: identityA.identity, isSigner: false, isWritable: false },
      { pubkey: attestationPk, isSigner: false, isWritable: false },
      { pubkey: nullifierPk, isSigner: false, isWritable: false },
    ],
    {}
  );
  const verifyTx = await sendIx(admin, [admin], verifyIx);

  // Identity B must not be able to reuse A's nullifier.
  const attestationBPk = pda(["personhood_attestation", identityB.identity.toBuffer()]);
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
      nullifier: Array.from(nullifier),
      credential_hash: Array.from(sha256("other-credential")),
      expires_at: new BN(expiresAt),
    }
  );
  let duplicateRejected = false;
  try {
    await sendIx(ownerB, [ownerB, issuer], duplicateIx);
  } catch {
    duplicateRejected = true;
  }
  if (!duplicateRejected) throw new Error("Duplicate nullifier unexpectedly succeeded.");
  if (await CONNECTION.getAccountInfo(attestationBPk)) {
    throw new Error("Failed duplicate attestation left an account behind.");
  }

  // Revoke, verify fails closed, then re-attest same identity with same nullifier.
  const revokeIx = ix(
    "revoke_personhood_attestation",
    [
      { pubkey: identityA.identity, isSigner: false, isWritable: false },
      { pubkey: attestationPk, isSigner: false, isWritable: true },
      { pubkey: ownerA.publicKey, isSigner: true, isWritable: false },
    ],
    {}
  );
  const revokeTx = await sendIx(ownerA, [ownerA], revokeIx);
  let verifyAfterRevokeFailed = false;
  try {
    await sendIx(admin, [admin], verifyIx);
  } catch {
    verifyAfterRevokeFailed = true;
  }
  if (!verifyAfterRevokeFailed) throw new Error("Revoked attestation verified unexpectedly.");

  const reattestTx = await sendIx(
    ownerA,
    [ownerA, issuer],
    ix(
      "attest_personhood",
      [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: attestationPk, isSigner: false, isWritable: true },
        { pubkey: nullifierPk, isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        nullifier: Array.from(nullifier),
        credential_hash: Array.from(sha256("pilot-credential-vc-hash-v2")),
        expires_at: new BN(0),
      }
    )
  );
  await sendIx(admin, [admin], verifyIx);

  // Revoke issuer via admin; revoked is terminal.
  const revokeIssuerTx = await sendIx(
    admin,
    [admin],
    ix(
      "set_personhood_issuer_status",
      [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: admin.publicKey, isSigner: true, isWritable: true },
      ],
      { issuer: issuer.publicKey, status: 2 }
    )
  );
  let revokedIssuerRejectedVerify = false;
  try {
    await sendIx(admin, [admin], verifyIx);
  } catch {
    revokedIssuerRejectedVerify = true;
  }
  if (!revokedIssuerRejectedVerify) {
    throw new Error("Revoked issuer unexpectedly verified.");
  }
  let reactivateRejected = false;
  try {
    await sendIx(
      admin,
      [admin],
      ix(
        "set_personhood_issuer_status",
        [
          { pubkey: registryPk, isSigner: false, isWritable: true },
          { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
          { pubkey: admin.publicKey, isSigner: true, isWritable: true },
        ],
        { issuer: issuer.publicKey, status: 0 }
      )
    );
  } catch {
    reactivateRejected = true;
  }
  if (!reactivateRejected) throw new Error("Revoked issuer reactivation unexpectedly succeeded.");

  console.log("PASS personhood e2e");
  console.log("Registry PDA:", registryPk.toBase58(), explorerAddress(registryPk.toBase58()));
  console.log("Issuer wallet:", issuer.publicKey.toBase58());
  console.log("Issuer PDA:", issuerAccountPk.toBase58(), explorerAddress(issuerAccountPk.toBase58()));
  console.log("Identity A:", identityA.identity.toBase58(), explorerAddress(identityA.identity.toBase58()));
  console.log("Identity B:", identityB.identity.toBase58(), explorerAddress(identityB.identity.toBase58()));
  console.log("Attestation PDA:", attestationPk.toBase58(), explorerAddress(attestationPk.toBase58()));
  console.log("Nullifier PDA:", nullifierPk.toBase58(), explorerAddress(nullifierPk.toBase58()));
  console.log("Nullifier:", nullifier.toString("hex"));
  console.log("Credential hash:", credentialHash.toString("hex"));
  console.log("Tx init:", initTx ?? "(already initialized)", initTx ? explorerTx(initTx) : "");
  console.log("Tx register issuer:", registerTx, explorerTx(registerTx));
  console.log("Tx bind A:", identityA.tx, explorerTx(identityA.tx));
  console.log("Tx bind B:", identityB.tx, explorerTx(identityB.tx));
  console.log("Tx attest:", attestTx, explorerTx(attestTx));
  console.log("Tx verify:", verifyTx, explorerTx(verifyTx));
  console.log("Tx revoke:", revokeTx, explorerTx(revokeTx));
  console.log("Tx re-attest:", reattestTx, explorerTx(reattestTx));
  console.log("Tx revoke issuer:", revokeIssuerTx, explorerTx(revokeIssuerTx));
  console.log("Duplicate nullifier rejected:", duplicateRejected);
  console.log("Verify failed after revocation:", verifyAfterRevokeFailed);
  console.log("Revoked issuer rejected:", revokedIssuerRejectedVerify, "reactivation rejected:", reactivateRejected);
}

main().catch((err) => {
  console.error("FAIL personhood e2e:", err instanceof Error ? err.message : err);
  process.exit(1);
});
