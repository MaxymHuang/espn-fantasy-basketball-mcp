#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EspnClient } from "./client.js";
import { loadConfig, startupSecrets } from "./config.js";
import { redactSecrets } from "./guard.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const server = createServer(new EspnClient(config));
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const secrets = startupSecrets();
  const message = error instanceof Error ? error.message : "Failed to start";
  process.stderr.write(`${redactSecrets(message, secrets)}\n`);
  process.exit(1);
});
