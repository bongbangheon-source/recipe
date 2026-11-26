import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";

const root = process.cwd();
const names = ["OPENAI_API_KEY", "DATABASE_URL"];
const env = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
const sources = [env, process.env];
const values = [...new Set(sources.flatMap(source => names.map(name => source[name]).filter(Boolean)))];
const needles = values.flatMap(value => [value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)])
  .flatMap(value => [Buffer.from(value), Buffer.from(value, "utf16le")]);

function files(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : entry.isFile() ? [path] : [];
  });
}

if (!existsSync(".next/BUILD_ID")) throw new Error("Run the production build before auditing.");
const traces = files(".next/server").filter(path => path.endsWith(".nft.json"));
if (!traces.length) throw new Error("No server file traces found.");
const buildFiles = [...files(".next/static"), ...files(".next/server/app"), ...files("public"),
  ...files(".next/dev/logs"), ...process.argv.slice(2)];
for (const path of buildFiles) {
  const content = readFileSync(path);
  if (needles.some(needle => content.includes(needle))) {
    console.error("A credential value was found in a build artifact or log. File contents suppressed.");
    process.exit(1);
  }
}
for (const trace of traces) {
  const paths = JSON.parse(readFileSync(trace, "utf8")).files;
  for (const file of paths) {
    const path = resolve(dirname(trace), file);
    const local = relative(root, path);
    if (basename(path).startsWith(".env") ||
        (!isAbsolute(local) && /^data(?:[/\\]|$)/i.test(local))) {
      console.error("A data or environment file is included in a server deployment trace.");
      process.exit(1);
    }
  }
}
console.log(`Checked ${buildFiles.length} artifacts/logs, ${traces.length} deployment traces and ${values.length} unique configured credential values. No matches.`);
