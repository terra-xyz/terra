// RFC-005 slash/appeal dry-run script.
// Reconciles the on-chain pattern-based graduated tiers (what actually runs)
// vs the RFC-005 simple pinned model (10% first offense / 100% repeat).
//
// Run: node scripts/rfc005-dry-run.mjs
//
// Offense kinds: 0=equivocation, 1=liveness, 2=collusion.
// offenses = [equivocation_count, liveness_count, collusion_count, 0].

const OFFENSE_KINDS = {
  0: "equivocation",
  1: "liveness",
  2: "collusion",
};

// ---------------------------------------------------------------------------
// RFC-005 simple pinned model (spec / legacy constants).
// ---------------------------------------------------------------------------
const RFC_FIRST_OFFENSE_BPS = 1000; // 10%
const RFC_REPEAT_OFFENSE_BPS = 10000; // 100%

function rfc005SlashBps(offenses, offenseKind) {
  // RFC-005 simple: first offense of any type = 10%; anything beyond = 100%.
  const total = offenses.reduce((a, b) => a + b, 0);
  return total === 0 ? RFC_FIRST_OFFENSE_BPS : RFC_REPEAT_OFFENSE_BPS;
}

// ---------------------------------------------------------------------------
// On-chain pattern-based graduated tiers (compute_pattern_slash_bps).
// ---------------------------------------------------------------------------
const PATTERN_FIRST_OFFENSE_BPS = 500; // 5%
const PATTERN_SAME_TYPE_REPEAT_BPS = 2000; // 20%
const PATTERN_MULTIPLE_TYPES_BPS = 3500; // 35%
const PATTERN_SAME_TYPE_THRESHOLD_BPS = 6000; // 60%
const PATTERN_MAX_BPS = 10000; // 100%

function onChainSlashBps(offenses, offenseKind) {
  const total = offenses.reduce((a, b) => a + b, 0);

  let distinctTypes = 0;
  for (let i = 0; i <= 2; i++) {
    const count = i === offenseKind ? offenses[i] + 1 : offenses[i];
    if (count > 0) distinctTypes += 1;
  }

  const sameTypeCount = offenses[offenseKind] + 1;

  // Tier 1: 4+ total OR 3+ distinct types -> 100%.
  if (total >= 4 || distinctTypes >= 3) return PATTERN_MAX_BPS;
  // Tier 2: 3+ of same type -> 60%.
  if (sameTypeCount >= 3) return PATTERN_SAME_TYPE_THRESHOLD_BPS;
  // Tier 3: 2+ different types -> 35%.
  if (distinctTypes >= 2) return PATTERN_MULTIPLE_TYPES_BPS;
  // Tier 4: repeat of same type -> 20%.
  if (sameTypeCount >= 2) return PATTERN_SAME_TYPE_REPEAT_BPS;
  // Tier 5: first offense -> 5%.
  return PATTERN_FIRST_OFFENSE_BPS;
}

// ---------------------------------------------------------------------------
// Scenarios to simulate.
// Each: validator stake, offense kind, prior offenses, scenario name.
// ---------------------------------------------------------------------------
const SCENARIOS = [
  {
    name: "Validator A first-ever equivocation",
    offenseKind: 0,
    offenses: [0, 0, 0, 0],
    stakeLamports: 10_000_000_000, // 10 SOL
  },
  {
    name: "Validator A repeats equivocation (2nd same type)",
    offenseKind: 0,
    offenses: [1, 0, 0, 0],
    stakeLamports: 10_000_000_000,
  },
  {
    name: "Validator A third equivocation (3rd same type)",
    offenseKind: 0,
    offenses: [2, 0, 0, 0],
    stakeLamports: 10_000_000_000,
  },
  {
    name: "Validator A switches to liveness (2nd distinct type)",
    offenseKind: 1,
    offenses: [1, 0, 0, 0],
    stakeLamports: 10_000_000_000,
  },
  {
    name: "Validator A adds collusion (3rd distinct type -> max)",
    offenseKind: 2,
    offenses: [1, 1, 0, 0],
    stakeLamports: 10_000_000_000,
  },
  {
    name: "Validator B four total offenses (mixed types -> max)",
    offenseKind: 0,
    offenses: [1, 1, 1, 0],
    stakeLamports: 10_000_000_000,
  },
  {
    name: "Small validator first offense (1 SOL min stake)",
    offenseKind: 0,
    offenses: [0, 0, 0, 0],
    stakeLamports: 1_000_000_000, // 1 SOL
  },
];

