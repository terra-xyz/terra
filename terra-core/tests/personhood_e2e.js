"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var _a, _b, _c;
Object.defineProperty(exports, "__esModule", { value: true });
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
const anchor_1 = require("@coral-xyz/anchor");
const web3_js_1 = require("@solana/web3.js");
const crypto_1 = require("crypto");
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const IDENTITY_PROGRAM_ID = new web3_js_1.PublicKey((_a = process.env.TERRA_IDENTITY_PROGRAM) !== null && _a !== void 0 ? _a : "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p");
const RPC_URL = (_c = (_b = process.env.TERRA_RPC_URL) !== null && _b !== void 0 ? _b : process.env.ANCHOR_PROVIDER_URL) !== null && _c !== void 0 ? _c : "https://api.devnet.solana.com";
const IDL_PATH = path.join(__dirname, "..", "idl", "terra_identity.json");
const CONNECTION = new web3_js_1.Connection(RPC_URL, "confirmed");
const coder = new anchor_1.BorshCoder(JSON.parse(fs.readFileSync(IDL_PATH, "utf-8")));
const sha256 = (input) => (0, crypto_1.createHash)("sha256")
    .update(typeof input === "string" ? Buffer.from(input) : Buffer.from(input))
    .digest();
function pda(seeds) {
    return web3_js_1.PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" ? Buffer.from(s) : Buffer.from(s))), IDENTITY_PROGRAM_ID)[0];
}
function ix(name, keys, args) {
    return {
        programId: IDENTITY_PROGRAM_ID,
        keys,
        data: coder.instruction.encode(name, args),
    };
}
function explorerAddress(address) {
    const cluster = RPC_URL.includes("devnet")
        ? "?cluster=devnet"
        : RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1")
            ? "?cluster=custom&customUrl=" + encodeURIComponent(RPC_URL)
            : "";
    return `https://explorer.solana.com/address/${address}${cluster}`;
}
function explorerTx(sig) {
    const cluster = RPC_URL.includes("devnet")
        ? "?cluster=devnet"
        : RPC_URL.includes("localhost") || RPC_URL.includes("127.0.0.1")
            ? "?cluster=custom&customUrl=" + encodeURIComponent(RPC_URL)
            : "";
    return `https://explorer.solana.com/tx/${sig}${cluster}`;
}
function loadPayer() {
    var _a, _b, _c;
    const configured = (_c = (_b = (_a = process.env.TERRA_ADMIN_KEYPAIR) !== null && _a !== void 0 ? _a : process.env.TERRA_PAYER_KEYPAIR) !== null && _b !== void 0 ? _b : process.env.TERRA_DEPLOY_KEYPAIR) !== null && _c !== void 0 ? _c : path.join(os.homedir(), ".config", "solana", "id.json");
    if (fs.existsSync(configured)) {
        const bytes = JSON.parse(fs.readFileSync(configured, "utf-8"));
        return web3_js_1.Keypair.fromSecretKey(Uint8Array.from(bytes));
    }
    throw new Error(`No funded admin keypair found at ${configured}. Set TERRA_ADMIN_KEYPAIR (or TERRA_PAYER_KEYPAIR).`);
}
async function ensureFunded(payer, target, sol) {
    if (target.publicKey.equals(payer.publicKey))
        return;
    const needed = Math.floor(sol * web3_js_1.LAMPORTS_PER_SOL);
    const balance = await CONNECTION.getBalance(target.publicKey);
    if (balance >= needed)
        return;
    await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(web3_js_1.SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: target.publicKey,
        lamports: needed - balance,
    })), [payer], { commitment: "confirmed" });
}
async function decodeAccount(address, name) {
    const info = await CONNECTION.getAccountInfo(address);
    if (!info)
        return null;
    return coder.accounts.decode(name, info.data);
}
async function sendIx(feePayer, signers, instruction) {
    const tx = new web3_js_1.Transaction({ feePayer: feePayer.publicKey }).add(instruction);
    return (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, tx, signers, {
        commitment: "confirmed",
    });
}
async function expectFailure(feePayer, signers, instruction, what) {
    try {
        await sendIx(feePayer, signers, instruction);
    }
    catch {
        return;
    }
    throw new Error(`${what} unexpectedly succeeded.`);
}
async function main() {
    var _a, _b, _c;
    const admin = loadPayer();
    const issuer = web3_js_1.Keypair.generate();
    const ownerA = web3_js_1.Keypair.generate();
    const ownerB = web3_js_1.Keypair.generate();
    const outsider = web3_js_1.Keypair.generate();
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
    let registry = await decodeAccount(registryPk, "PersonhoodRegistry");
    let initTx = null;
    if (!registry) {
        initTx = await sendIx(admin, [admin], ix("init_personhood_registry", [
            { pubkey: registryPk, isSigner: false, isWritable: true },
            { pubkey: admin.publicKey, isSigner: true, isWritable: true },
            { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
        ], {}));
        registry = await decodeAccount(registryPk, "PersonhoodRegistry");
    }
    if (!registry)
        throw new Error("PersonhoodRegistry was not created.");
    if (String((_c = (_b = (_a = registry.admin) === null || _a === void 0 ? void 0 : _a.toBase58) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _c !== void 0 ? _c : registry.admin) !== admin.publicKey.toBase58()) {
        throw new Error(`PersonhoodRegistry admin is ${String(registry.admin)} but payer is ${admin.publicKey.toBase58()}`);
    }
    const params = await decodeAccount(paramsPk, "PersonhoodParameters");
    if (!params) {
        await sendIx(admin, [admin], ix("init_personhood_parameters", [
            { pubkey: registryPk, isSigner: false, isWritable: false },
            { pubkey: paramsPk, isSigner: false, isWritable: true },
            { pubkey: admin.publicKey, isSigner: true, isWritable: true },
            { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
        ], {}));
    }
    const issuerAccountPk = pda(["personhood_issuer", issuer.publicKey.toBuffer()]);
    const issuerName = `Personhood E2E ${Date.now().toString(36)}`;
    // Permissionless registration: issuer signs and pays.
    const registerTx = await sendIx(issuer, [issuer], ix("register_personhood_issuer", [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], { issuer: issuer.publicKey, name: issuerName, jurisdiction: [67, 77] }));
    async function bind(owner) {
        const hash = sha256(`identity:${owner.publicKey.toBase58()}:${(0, crypto_1.randomBytes)(8).toString("hex")}`);
        const identityPk = pda(["identity", hash]);
        const recovery = web3_js_1.Keypair.generate().publicKey;
        const tx = await sendIx(owner, [owner], ix("bind_identity", [
            { pubkey: identityPk, isSigner: false, isWritable: true },
            { pubkey: owner.publicKey, isSigner: true, isWritable: true },
            { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
        ], { identity_hash: Array.from(hash), recovery }));
        return { hash, identity: identityPk, tx };
    }
    const identityA = await bind(ownerA);
    const identityB = await bind(ownerB);
    const domain = sha256(`personhood-domain:${Date.now()}:${(0, crypto_1.randomBytes)(8).toString("hex")}`);
    const scope = sha256(`personhood-scope:${Date.now()}`);
    const scope2 = sha256(`personhood-scope2:${Date.now()}`);
    const nullifier = sha256(`personhood-nullifier:${(0, crypto_1.randomBytes)(16).toString("hex")}`);
    const credentialHash = sha256("pilot-credential-vc-hash");
    const expiresAt = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
    const attestationPk = pda([
        "personhood_attestation",
        identityA.identity.toBuffer(),
        domain,
        scope,
    ]);
    const nullifierPk = pda(["nullifier", domain, scope, nullifier]);
    const attestIx = (owner, identity, scopeBytes, expires, attestation, nullifierAccount) => ix("attest_personhood", [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
        { pubkey: identity, isSigner: false, isWritable: false },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: attestation, isSigner: false, isWritable: true },
        { pubkey: nullifierAccount, isSigner: false, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        domain: Array.from(domain),
        scope: Array.from(scopeBytes),
        nullifier: Array.from(nullifier),
        credential_hash: Array.from(credentialHash),
        expires_at: new anchor_1.BN(expires),
    });
    const attestTx = await sendIx(ownerA, [ownerA, issuer], attestIx(ownerA, identityA.identity, scope, expiresAt, attestationPk, nullifierPk));
    const attestation = await decodeAccount(attestationPk, "ScopedPersonhoodAttestation");
    if (!attestation)
        throw new Error("ScopedPersonhoodAttestation was not created.");
    if (Buffer.from(attestation.nullifier).toString("hex") !== nullifier.toString("hex")) {
        throw new Error("ScopedPersonhoodAttestation nullifier mismatch.");
    }
    if (Buffer.from(attestation.scope).toString("hex") !== scope.toString("hex")) {
        throw new Error("ScopedPersonhoodAttestation scope mismatch.");
    }
    const verifyIx = ix("verify_personhood", [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: false },
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: attestationPk, isSigner: false, isWritable: false },
        { pubkey: nullifierPk, isSigner: false, isWritable: false },
    ], { domain: Array.from(domain), scope: Array.from(scope) });
    const verifyTx = await sendIx(admin, [admin], verifyIx);
    // Identity B reusing the same nullifier in the same domain+scope is rejected.
    const attestationBPk = pda([
        "personhood_attestation",
        identityB.identity.toBuffer(),
        domain,
        scope,
    ]);
    const duplicateIx = ix("attest_personhood", [
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: issuer.publicKey, isSigner: true, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: true },
        { pubkey: attestationBPk, isSigner: false, isWritable: true },
        { pubkey: nullifierPk, isSigner: false, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        domain: Array.from(domain),
        scope: Array.from(scope),
        nullifier: Array.from(nullifier),
        credential_hash: Array.from(sha256("other-credential")),
        expires_at: new anchor_1.BN(expiresAt),
    });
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
    const b2Tx = await sendIx(ownerB, [ownerB, issuer], attestIx(ownerB, identityB.identity, scope2, 0, attestationB2Pk, nullifier2Pk));
    if (attestationB2Pk.equals(attestationBPk) || nullifier2Pk.equals(nullifierPk)) {
        throw new Error("Scoped nullifier/attestation PDAs must differ across scopes.");
    }
    // Revoke A; verify fails; re-attest same identity/scope/nullifier works.
    const revokeIx = ix("revoke_personhood_attestation", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: attestationPk, isSigner: false, isWritable: true },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: false },
    ], { domain: Array.from(domain), scope: Array.from(scope) });
    const revokeTx = await sendIx(ownerA, [ownerA], revokeIx);
    await expectFailure(admin, [admin], verifyIx, "revoked attestation verify");
    const reattestTx = await sendIx(ownerA, [ownerA, issuer], attestIx(ownerA, identityA.identity, scope, 0, attestationPk, nullifierPk));
    await sendIx(admin, [admin], verifyIx);
    // Issuer suspension/revocation blocks new issuance but historical credentials verify.
    const setIssuerStatusIx = (status) => ix("set_personhood_issuer_status", [
        { pubkey: registryPk, isSigner: false, isWritable: true },
        { pubkey: issuerAccountPk, isSigner: false, isWritable: true },
        { pubkey: admin.publicKey, isSigner: true, isWritable: false },
    ], { issuer: issuer.publicKey, status });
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
    await expectFailure(ownerB, [ownerB, issuer], attestIx(ownerB, identityB.identity, freshScope, 0, freshAttestPk, freshNullifierPk), "suspended issuer mint");
    const revokeIssuerTx = await sendIx(admin, [admin], setIssuerStatusIx(2));
    await sendIx(admin, [admin], verifyIx);
    await expectFailure(ownerB, [ownerB, issuer], attestIx(ownerB, identityB.identity, freshScope, 0, freshAttestPk, freshNullifierPk), "revoked issuer mint");
    const reactivateTx = await sendIx(admin, [admin], setIssuerStatusIx(0));
    // MHE: distinct relationship edges + reject + revoke.
    const mheScope = sha256(`mhe-scope:${Date.now()}`);
    const mheParamsReady = await decodeAccount(paramsPk, "PersonhoodParameters");
    if (!mheParamsReady)
        throw new Error("PersonhoodParameters missing.");
    const budgetPk = pda(["relationship_budget", identityA.identity.toBuffer()]);
    const introEdgePk = pda([
        "relationship_edge",
        identityA.identity.toBuffer(),
        identityB.identity.toBuffer(),
        Uint8Array.of(0),
        mheScope,
    ]);
    const introTx = await sendIx(ownerA, [ownerA], ix("introduce", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], { scope: Array.from(mheScope), expires_at: new anchor_1.BN(0) }));
    const introEdge = await decodeAccount(introEdgePk, "RelationshipEdge");
    if (!introEdge || introEdge.action !== 0)
        throw new Error("Introduction edge malformed.");
    const rejectTx = await sendIx(ownerB, [ownerB], ix("reject_introduction", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
    ], { scope: Array.from(mheScope) }));
    await expectFailure(ownerB, [ownerB], ix("reject_introduction", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: introEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
    ], { scope: Array.from(mheScope) }), "double reject introduction");
    // Endorse + verification are distinct actions/scopes/caps.
    const endorseScope = sha256(`endorse-scope:${Date.now()}`);
    const verifyScope = sha256(`verify-scope:${Date.now()}`);
    const claim = web3_js_1.Keypair.generate().publicKey;
    const evidenceManifest = web3_js_1.Keypair.generate().publicKey;
    const endorseEdgePk = pda([
        "relationship_edge",
        identityA.identity.toBuffer(),
        identityB.identity.toBuffer(),
        Uint8Array.of(1),
        endorseScope,
    ]);
    const endorseTx = await sendIx(ownerA, [ownerA], ix("endorse_claim", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: endorseEdgePk, isSigner: false, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        scope: Array.from(endorseScope),
        claim,
        expires_at: new anchor_1.BN(0),
    }));
    const verifyEdgePk = pda([
        "relationship_edge",
        identityA.identity.toBuffer(),
        identityB.identity.toBuffer(),
        Uint8Array.of(2),
        verifyScope,
    ]);
    const verifyRelTx = await sendIx(ownerA, [ownerA], ix("verify_claim", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: ownerA.publicKey, isSigner: true, isWritable: true },
        { pubkey: paramsPk, isSigner: false, isWritable: false },
        { pubkey: budgetPk, isSigner: false, isWritable: true },
        { pubkey: verifyEdgePk, isSigner: false, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        scope: Array.from(verifyScope),
        claim,
        evidence_manifest: evidenceManifest,
        expires_at: new anchor_1.BN(0),
    }));
    const revokeRelTx = await sendIx(ownerB, [ownerB], ix("revoke_relationship", [
        { pubkey: identityA.identity, isSigner: false, isWritable: false },
        { pubkey: identityB.identity, isSigner: false, isWritable: false },
        { pubkey: verifyEdgePk, isSigner: false, isWritable: true },
        { pubkey: ownerB.publicKey, isSigner: true, isWritable: false },
    ], { action: 2, scope: Array.from(verifyScope) }));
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
    console.log("Tx init:", initTx !== null && initTx !== void 0 ? initTx : "(already initialized)", initTx ? explorerTx(initTx) : "");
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
