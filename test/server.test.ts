import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createServer } from "../src/server.js";
import type { FantasyApi, WriteReport } from "../src/types.js";

const READ_TOOLS = [
  "league_settings",
  "league_teams",
  "my_teams",
  "league_rosters",
  "free_agents",
  "matchups",
  "lookup_player",
  "pending_transactions",
];

const WRITE_TOOLS = [
  "set_lineup",
  "add_free_agent",
  "drop_players",
  "claim_waiver",
  "cancel_waiver_claim",
  "update_waiver_bid",
  "propose_trade",
  "accept_trade",
  "decline_trade",
  "cancel_trade",
];

const PREVIEW: WriteReport = {
  preview: true,
  sent: false,
  confirm: false,
  method: "POST",
  url: "https://lm-api-writes.fantasy.espn.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/99/transactions/",
  body: {
    isLeagueManager: false,
    teamId: 1,
    type: "ROSTER",
    scoringPeriodId: 57,
    executionType: "EXECUTE",
  },
  note: "stub",
};

function fakeApi(overrides: Partial<FantasyApi> = {}): FantasyApi & { calls: string[] } {
  const calls: string[] = [];
  const write = (name: string) => async (input: { confirm?: boolean }) => {
    calls.push(`${name}:${input.confirm === true ? "send" : "preview"}`);
    return { ...PREVIEW, confirm: input.confirm === true, preview: input.confirm !== true, sent: input.confirm === true };
  };
  const api: FantasyApi & { calls: string[] } = {
    calls,
    async leagueSettings() {
      calls.push("leagueSettings");
      return { leagueId: "99", season: 2027, name: "Test League", rosterSlots: [] };
    },
    async teams() {
      calls.push("teams");
      return { leagueId: "99", season: 2027, teams: [] };
    },
    async myTeams() {
      calls.push("myTeams");
      return { leagueId: "99", season: 2027, teams: [] };
    },
    async rosters() {
      calls.push("rosters");
      return { leagueId: "99", season: 2027, teams: [] };
    },
    async freeAgents() {
      calls.push("freeAgents");
      return { leagueId: "99", season: 2027, scoringPeriodId: 57, players: [] };
    },
    async matchups() {
      calls.push("matchups");
      return { leagueId: "99", season: 2027, scoringPeriodId: 57, matchups: [] };
    },
    async lookupPlayer() {
      calls.push("lookupPlayer");
      return { season: 2027, source: "player-endpoint", note: "test", matches: [] };
    },
    async pendingTransactions() {
      calls.push("pendingTransactions");
      return { leagueId: "99", season: 2027, source: "pendingTransactions", transactions: [] };
    },
    setLineup: write("setLineup"),
    addFreeAgent: write("addFreeAgent"),
    dropPlayers: write("dropPlayers"),
    claimWaiver: write("claimWaiver"),
    cancelWaiverClaim: write("cancelWaiverClaim"),
    updateWaiverBid: write("updateWaiverBid"),
    proposeTrade: write("proposeTrade"),
    acceptTrade: write("acceptTrade"),
    declineTrade: write("declineTrade"),
    cancelTrade: write("cancelTrade"),
    ...overrides,
  };
  return api;
}

describe("MCP server", () => {
  const clients: Client[] = [];

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()));
  });

  async function connect(api: FantasyApi): Promise<Client> {
    const server = createServer(api);
    const mcp = new Client({ name: "test", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await mcp.connect(clientTransport);
    clients.push(mcp);
    return mcp;
  }

  it("lists the read tools and the preview-by-default write tools", async () => {
    const mcp = await connect(fakeApi());
    const listed = await mcp.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name),
      [...READ_TOOLS, ...WRITE_TOOLS],
    );
    for (const tool of listed.tools) {
      const schema = JSON.stringify(tool.inputSchema ?? {});
      assert.equal(schema.includes("espn_s2"), false);
      assert.equal(schema.includes("swid"), false);
      assert.equal(schema.includes("SWID"), false);
      if (READ_TOOLS.includes(tool.name)) {
        assert.match(tool.description ?? "", /Read-only/);
        assert.equal(tool.annotations?.readOnlyHint, true);
        assert.equal(tool.annotations?.destructiveHint, false);
      } else {
        assert.match(tool.description ?? "", /confirm is true/);
        assert.equal(tool.annotations?.readOnlyHint, false);
        assert.equal(tool.annotations?.destructiveHint, true);
        assert.equal(schema.includes("confirm"), true);
      }
    }
  });

  it("returns league settings from a tool call", async () => {
    const api = fakeApi();
    const mcp = await connect(api);
    const result = await mcp.callTool({ name: "league_settings", arguments: { leagueId: "99" } });
    assert.equal(result.isError, undefined);
    const content = result.content as Array<{ text: string }>;
    assert.equal(JSON.parse(content[0]?.text ?? "{}").name, "Test League");
    assert.deepEqual(api.calls, ["leagueSettings"]);
  });

  it("rejects a non-digit league id before calling the reader", async () => {
    const api = fakeApi();
    const mcp = await connect(api);
    const result = await mcp.callTool({ name: "league_teams", arguments: { leagueId: "12abc" } });
    assert.equal(result.isError, true);
    assert.deepEqual(api.calls, []);
    const text = JSON.stringify(result);
    assert.equal(text.includes("12abc"), false);
  });

  it("requires a player id or a name", async () => {
    const api = fakeApi();
    const mcp = await connect(api);
    const result = await mcp.callTool({ name: "lookup_player", arguments: {} });
    assert.equal(result.isError, true);
    assert.deepEqual(api.calls, []);
  });

  it("previews a lineup change unless confirm is true", async () => {
    const api = fakeApi();
    const mcp = await connect(api);
    const preview = await mcp.callTool({
      name: "set_lineup",
      arguments: { teamId: 1, moves: [{ playerId: 3112335, fromSlot: "BE", toSlot: "IR" }] },
    });
    assert.equal(preview.isError, undefined);
    const previewBody = JSON.parse((preview.content as Array<{ text: string }>)[0]?.text ?? "{}") as WriteReport;
    assert.equal(previewBody.preview, true);
    assert.equal(previewBody.sent, false);

    const confirmed = await mcp.callTool({
      name: "set_lineup",
      arguments: {
        teamId: 1,
        confirm: true,
        moves: [{ playerId: 3112335, fromSlot: "BE", toSlot: "IR" }],
      },
    });
    assert.equal(confirmed.isError, undefined);
    const sent = JSON.parse((confirmed.content as Array<{ text: string }>)[0]?.text ?? "{}") as WriteReport;
    assert.equal(sent.confirm, true);
    assert.equal(sent.sent, true);
    assert.deepEqual(api.calls, ["setLineup:preview", "setLineup:send"]);
  });

  it("does not treat the string true as confirmation", async () => {
    const api = fakeApi();
    const mcp = await connect(api);
    const result = await mcp.callTool({
      name: "drop_players",
      arguments: { teamId: 1, playerIds: [3112335], confirm: "true" },
    });
    assert.equal(result.isError, true);
    assert.deepEqual(api.calls, []);
  });
});