function formatBps(bps) {
  const pct = (bps / 100).toFixed(2);
  return `${bps} bps (${pct}%)`;
}

function simulate(offenses, offenseKind, stake) {
  const rfcBps = rfc005SlashBps(offenses, offenseKind);
  const ocBps = onChainSlashBps(offenses, offenseKind);
  const rfcAmt = Math.floor((stake * rfcBps) / 10000);
  const ocAmt = Math.floor((stake * ocBps) / 10000);
  return { rfcBps, ocBps, rfcAmt, ocAmt };
}

function main() {
  console.log("=".repeat(72));
  console.log("RFC-005 slash/appeal dry-run — model reconciliation");
  console.log("=".repeat(72));
  console.log();
  console.log(
    "RFC-005 simple model (spec constants): first offense 10% / repeat 100%",
  );
  console.log(
    "On-chain pattern tiers:               first 5% / repeat-same 20% / mixed 35% / 3x-same 60% / max 100%",
  );
  console.log();
  console.log(
    "On-chain uses compute_pattern_slash_bps at slash time; the simple pinned",
    "constants (FIRST_OFFENSE_SLASH_BPS=1000, REPEAT_OFFENSE_SLASH_BPS=10000)",
    "are NOT invoked. This is the Q-006 RFC-005 mismatch.",
  );
  console.log();

  let totalDivergence = 0;
  let divergingScenarios = 0;

  console.log(
    `${"Scenario".padEnd(44)} | ${"RFC-005".padEnd(14)} | ${"On-chain".padEnd(14)} | ${"Δ stake slashed".padEnd(18)} | Diverge`,
  );
  console.log("-".repeat(104));

  for (const s of SCENARIOS) {
    const offenses = [...s.offenses];
    const { rfcBps, ocBps, rfcAmt, ocAmt } = simulate(
      offenses,
      s.offenseKind,
      s.stakeLamports,
    );
    const diverge = rfcBps !== ocBps;
    if (diverge) {
      divergingScenarios += 1;
      totalDivergence += Math.abs(ocAmt - rfcAmt);
    }
    const kindName = OFFENSE_KINDS[s.offenseKind];
    const label = `${s.name} [${kindName}]`;
    const delta = (ocAmt - rfcAmt).toLocaleString();
    const deltaSign = ocAmt >= rfcAmt ? "+" : "-";
    console.log(
      `${label.padEnd(44)} | ${formatBps(rfcBps).padEnd(14)} | ${formatBps(
        ocBps,
      ).padEnd(14)} | ${deltaSign}${delta.padStart(14)} lamports | ${diverge ? "YES" : "no"}`,
    );
  }

  console.log("-".repeat(104));
  console.log();
  console.log(
    `Diverging scenarios: ${divergingScenarios}/${SCENARIOS.length}`,
  );
  console.log(
    `Cumulative stake difference across scenarios: ${totalDivergence.toLocaleString()} lamports`,
  );
  console.log();

  // Appeal window implications.
  console.log("Appeal window & review-period implications:");
  console.log(
    "  - APPEAL_WINDOW_SECS   = 7 days  (offender gets full window before funds move on appeal-uphold)",
  );
  console.log(
    "  - REVIEW_PERIOD_SECS   = 24 h    (settlement effective only after review period)",
  );
  console.log(
    "  - REPORTER_BOND_BPS    = 1%     (100 bps of potential slash; confiscated on admin dismiss)",
  );
  console.log(
    "  - Dismiss decrements the offense counter (prevents false-report tier poisoning).",
  );
  console.log();
  console.log("Remediation recommendation:");
  console.log(
    "  1. Align RFC-005 text with the on-chain pattern tiers (5%/20%/35%/60%/100%)",
    "     OR",
  );
  console.log(
    "     add a `slash_mode` switch (simple vs pattern) gated behind a governance proposal.",
  );
  console.log(
    "  2. Keep FIRST_OFFENSE_SLASH_BPS/REPEAT_OFFENSE_SLASH_BPS pinned as a simple-mode fallback",
    "     for devnet / regulated regions.",
  );
  console.log(
    "  3. Run the dry-run against mainnet validator offense history before cutover;",
    "     no validator should move tiers unexpectedly.",
  );
  console.log();
  console.log("=".repeat(72));
  console.log("Dry-run complete.");
}

main();
