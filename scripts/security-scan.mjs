import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { parse } from "dotenv";

// Never print matching secret values. Scan reachable Git blobs, working files and build output.
const git = (...args) =>
  execFileSync("git", args, { maxBuffer: 128 * 1024 * 1024 });
const findings = [];
const rules = [
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["database credential", /mongodb(?:\+srv)?:\/\/[^\s/:]+:[^\s@]+@/],
  [
    "provider token",
    /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{60,}|AKIA[0-9A-Z]{16}|sk_live_[A-Za-z0-9]{20,})/,
  ],
];
let env = {};
try {
  env = parse(await readFile(".env"));
} catch {
  /* CI has no local secrets. */
}
const secrets = Object.entries(env)
  .filter(
    ([k, v]) =>
      /KEY|TOKEN|PASSWORD|SECRET|MONGO_URL/.test(k) &&
      v.length >= 16 &&
      !v.startsWith("mongodb://127.0.0.1"),
  )
  .map(([, v]) => v);
if (env.MONGO_URL) {
  try {
    const password = decodeURIComponent(new URL(env.MONGO_URL).password);
    if (password.length >= 8) secrets.push(password);
  } catch {
    /* URI may use non-URL syntax. */
  }
}
function scan(buffer, location) {
  const text = buffer.toString("utf8");
  for (const [name, regex] of rules)
    if (regex.test(text)) findings.push({ location, rule: name });
  if (secrets.some((secret) => text.includes(secret)))
    findings.push({ location, rule: "matches configured secret (redacted)" });
}
const objects = git("rev-list", "--objects", "--all")
  .toString()
  .trim()
  .split("\n");
const names = new Map(
  objects.map((line) => {
    const [id, ...path] = line.split(" ");
    return [id, path.join(" ")];
  }),
);
const types = execFileSync(
  "git",
  ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
  { input: [...names.keys()].join("\n") + "\n" },
).toString();
let blobs = 0;
for (const line of types.trim().split("\n")) {
  const [id, type] = line.split(" ");
  if (type === "blob") {
    blobs++;
    scan(git("cat-file", "blob", id), `git:${id}:${names.get(id)}`);
  }
}
const files = git(
  "ls-files",
  "-z",
  "--cached",
  "--others",
  "--exclude-standard",
)
  .toString()
  .split("\0")
  .filter(Boolean);
for (const file of files) {
  if (/(?:^|\/)\.env(?:\.|$)/.test(file) && file !== ".env.example")
    findings.push({ location: file, rule: "tracked environment file" });
  try {
    scan(await readFile(file), `working:${file}`);
  } catch {
    /* deleted working file */
  }
}
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    const file = dir + "/" + e.name;
    if (e.isDirectory()) count += await walk(file);
    else {
      scan(await readFile(file), `bundle:${file}`);
      count++;
    }
  }
  return count;
}
let bundleFiles = 0;
try {
  bundleFiles = await walk("apps/web/dist");
} catch {
  throw new Error("Build frontend before running the security scan");
}
console.log(
  JSON.stringify(
    {
      reachableGitBlobs: blobs,
      workingFiles: files.length,
      bundleFiles,
      findings,
    },
    null,
    2,
  ),
);
if (findings.length) process.exitCode = 1;
