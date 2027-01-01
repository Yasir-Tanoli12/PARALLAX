// Package the exact submitted source plus actual evidence, without secrets/builds.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const root = process.cwd(),
  target = path.resolve(process.argv[2] || "../241919.zip");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "parallax-submit-")),
  stage = path.join(temp, "Parallax");
fs.mkdirSync(stage);
const manifest = fs
  .readFileSync("MANIFEST.txt", "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((x) => x.split(" | ")[2]);
const secretValues = fs.existsSync(".env")
  ? fs
      .readFileSync(".env", "utf8")
      .split(/\r?\n/)
      .map((x) => x.slice(x.indexOf("=") + 1))
      .filter((x) => x.length >= 12)
  : [];
const textTypes =
  /\.(json|jsonl|txt|md|csv|tap|log|yml|yaml|js|cjs|ts|jsx|html|css|sql)$/i;
const secretName =
  /(^|\/)(\.env(?:\..*)?|\.git|node_modules|dist|public|.*\.dump|.*\.sqlite.*|.*\.pem|.*\.key|.*\btoken[s]?\.txt|.*\bpassword[s]?\.txt)(\/|$)/i;
function copy(rel) {
  if (!rel || secretName.test(rel) || rel.startsWith("/") || rel.includes(".."))
    return;
  const from = path.join(root, rel),
    dest = path.join(stage, rel);
  if (!fs.existsSync(from) || !fs.statSync(from).isFile()) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (textTypes.test(rel) && rel.startsWith("exports/")) {
    let v = fs.readFileSync(from, "utf8");
    for (const secret of secretValues) v = v.split(secret).join("[REDACTED]");
    v = v.replace(
      /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      "[REDACTED JWT]",
    );
    fs.writeFileSync(dest, v);
  } else fs.copyFileSync(from, dest);
}
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const x of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.posix.join(dir, x.name);
    if (secretName.test(p) || x.isSymbolicLink()) continue;
    if (x.isDirectory()) walk(p);
    else if (/\.(json|jsonl|txt|md|csv|tap|log|png|jpg|jpeg|pdf)$/i.test(p))
      copy(p);
  }
}
for (const file of manifest) copy(file);
walk("exports");
const summary = fs.existsSync("exports/lab-session.json")
  ? JSON.parse(fs.readFileSync("exports/lab-session.json"))
  : { note: "No lab-session evidence present" };
const refs = {
  repository: "https://github.com/Yasir-Tanoli12/PARALLAX",
  release: process.argv[3] || "Not supplied",
  digest: process.argv[4] || "Not supplied",
  lab: summary,
  note: "Only completed lab phases are verified; actual GitHub approvals/checks must be evidenced separately.",
};
fs.writeFileSync(
  path.join(stage, "docs", "SUBMISSION-REFERENCES.json"),
  JSON.stringify(refs, null, 2),
);
function files(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((x) =>
      x.isDirectory()
        ? files(path.join(dir, x.name))
        : [path.join(dir, x.name)],
    );
}
const lines = files(stage)
  .sort()
  .map((f) => {
    const b = fs.readFileSync(f);
    return (
      crypto.createHash("sha256").update(b).digest("hex") +
      " | " +
      b.length +
      " | " +
      path.relative(stage, f).split(path.sep).join("/")
    );
  });
fs.writeFileSync(
  path.join(stage, "MANIFEST.txt"),
  "SHA256 | bytes | path (manifest excludes itself)\n" +
    lines.join("\n") +
    "\n",
);
try {
  const zip = spawnSync("tar", ["-a", "-cf", target, "-C", temp, "Parallax"], {
    encoding: "utf8",
  });
  if (zip.status !== 0)
    throw Error(zip.stderr || zip.error?.message || "Archive creation failed");
  const check = spawnSync("tar", ["-tf", target], { encoding: "utf8" });
  if (check.status !== 0 || !check.stdout.includes("Parallax/MANIFEST.txt"))
    throw Error("Archive verification failed");
  console.log(
    "Created " +
      target +
      " with " +
      lines.length +
      " files. Evidence and references reflect only supplied actual runs.",
  );
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
