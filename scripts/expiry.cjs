const a = require("node:assert/strict"),
  { login } = require("./rehearsal.cjs");
async function main() {
  const base = process.env.BASE_URL || "http://127.0.0.1:8080",
    seconds = Number(process.env.SESSION_SECONDS || 3),
    token = await login("critic"),
    call = () =>
      fetch(base + "/api/show/expiry", {
        headers: { Authorization: "Bearer " + token },
      });
  a.equal((await call()).status, 200);
  await new Promise((r) => setTimeout(r, (seconds + 1) * 1000));
  a.equal((await call()).status, 401);
  console.log(
    JSON.stringify({ initial: 200, afterSeconds: seconds + 1, expired: 401 }),
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
