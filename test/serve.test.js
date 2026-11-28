"use strict";
/* Le serveur de développement ne sert que les fichiers du dépôt, jamais .git ni l'extérieur. */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createServer } = require("../scripts/serve.js");

function get(port, rawPath) {
  return new Promise((resolve, reject) => {
    // Requête brute : le chemin n'est pas normalisé par le client.
    const req = http.request({ host: "127.0.0.1", port, path: rawPath, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end();
  });
}

test("serveur de dev : fichiers du site servis, traversée et fichiers cachés refusés", async (t) => {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const port = server.address().port;

  assert.equal(await get(port, "/"), 200);
  assert.equal(await get(port, "/tirage.html"), 200);
  assert.equal(await get(port, "/vendor/alpine-3.14.9.min.js"), 200);

  for (const p of [
    "/../../../../etc/passwd",
    "/..%2f..%2f..%2f..%2fetc%2fpasswd",
    "/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
    "/vendor/../../etc/passwd",
    "/.git/config",
    "/.github/workflows/pages.yml",
    "/%2egit/HEAD",
    "/index.html%00.js",
    "/%E0%A4%A",
  ]) {
    const status = await get(port, p);
    assert.ok(status === 404 || status === 400, `${p} → ${status}`);
  }
});
