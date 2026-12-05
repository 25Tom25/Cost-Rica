// Bundles everything in public/ into dist/_worker.js (Cloudflare Pages advanced mode).
// Needed because the sandbox proxy blocks Pages' separate asset-upload step.
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "public");
const OUT = path.join(__dirname, "dist");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
};
const NO_CACHE = new Set(["/index.html", "/sw.js", "/config.js", "/app.js", "/style.css", "/manifest.webmanifest"]);

const files = {};
for (const name of fs.readdirSync(SRC)) {
  const ext = path.extname(name);
  if (!TYPES[ext]) continue;
  files["/" + name] = { type: TYPES[ext], b64: fs.readFileSync(path.join(SRC, name)).toString("base64") };
}

const worker = `const FILES = ${JSON.stringify(files)};
const NO_CACHE = new Set(${JSON.stringify([...NO_CACHE])});
const decoded = {};
function body(p) {
  if (!decoded[p]) decoded[p] = Uint8Array.from(atob(FILES[p].b64), (c) => c.charCodeAt(0));
  return decoded[p];
}
export default {
  async fetch(request) {
    const url = new URL(request.url);
    let p = url.pathname === "/" ? "/index.html" : url.pathname;
    if (!FILES[p]) return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const headers = {
      "content-type": FILES[p].type,
      "cache-control": NO_CACHE.has(p) ? "no-cache" : "public, max-age=86400",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex, nofollow",
    };
    return new Response(request.method === "HEAD" ? null : body(p), { headers });
  },
};
`;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "_worker.js"), worker);
console.log("dist/_worker.js written:", Object.keys(files).length, "files,", worker.length, "bytes");
