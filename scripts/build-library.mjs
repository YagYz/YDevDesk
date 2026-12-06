#!/usr/bin/env node
// extensions-library/<id>/ -> site paketleri: <id>-<sürüm>.json ({ manifest, files }) ve index.json.
// Kullanım: node scripts/build-library.mjs [siteDizini]   (veya SITE_DIR ortam değişkeni)
// Çıktı: <siteDizini>/public/extensions/
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BUNDLE = 2 * 1024 * 1024;
const MAX_FILE = 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

function walk(dir, base = "") {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
}

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

export function buildLibrary({ srcDir, outDir }) {
  mkdirSync(outDir, { recursive: true });
  const entries = [];
  for (const id of readdirSync(srcDir).sort()) {
    const dir = join(srcDir, id);
    if (!statSync(dir).isDirectory()) continue;
    if (!SAFE_ID.test(id)) throw new Error(`Geçersiz eklenti klasörü: ${id}`);
    const manifest = JSON.parse(readFileSync(join(dir, "extension.json"), "utf8"));
    if (manifest.id !== id) throw new Error(`${id}: manifest.id (${manifest.id}) klasör adıyla uyuşmuyor`);
    if (!manifest.name || !manifest.version) throw new Error(`${id}: name/version gerekli`);

    const files = {};
    for (const rel of walk(dir)) {
      if (rel === "extension.json") continue;
      const text = readFileSync(join(dir, rel), "utf8");
      if (Buffer.byteLength(text) > MAX_FILE) throw new Error(`${id}/${rel}: 1 MB sınırını aşıyor`);
      files[rel] = text;
    }
    const bytes = Buffer.from(JSON.stringify({ manifest, files }), "utf8");
    if (bytes.length > MAX_BUNDLE) throw new Error(`${id}: paket 2 MB sınırını aşıyor`);
    const url = `${id}-${manifest.version}.json`;
    writeFileSync(join(outDir, url), bytes);

    const servers = asList(manifest.contributes?.languageServer);
    const languages = [...new Set(servers.flatMap((s) => asList(s.languages)))];
    const requires = [...new Set(servers.flatMap((s) => asList(s.requires).map((r) => r.name)))];
    const entry = {
      id,
      name: manifest.name,
      description: manifest.description ?? "",
      author: manifest.author ?? "",
      version: manifest.version,
      url,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      languages,
      requires,
    };
    if (manifest.minAppVersion) entry.minAppVersion = manifest.minAppVersion;
    entries.push(entry);
  }
  const index = { version: 1, extensions: entries };
  writeFileSync(join(outDir, "index.json"), JSON.stringify(index, null, 2) + "\n");
  return index;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const site = process.argv[2] ?? process.env.SITE_DIR;
  if (!site) {
    console.error("Kullanım: node scripts/build-library.mjs <siteDizini>  (veya SITE_DIR)");
    process.exit(1);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const outDir = join(resolve(site), "public", "extensions");
  const index = buildLibrary({ srcDir: join(root, "extensions-library"), outDir });
  console.log(`${index.extensions.length} eklenti -> ${outDir}`);
}
