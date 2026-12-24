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
 * P0 Claims Board end-to-end smoke (one command).
 *
 * Generates three fresh keypairs (owner + two independent validators), funds
 * them from the configured payer, then on the target cluster:
 *   1. registers a parcel + creates a claim;
 *   2. hashes one evidence artifact in Node and anchors its Evidence,
 *      EvidenceManifest and EvidenceArtifact PDAs;
 *   3. proves the owner cannot review their own claim (program rejection);
 *   4. records one approval (claim stays PENDING) and a second approval from
 *      a distinct validator (claim becomes VERIFIED).
 *
 * Usage:
 *   TERRA_RPC_URL=https://api.devnet.solana.com \
 *   TERRA_PAYER_KEYPAIR=/path/to/funded-keypair.json \
 *   ./scripts/claims-e2e.sh
 *
 * Optional:
 *   TERRA_PROGRAM_ID     defaults to the devnet program id
 *   IPFS_API_URL         Kubo-compatible /api/v0/add endpoint; when set the
 *                        evidence bytes are uploaded and the IPFS URL anchored.
 *                        Otherwise the script explicitly anchors a local-preview
 *                        reference and prints a notice.
 *
 * Secret key material is never printed.
 */
const anchor_1 = require("@coral-xyz/anchor");
const web3_js_1 = require("@solana/web3.js");
const crypto_1 = require("crypto");
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const PROGRAM_ID = new web3_js_1.PublicKey((_a = process.env.TERRA_PROGRAM_ID) !== null && _a !== void 0 ? _a : "GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage");
const RPC_URL = (_c = (_b = process.env.TERRA_RPC_URL) !== null && _b !== void 0 ? _b : process.env.ANCHOR_PROVIDER_URL) !== null && _c !== void 0 ? _c : "https://api.devnet.solana.com";
const IDL_PATH = path.join(__dirname, "..", "idl", "terra_registry.json");
const CONNECTION = new web3_js_1.Connection(RPC_URL, "confirmed");
const coder = new anchor_1.BorshCoder(JSON.parse(fs.readFileSync(IDL_PATH, "utf-8")));
const enc = new TextEncoder();
const sha256 = (input) => (0, crypto_1.createHash)("sha256")
    .update(typeof input === "string" ? Buffer.from(input) : Buffer.from(input))
    .digest();
