"use strict";
/*
 * Génère les images d'aperçu pour les réseaux sociaux (1200 × 630) :
 * capture de scripts/partage/*.html dans Chrome headless, servies par le
 * serveur de développement pour que les polices du site se chargent.
 * Usage : node scripts/partage.js   (make partage)
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createServer } = require("./serve.js");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "partage");
const IMAGES = ["accueil", "tirage"];
const CHROME = [
  process.env.CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => p && fs.existsSync(p));

function capture(url, file) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "sous-le-sapin-partage-"));
  const args = [
    "--headless=new",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--window-size=1200,630",
    // Laisse le temps aux polices et à decor.js avant la capture.
    "--virtual-time-budget=3000",
    `--screenshot=${file}`,
    ...(process.env.CI ? ["--no-sandbox"] : []),
    url,
  ];
  return new Promise((resolve, reject) =>
    execFile(CHROME, args, (err, stdout, stderr) => {
      fs.rmSync(profile, { recursive: true, force: true });
      err ? reject(new Error(stderr || err.message)) : resolve();
    }),
  );
}

async function main() {
  if (!CHROME) throw new Error("Chrome introuvable (CHROME_PATH=… pour l'indiquer)");
  fs.mkdirSync(OUT, { recursive: true });
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/scripts/partage/`;
  try {
    for (const name of IMAGES) {
      const file = path.join(OUT, `${name}.png`);
      await capture(`${base}${name}.html`, file);
      console.log(`✓ ${path.relative(ROOT, file)}`);
    }
  } finally {
    server.close();
  }
}

main().catch((e) => {
  console.error("✗ " + e.message);
  process.exit(1);
});
