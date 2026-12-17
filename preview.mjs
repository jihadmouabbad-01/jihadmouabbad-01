// Tiny static server for the local preview page. `npm run preview`, then open
// http://localhost:4173/preview.html
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const types = { ".html": "text/html", ".svg": "image/svg+xml", ".md": "text/markdown", ".json": "application/json" };

createServer(async (req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const rel = urlPath === "/" ? "preview.html" : urlPath.replace(/^\/+/, "");
  const file = path.join(root, rel);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404).end("Not found - run `npm run render` first.");
  }
}).listen(4173, () => console.log("Preview: http://localhost:4173/preview.html"));