function pda(seeds) {
    return web3_js_1.PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" ? Buffer.from(s) : Buffer.from(s))), PROGRAM_ID)[0];
}
function ix(name, keys, args) {
    return {
        programId: PROGRAM_ID,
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
    var _a, _b;
    const configured = (_b = (_a = process.env.TERRA_PAYER_KEYPAIR) !== null && _a !== void 0 ? _a : process.env.TERRA_DEPLOY_KEYPAIR) !== null && _b !== void 0 ? _b : path.join(os.homedir(), ".config", "solana", "id.json");
    if (fs.existsSync(configured)) {
        const bytes = JSON.parse(fs.readFileSync(configured, "utf-8"));
        return web3_js_1.Keypair.fromSecretKey(Uint8Array.from(bytes));
    }
    if (process.env.TERRA_E2E_ALLOW_EPHEMERAL_PAYER === "1") {
        return web3_js_1.Keypair.generate();
    }
    throw new Error(`No funded payer keypair found at ${configured}. Set TERRA_PAYER_KEYPAIR (or TERRA_DEPLOY_KEYPAIR) to a funded cluster keypair.`);
}
async function ensureFunded(connection, payer, target, sol) {
    const needed = Math.floor(sol * web3_js_1.LAMPORTS_PER_SOL);
    const balance = await connection.getBalance(target.publicKey);
    if (balance >= needed)
        return;
    if (target.publicKey.equals(payer.publicKey))
        return;
    const signers = target.publicKey.equals(payer.publicKey) ? [payer] : [payer];
    const tx = new web3_js_1.Transaction().add(web3_js_1.SystemProgram.transfer({
        fromPubkey: payer.publicKey,
        toPubkey: target.publicKey,
        lamports: needed - balance,
    }));
    await (0, web3_js_1.sendAndConfirmTransaction)(connection, tx, signers, { commitment: "confirmed" });
}
async function decodeAccount(connection, address, name = "Claim") {
    const info = await connection.getAccountInfo(address);
    if (!info)
        return null;
    return coder.accounts.decode(name, info.data);
}
async function uploadEvidenceIfConfigured(bytes, filename) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    const hash = (0, crypto_1.createHash)("sha256").update(bytes).digest("hex");
    const ipfsApi = ((_b = (_a = process.env.IPFS_API_URL) !== null && _a !== void 0 ? _a : process.env.VITE_IPFS_API_URL) !== null && _b !== void 0 ? _b : "").trim();
    if (ipfsApi) {
        const endpoint = /\/api\/v0\/add$/.test(ipfsApi)
            ? `${ipfsApi}?pin=true`
            : `${ipfsApi.replace(/\/+$/, "")}/api/v0/add?pin=true`;
        const form = new FormData();
        const ab = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(ab).set(bytes);
        form.append("file", new Blob([ab], { type: "image/png" }), filename);
        const res = await fetch(endpoint, { method: "POST", body: form });
        if (!res.ok)
            throw new Error(`IPFS upload failed: ${res.status} ${await res.text()}`);
        const body = (await res.json());
        const cid = (_d = (_c = body.Hash) !== null && _c !== void 0 ? _c : body.hash) !== null && _d !== void 0 ? _d : body.cid;
        if (!cid)
            throw new Error("IPFS endpoint returned no CID");
        const gateway = ((_e = process.env.IPFS_GATEWAY_URL) !== null && _e !== void 0 ? _e : "https://ipfs.io").replace(/\/+$/, "");
        return {
            storageReference: `ipfs://${cid}`,
            url: `${gateway}/ipfs/${cid}`,
            notice: null,
        };
    }
    const uploadUrl = ((_g = (_f = process.env.EVIDENCE_UPLOAD_URL) !== null && _f !== void 0 ? _f : process.env.VITE_EVIDENCE_UPLOAD_URL) !== null && _g !== void 0 ? _g : "").trim();
    if (uploadUrl) {
        const res = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                name: filename,
                contentType: "image/png",
                dataBase64: Buffer.from(bytes).toString("base64"),
            }),
        });
        if (!res.ok)
            throw new Error(`evidence upload failed: ${res.status} ${await res.text()}`);
        const body = (await res.json());
        const ref = ((_j = (_h = body.storageReference) !== null && _h !== void 0 ? _h : body.storage_ref) !== null && _j !== void 0 ? _j : (body.cid ? `ipfs://${body.cid}` : "")).trim();
        if (!ref)
            throw new Error("evidence upload endpoint returned no storage reference");
        const gateway = ((_k = process.env.IPFS_GATEWAY_URL) !== null && _k !== void 0 ? _k : "https://ipfs.filebase.io").replace(/\/+$/, "");
        const url = (_l = body.url) !== null && _l !== void 0 ? _l : (ref.startsWith("ipfs://") ? `${gateway}/ipfs/${ref.slice(7)}` : ref);
        return { storageReference: ref, url, notice: null };
    }
    const ref = `local://sha256:${hash}`;
    return {
        storageReference: ref,
        url: ref,
        notice: "IPFS_API_URL not configured: anchoring an explicit local-preview reference (not publicly resolvable).",
    };
}
async function main() {
    const payer = loadPayer();
    const owner = web3_js_1.Keypair.generate();
    const validatorA = web3_js_1.Keypair.generate();
    const validatorB = web3_js_1.Keypair.generate();
    console.log(`RPC: ${RPC_URL}`);
    console.log(`Program: ${PROGRAM_ID.toBase58()}`);
    console.log(`Payer: ${payer.publicKey.toBase58()}`);
    const programInfo = await CONNECTION.getAccountInfo(PROGRAM_ID);
    if (!programInfo) {
        throw new Error(`Program ${PROGRAM_ID.toBase58()} is not deployed on ${RPC_URL}.`);
    }
    await ensureFunded(CONNECTION, payer, payer, 0);
    for (const actor of [owner, validatorA, validatorB]) {
        await ensureFunded(CONNECTION, payer, actor, 0.15);
    }
    // 1. Parcel + Claim
    const ring = [
        [11.5144, 3.8667],
        [11.5151, 3.86665],
        [11.51474, 3.86608],
        [11.5144, 3.8667],
    ];
    const geometryJson = JSON.stringify({ type: "Polygon", coordinates: [ring] });
    const geometryHash = sha256(geometryJson);
    const parcelId = geometryHash;
    const parcelPk = pda(["parcel", parcelId]);
    const ownershipPk = pda(["ownership", parcelPk.toBuffer()]);
    const parcelName = `Claims E2E ${Date.now().toString(36)} · CM`;
    const claimId = sha256(`claims-e2e:${Date.now()}:${(0, crypto_1.randomBytes)(8).toString("hex")}`);
    const statementHash = sha256(JSON.stringify({
        schema: "terra.claim.v1",
        label: parcelName,
        region: "CM",
        geometry_hash: geometryHash.toString("hex"),
    }));
    const claimPk = pda(["claim", parcelPk.toBuffer(), claimId]);
    const evidencePk = pda(["evidence", claimPk.toBuffer(), Uint8Array.of(0)]);
    const manifestPk = pda([
        "claim_evidence_manifest",
        claimPk.toBuffer(),
        owner.publicKey.toBuffer(),
        Uint8Array.of(0),
    ]);
    const artifactPk = pda([
        "evidence_artifact",
        manifestPk.toBuffer(),
        Uint8Array.of(0, 0),
    ]);
    const reviewPk = (reviewer) => pda(["claim_review", claimPk.toBuffer(), reviewer.toBuffer()]);
    const existingParcel = await CONNECTION.getAccountInfo(parcelPk);
    const claimInstructions = [];
    if (!existingParcel) {
        claimInstructions.push(ix("register_parcel", [
            { pubkey: parcelPk, isSigner: false, isWritable: true },
            { pubkey: owner.publicKey, isSigner: true, isWritable: true },
            { pubkey: ownershipPk, isSigner: false, isWritable: true },
            { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
        ], {
            id: Array.from(parcelId),
            name: parcelName,
            geometry_hash: Array.from(geometryHash),
        }));
    }
    claimInstructions.push(ix("create_claim", [
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: parcelPk, isSigner: false, isWritable: false },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        claim_id: Array.from(claimId),
        claim_type: 1,
        statement_hash: Array.from(statementHash),
        parcel_type: 0,
        region: [67, 77],
    }));
    const claimTx = await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(...claimInstructions), [owner], { commitment: "confirmed" });
    // 2. Evidence (hash in Node; optional IPFS upload; dual-write Evidence +
    // claim-bound EvidenceManifest + EvidenceArtifact PDAs)
    const evidenceBytes = new Uint8Array(Buffer.from(`terra claims e2e evidence ${Date.now()} ${(0, crypto_1.randomBytes)(12).toString("hex")}`));
    const evidenceHashHex = (0, crypto_1.createHash)("sha256").update(evidenceBytes).digest("hex");
    const uploaded = await uploadEvidenceIfConfigured(evidenceBytes, "evidence.png");
    if (uploaded.notice)
        console.log(`Evidence notice: ${uploaded.notice}`);
    if (uploaded.storageReference.length > 256) {
        throw new Error("Evidence storage reference exceeds the program's 256-byte limit.");
    }
    const evidenceTx = await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(ix("add_claim_evidence", [
        { pubkey: evidencePk, isSigner: false, isWritable: true },
        { pubkey: manifestPk, isSigner: false, isWritable: true },
        { pubkey: artifactPk, isSigner: false, isWritable: true },
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], {
        evidence_type: 1,
        content_hash: Array.from(Buffer.from(evidenceHashHex, "hex")),
        storage_reference: uploaded.storageReference,
        observed_at: new anchor_1.BN(Math.floor(Date.now() / 1000)),
    })), [owner], { commitment: "confirmed" });
    const manifest = await decodeAccount(CONNECTION, manifestPk, "EvidenceManifest");
    const artifact = await decodeAccount(CONNECTION, artifactPk, "EvidenceArtifact");
    if (!manifest || !artifact) {
        throw new Error("EvidenceManifest/EvidenceArtifact PDAs were not created.");
    }
    if (Number(manifest.artifact_count) !== 1 ||
        Buffer.from(manifest.root_hash).toString("hex") !== evidenceHashHex ||
        Buffer.from(manifest.task_id).toString("hex") !==
            Buffer.from(claimPk.toBytes()).toString("hex")) {
        throw new Error("EvidenceManifest PDA contents do not match claim/hash.");
    }
    if (Number(artifact.artifact_index) !== 0 ||
        Buffer.from(artifact.content_hash).toString("hex") !== evidenceHashHex ||
        String(artifact.storage_reference) !== uploaded.storageReference) {
        throw new Error("EvidenceArtifact PDA contents do not match hash/URL.");
    }
    // 3. Owner self-review must fail on-chain.
    const ownerReviewIx = ix("submit_claim_review", [
        { pubkey: reviewPk(owner.publicKey), isSigner: false, isWritable: true },
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: owner.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], { decision: 0, reason: "owner self review" });
    let ownerRejected = false;
    try {
        await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(ownerReviewIx), [owner], { commitment: "confirmed" });
    }
    catch {
        ownerRejected = true;
    }
    if (!ownerRejected) {
        throw new Error("Owner self-review unexpectedly succeeded; program guard missing.");
    }
    // 4. Validator A approves (1 approval -> PENDING); Validator B approves
    // from a distinct non-owner address (2 approvals -> VERIFIED atomically).
    // Reject-with-reason is covered by the BPF integration test
    // claim_review_owner_guard_reason_reject_and_two_approval_quorum.
    const reviewTxA = await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(ix("submit_claim_review", [
        { pubkey: reviewPk(validatorA.publicKey), isSigner: false, isWritable: true },
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: validatorA.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], { decision: 0, reason: "evidence matches parcel polygon" })), [validatorA], { commitment: "confirmed" });
    let claimAfterA = await decodeAccount(CONNECTION, claimPk);
    if (Number(claimAfterA === null || claimAfterA === void 0 ? void 0 : claimAfterA.status) !== 1 || Number(claimAfterA === null || claimAfterA === void 0 ? void 0 : claimAfterA.attestation_count) !== 1) {
        throw new Error(`Expected one approval to leave claim PENDING (status=1, count=1); claim=${claimPk.toBase58()} got status=${claimAfterA === null || claimAfterA === void 0 ? void 0 : claimAfterA.status} count=${claimAfterA === null || claimAfterA === void 0 ? void 0 : claimAfterA.attestation_count}`);
    }
    const reviewTxB = await (0, web3_js_1.sendAndConfirmTransaction)(CONNECTION, new web3_js_1.Transaction().add(ix("submit_claim_review", [
        { pubkey: reviewPk(validatorB.publicKey), isSigner: false, isWritable: true },
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: validatorB.publicKey, isSigner: true, isWritable: true },
        { pubkey: web3_js_1.SystemProgram.programId, isSigner: false, isWritable: false },
    ], { decision: 0, reason: "independent confirmation" })), [validatorB], { commitment: "confirmed" });
    const claimFinal = await decodeAccount(CONNECTION, claimPk);
    if (Number(claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.attestation_count) !== 2 || Number(claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.status) !== 2) {
        throw new Error(`Expected 2 approvals to VERIFY claim; got count=${claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.attestation_count} status=${claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.status}`);
    }
    console.log("PASS claims e2e");
    console.log("Owner:", owner.publicKey.toBase58());
    console.log("Validator A (approve):", validatorA.publicKey.toBase58());
    console.log("Validator B (approve):", validatorB.publicKey.toBase58());
    console.log("Parcel PDA:", parcelPk.toBase58(), explorerAddress(parcelPk.toBase58()));
    console.log("Claim PDA:", claimPk.toBase58(), explorerAddress(claimPk.toBase58()));
    console.log("Evidence PDA:", evidencePk.toBase58(), explorerAddress(evidencePk.toBase58()));
    console.log("EvidenceManifest PDA:", manifestPk.toBase58(), explorerAddress(manifestPk.toBase58()));
    console.log("EvidenceArtifact PDA:", artifactPk.toBase58(), explorerAddress(artifactPk.toBase58()));
    console.log("Evidence SHA-256:", evidenceHashHex);
    console.log("Evidence URL:", uploaded.url);
    console.log("Review A PDA:", reviewPk(validatorA.publicKey).toBase58());
    console.log("Review B PDA:", reviewPk(validatorB.publicKey).toBase58());
    console.log("Signature claim tx:", claimTx, explorerTx(claimTx));
    console.log("Signature evidence tx:", evidenceTx, explorerTx(evidenceTx));
    console.log("Signature review A tx:", reviewTxA, explorerTx(reviewTxA));
    console.log("Signature review B tx:", reviewTxB, explorerTx(reviewTxB));
    console.log("Owner self-review rejected by program:", ownerRejected);
    console.log("Final claim status:", Number(claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.status), "(2 = VERIFIED)");
    console.log("Final approval count:", Number(claimFinal === null || claimFinal === void 0 ? void 0 : claimFinal.attestation_count));
    console.log(`Public read page: /parcel/${claimPk.toBase58()}`);
}
main().catch((err) => {
    console.error("FAIL claims e2e:", err instanceof Error ? err.message : err);
    process.exit(1);
});
