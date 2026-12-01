"use strict";
/*
 * Petit serveur statique pour le développement et les tests, sans dépendance.
 * Usage : node scripts/serve.js [port]   (127.0.0.1 uniquement)
 */
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

function createServer(root = ROOT) {
  return http.createServer((req, res) => {
    let p;
    try {
      p = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    } catch (e) {
      res.writeHead(400).end("requête invalide");
      return;
    }
    if (p.endsWith("/")) p += "index.html";
    const file = path.join(root, path.normalize(p));
    const inside = file === root || file.startsWith(root + path.sep);
    const hidden = path.relative(root, file).split(path.sep).some((part) => part.startsWith("."));
    if (!inside || hidden || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("introuvable");
      return;
    }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  });
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 8000);
  createServer().listen(port, "127.0.0.1", () => {
    console.log(`Sous le sapin : http://127.0.0.1:${port}/  (Ctrl+C pour arrêter)`);
  });
}
