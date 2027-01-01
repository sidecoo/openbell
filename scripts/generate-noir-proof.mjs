/**
 * OpenBell Preset #9200004 — Real Noir 1.0 UltraHonk ZK Proof Generator (WSL nargo + bb -t evm)
 *
 * Generates genuine EVM-verifiable UltraHonk proofs for `circuits/allowlist/src/main.nr`
 * bound strictly to `(root, token, bidder, nullifier)`.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { toFieldHex } from "./build-allowlist-and-proofs.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CIRCUIT_DIR = path.resolve(REPO_ROOT, "circuits/allowlist");

function winToWslPath(p) {
  const norm = path.resolve(p).replace(/\\/g, "/");
  return norm.replace(/^([A-Za-z]):/, (_, d) => `/mnt/${d.toLowerCase()}`);
}

/**
 * Generate a real Noir UltraHonk proof for EVM (`HonkVerifier.verify(proof, publicInputs)`).
 * Returns `{ proofHex, publicInputs: [root, token, bidder, nullifier], proveMs }`.
 */
export function generateNoirAllowlistProof({
  memberId,
  secret,
  path: merklePath,
  index,
  root,
  token,
  bidder,
  nullifier,
}) {
  const t0 = Date.now();
  const proverToml = [
    `member_id = "${toFieldHex(memberId)}"`,
    `secret = "${toFieldHex(secret)}"`,
    `path = [${merklePath.map((x) => `"${toFieldHex(x)}"`).join(", ")}]`,
    `index = "${BigInt(index).toString()}"`,
    `root = "${toFieldHex(root)}"`,
    `token = "${toFieldHex(token)}"`,
    `bidder = "${toFieldHex(bidder)}"`,
    `nullifier = "${toFieldHex(nullifier)}"`,
    "",
  ].join("\n");

  const proverPath = path.join(CIRCUIT_DIR, "Prover.toml");
  fs.writeFileSync(proverPath, proverToml);

  const wslCircuit = winToWslPath(CIRCUIT_DIR);
  const cmd = [
    'export PATH="$HOME/.nargo/bin:$HOME/.bb:$PATH"',
    `cd "${wslCircuit}"`,
    "nargo execute witness >/dev/null",
    "bb prove -b target/openbell_allowlist.json -w target/witness.gz -k target/vk -o target/proof_out -t evm --verify >/dev/null",
  ].join(" && ");

  execFileSync("wsl", ["-e", "bash", "-c", cmd], { stdio: "pipe" });

  const proofBin = fs.readFileSync(path.join(CIRCUIT_DIR, "target/proof_out/proof"));
  const proofHex = "0x" + proofBin.toString("hex");
  return {
    proofHex,
    proofBytes: proofBin.length,
    publicInputs: [toFieldHex(root), toFieldHex(token), toFieldHex(bidder), toFieldHex(nullifier)],
    proveMs: Date.now() - t0,
  };
}
