import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

await rm(new URL("../dist/", import.meta.url), { recursive: true, force: true });
await mkdir(new URL("../dist/data/", import.meta.url), { recursive: true });
await mkdir(new URL("../dist/fonts/", import.meta.url), { recursive: true });

const assets = [
  "index.html", "styles.css", "boot.js", "engine.mjs", "definitions.mjs", "relay-check.mjs", "sw.js",
  "manifest.webmanifest", "brand-logo.png", "icon-192.png", "icon-512.png",
  "fonts/literata.woff2", "fonts/figtree.woff2", "fonts/fonts-license.txt",
  "data/words.txt", "data/words-v1.txt", "data/word-list-license.txt", "data/definitions.json", "data/definitions-license.txt",
  "data/wiktionary-definitions.json", "data/wiktionary-license.txt"
];
for (const asset of assets) {
  await cp(new URL(`../${asset}`, import.meta.url), new URL(`../dist/${asset}`, import.meta.url));
}
const bundle = await build({
  absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
  entryPoints: [fileURLToPath(new URL("../app.js", import.meta.url))],
  outfile: fileURLToPath(new URL("../dist/app.js", import.meta.url)),
  bundle: true, format: "esm", platform: "browser", target: ["es2022"], metafile: true
});
const bundledPackages = new Set(Object.keys(bundle.metafile.inputs)
  .filter(path => path.startsWith("node_modules/"))
  .map(path => {
    const parts = path.split("/");
    return parts[1].startsWith("@") ? `${parts[1]}/${parts[2]}` : parts[1];
  }));
const licenses = await Promise.all([...bundledPackages].sort().map(async name =>
  {
    const packageUrl = new URL(`../node_modules/${name}/`, import.meta.url);
    let licenseText;
    for (const candidate of ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "COPYING.md"]) {
      try {
        licenseText = await readFile(new URL(candidate, packageUrl), "utf8");
        break;
      } catch {}
    }
    if (!licenseText) {
      const metadata = JSON.parse(await readFile(new URL("package.json", packageUrl), "utf8"));
      licenseText = `License: ${metadata.license || "See the package metadata and source repository."}`;
    }
    return `${name}\n${licenseText}`;
  }));
await writeFile(new URL("../dist/third-party-licenses.txt", import.meta.url), licenses.join("\n\n"));
const indexUrl = new URL("../dist/index.html", import.meta.url);
const html = await readFile(indexUrl, "utf8");
const version = html.match(/id="app-version">v(\d+\.\d+\.\d+)</)?.[1];
const timeMarker = '<time id="app-updated" datetime="">development build</time>';
const sourceRedirect = '  <script>location.replace("./dist/" + location.search + location.hash);</script>\n';
if (!version || !html.includes(timeMarker) || !html.includes(sourceRedirect)) {
  throw new Error("Missing build version, update-time marker, or source redirect.");
}
const builtAt = new Date().toISOString();
await writeFile(indexUrl, html.replace(sourceRedirect, "").replace(timeMarker,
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
console.log(`Built v${version} at ${builtAt}: ${assets.length + 2} production assets in dist/.`);
