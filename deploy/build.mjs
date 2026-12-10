import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";

await rm(new URL("../dist/", import.meta.url), { recursive: true, force: true });
await mkdir(new URL("../dist/data/", import.meta.url), { recursive: true });

const assets = [
  "index.html", "styles.css", "app.js", "engine.mjs", "definitions.mjs", "sw.js",
  "manifest.webmanifest", "brand-logo.png", "icon-192.png", "icon-512.png",
  "data/words.txt", "data/word-list-license.txt", "data/definitions.json", "data/definitions-license.txt",
  "data/wiktionary-definitions.json", "data/wiktionary-license.txt"
];
for (const asset of assets) {
  await cp(new URL(`../${asset}`, import.meta.url), new URL(`../dist/${asset}`, import.meta.url));
}
const indexUrl = new URL("../dist/index.html", import.meta.url);
const html = await readFile(indexUrl, "utf8");
const version = html.match(/id="app-version">v(\d+\.\d+\.\d+)</)?.[1];
const timeMarker = '<time id="app-updated" datetime="">development build</time>';
if (!version || !html.includes(timeMarker)) throw new Error("Missing build version or update-time marker.");
const builtAt = new Date().toISOString();
await writeFile(indexUrl, html.replace(timeMarker,
  `<time id="app-updated" datetime="${builtAt}">${builtAt.replace("T", " ").replace("Z", " UTC")}</time>`));
const workerUrl = new URL("../dist/sw.js", import.meta.url);
const worker = await readFile(workerUrl, "utf8");
if (!/^const CACHE = "wordwell-local-[^"]+";/m.test(worker)) throw new Error("Missing service-worker cache marker.");
await writeFile(workerUrl, worker.replace(/^const CACHE = "wordwell-local-[^"]+";/m,
  `const CACHE = "wordwell-local-${version}-${builtAt}";`));
const manifest = JSON.parse(await readFile(new URL("../dist/manifest.webmanifest", import.meta.url), "utf8"));
for (const icon of manifest.icons) {
  if (!assets.includes(icon.src)) throw new Error(`Missing install icon: ${icon.src}`);
}
console.log(`Built v${version} at ${builtAt}: ${assets.length} production assets in dist/.`);
