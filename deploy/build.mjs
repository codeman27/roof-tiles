import { cp, mkdir, readFile, rm } from "node:fs/promises";

await rm(new URL("../dist/", import.meta.url), { recursive: true, force: true });
await mkdir(new URL("../dist/data/", import.meta.url), { recursive: true });

const assets = [
  "index.html", "styles.css", "app.js", "engine.mjs", "sw.js",
  "manifest.webmanifest", "brand-logo.png", "icon-192.png", "icon-512.png",
  "data/words.txt", "data/word-list-license.txt"
];
for (const asset of assets) {
  await cp(new URL(`../${asset}`, import.meta.url), new URL(`../dist/${asset}`, import.meta.url));
}
const manifest = JSON.parse(await readFile(new URL("../dist/manifest.webmanifest", import.meta.url), "utf8"));
for (const icon of manifest.icons) {
  if (!assets.includes(icon.src)) throw new Error(`Missing install icon: ${icon.src}`);
}
console.log(`Built ${assets.length} production assets in dist/.`);
