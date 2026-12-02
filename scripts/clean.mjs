import { promises as fs } from "node:fs";

for (const target of process.argv.slice(2)) {
  await fs.rm(target, { recursive: true, force: true });
}
