import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

const FORBIDDEN = [
  "child_process",
  "node:http",
  "node:net",
  "eval(",
  "new Function",
  "console.",
  ".listen(",
  "execSync",
  "spawn(",
  'method: "DELETE"',
  'method: "PUT"',
];

describe("source safety", () => {
  it("stays a stdio program and posts only through the write client", async () => {
    const files = (await readdir(SRC)).filter((file) => file.endsWith(".ts"));
    assert.ok(files.includes("index.ts"));
    assert.ok(files.includes("client.ts"));
    const violations: string[] = [];
    for (const file of files) {
      const source = await readFile(path.join(SRC, file), "utf8");
      for (const pattern of FORBIDDEN) {
        if (source.includes(pattern)) {
          violations.push(`${file} contains ${pattern}`);
        }
      }
      if (file !== "constants.ts" && source.includes("lm-api-writes")) {
        violations.push(`${file} names the write host directly`);
      }
      if (file !== "client.ts" && source.includes('method: "POST",')) {
        violations.push(`${file} posts`);
      }
      if (file !== "index.ts" && source.includes("process.stderr")) {
        violations.push(`${file} writes to stderr`);
      }
    }
    const entry = await readFile(path.join(SRC, "index.ts"), "utf8");
    assert.match(entry, /StdioServerTransport/);
    assert.equal(entry.includes("createServer(") && entry.includes("node:http"), false);
    const client = await readFile(path.join(SRC, "client.ts"), "utf8");
    assert.equal(client.split('redirect: "manual"').length - 1, 2);
    assert.match(client, /method: "GET"/);
    assert.match(client, /method: "POST"/);
    const constants = await readFile(path.join(SRC, "constants.ts"), "utf8");
    assert.match(constants, /lm-api-writes\.fantasy\.espn\.com/);
    assert.deepEqual(violations, []);
  });
});
