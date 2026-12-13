import { readFile, readdir } from "node:fs/promises";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repository = dirname(dirname(fileURLToPath(import.meta.url)));
const target = 14_000;
const groups = [
  ["commercial/field-learning", /^memory-(?!.*\.test\.ts$).*\.ts$/],
  ["commercial/db/migrations", /^00(?:38|39|40|41)_.*\.sql$|^00(?:4[2-9]|[5-9]\d)_decision_.*\.sql$/],
  ["src/features/platform", /^Decision(?:Memory.*|RegionMemory|Impact|ReviewQueue|Dossier)\.jsx$|^decision-(?:memory|region-memory|dossier)\.css$/],
  ["shared", /^decision-impact-labels\.js$/],
  ["commercial/operations", /^resource-calendar\.ts$/],
];

const items = [];
for (const [folder, pattern] of groups) {
  const directory = join(repository, folder);
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !pattern.test(entry.name)) continue;
    const path = join(directory, entry.name);
    const body = await readFile(path, "utf8");
    const nonblank = body.split(/\r?\n/u).filter(line => line.trim().length > 0).length;
    items.push({ file: relative(repository, path).replaceAll("\\", "/"), nonblank });
  }
}
items.sort((a, b) => a.file.localeCompare(b.file, "en"));
const total = items.reduce((sum, row) => sum + row.nonblank, 0);
const report = { total, files: items.length, target, remaining: Math.max(0, target - total), items };
if (process.argv.includes("--json")) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  for (const item of items) process.stdout.write(String(item.nonblank).padStart(5) + "  " + item.file + "\n");
  process.stdout.write("\n" + total + " / " + target + " nonblank application lines across " + items.length + " files\n");
  process.stdout.write("Remaining: " + report.remaining + "\n");
}
if (process.argv.includes("--require-target") && total < target) process.exitCode = 1;
