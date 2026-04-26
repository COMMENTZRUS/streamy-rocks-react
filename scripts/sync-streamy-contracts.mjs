import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const repoRoot = resolve(process.cwd());
const sourceRoot = resolve(
  process.env.STREAMY_OS_CONTRACTS_DIR ??
    "..",
  "streamy-os",
  "contracts",
  "ecosystem",
  "v1",
);
const targetRoot = resolve(repoRoot, "contracts", "ecosystem", "v1");

if (!existsSync(sourceRoot)) {
  console.error(`Could not find streamy-os contracts at: ${sourceRoot}`);
  console.error(
    "Set STREAMY_OS_CONTRACTS_DIR to the absolute path of streamy-os/contracts if needed.",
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
