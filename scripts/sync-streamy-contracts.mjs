/**
 * @deprecated Fragile sibling-directory contract copy (`../streamy-os/contracts/ecosystem/v1`).
 * Scheduled for replacement by published `@ftdp/sdk` and `@commentzrus/protocol-sdk` packages
 * once Layer 0/1 SDK publishing is live.
 */
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

console.warn(
  "[DEPRECATED] scripts/sync-streamy-contracts.mjs copies schemas from a sibling streamy-os checkout. Migrate to @ftdp/sdk + @commentzrus/protocol-sdk.",
);

const repoRoot = resolve(process.cwd());
const overrideDir = String(process.env.STREAMY_OS_CONTRACTS_DIR || "").trim();
const sourceRoot = overrideDir
  ? existsSync(resolve(overrideDir, "ecosystem", "v1"))
    ? resolve(overrideDir, "ecosystem", "v1")
    : resolve(overrideDir)
  : resolve(repoRoot, "..", "streamy-os", "contracts", "ecosystem", "v1");

const targetRoot = resolve(repoRoot, "contracts", "ecosystem", "v1");

if (!existsSync(sourceRoot)) {
  console.error(`Could not find streamy-os contracts at: ${sourceRoot}`);
  console.error(
    "Set STREAMY_OS_CONTRACTS_DIR to the absolute path of streamy-os/contracts (or ecosystem/v1) if needed.",
  );
  process.exit(1);
}

mkdirSync(targetRoot, { recursive: true });

cpSync(
  resolve(sourceRoot, "playback-event.schema.json"),
  resolve(targetRoot, "playback-event.schema.json"),
);
cpSync(
  resolve(sourceRoot, "thread-ref.schema.json"),
  resolve(targetRoot, "thread-ref.schema.json"),
);

console.log("Synced streamy-os contracts into web repo.");
