import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const source = process.env.API_GATEWAY_SOURCE;
if (!source) {
  console.log("Building standalone ACM without the optional API management UI.");
  process.exit(0);
}
// Never publish a directory tree from the gateway. Only copy these four public assets.
const manifest = new URL("../gateway-assets.json", import.meta.url);
const target = new URL("../dist/assets/gateway/", import.meta.url);
const files = ["ui.js", "selection.js", "ui.css", "mark.svg"];
const data = await Promise.all(files.map((f) => readFile(resolve(source, "public", f))));
const hashes = Object.fromEntries(files.map((f, i) => [f, createHash("sha256").update(data[i]).digest("hex")]));
if (process.argv.includes("--pin")) {
  await writeFile(manifest, JSON.stringify(hashes, null, 2) + "\n");
} else {
  const expected = JSON.parse(await readFile(manifest, "utf8"));
  if (!files.every((f) => expected[f] === hashes[f])) throw Error("Gateway UI differs from pinned assets");
}
await mkdir(target, { recursive: true });
for (const [i, file] of files.entries()) await writeFile(new URL(file, target), data[i]);
console.log("Bundled verified gateway controls.");
