import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import type { FantasyApi } from "./types.js";

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const WRITE = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const PREVIEW =
  "Preview by default: nothing is sent until confirm is true. Omit teamId to use the signed-in session's team when that session manages exactly one team. ESPN_S2 and ESPN_SWID come from the server environment, never from arguments.";

const leagueId = z.string().regex(/^\d{1,12}$/, "leagueId must be digits").optional();
const season = z.number().int().min(2018).max(2100).optional();
const scoringPeriodId = z.number().int().min(1).max(400).optional();
const position = z.enum(["PG", "SG", "SF", "PF", "C", "G", "F", "SG/SF", "G/F", "PF/C", "F/C"]).optional();
const confirm = z.boolean().optional();
const teamId = z.number().int().min(1).max(100);
const optionalTeamId = teamId.optional();
const transactionId = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/, "transactionId has an unexpected character");
const playerId = z.number().int().positive().max(99_999_999);
const slot = z.union([z.number().int().min(0).max(20), z.string().trim().min(1).max(12)]);
const dropPlayerIds = z.array(playerId).max(5).optional();

const writeContext = { leagueId, season, teamId: optionalTeamId, scoringPeriodId, confirm };

const INSTRUCTIONS = [
  "ESPN fantasy basketball tools for one league.",
  "Read tools never change the league.",
  "Write tools preview the exact POST and send it only when confirm is true.",
  "Private leagues need ESPN_S2 and ESPN_SWID in the server environment. Never put cookie values in tool arguments.",
  "my_teams lists the teams that session manages. Write tools use that team when teamId is omitted and the session manages exactly one.",
  "ESPN_SEASON is the year the NBA season ends. 2027 is the 2026-27 season.",
  "Moving a player to or from IR is a lineup slot change, not a separate transaction.",
  "This server does not veto or uphold trades, edit the draft, or act as the league commissioner.",
].join(" ");

export function createServer(api: FantasyApi): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION, title: "ESPN Fantasy Basketball" },
    { instructions: INSTRUCTIONS, maxToolInputElements: 96 },
  );

  server.registerTool(
    "league_settings",
    {
      title: "League settings",
      description:
        "Read-only. League name, team count, scoring type, roster slots, waiver rules, playoff setup, and scoring rules. Does not change settings.",
      inputSchema: { leagueId, season },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.leagueSettings(args)),
  );

  server.registerTool(
    "league_teams",
    {
      title: "Teams and standings",
      description:
        "Read-only. Teams with record, points for and against, playoff seed, and waiver rank. When the session cookies are set, mine is true for the signed-in manager's team. Does not rename teams or edit the standings.",
      inputSchema: { leagueId, season },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.teams(args)),
  );

  server.registerTool(
    "my_teams",
    {
      title: "My teams",
      description:
        "Read-only. Teams in this league managed by the signed-in ESPN session, including a private league. Requires ESPN_S2 and ESPN_SWID in the environment. The match stays on the server, so the result has team ids and names without account ids. An empty list means this session does not manage a team here.",
      inputSchema: { leagueId, season },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.myTeams(args)),
  );

  server.registerTool(
    "league_rosters",
    {
      title: "Rosters",
      description:
        "Read-only. Roster by team, including lineup slot, position, NBA team, injury status, and fantasy points when ESPN includes them. Pass teamId to limit the result to one team. Does not move players.",
      inputSchema: { leagueId, season, teamId: optionalTeamId, scoringPeriodId },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.rosters(args)),
  );

  server.registerTool(
    "free_agents",
    {
      title: "Free agents",
      description:
        "Read-only. Free agents and waiver players for the league, highest percent owned first. percentOwned is the ownership figure ESPN returns, not a roster spot in this league. Does not add, drop, or claim anyone.",
      inputSchema: {
        leagueId,
        season,
        scoringPeriodId,
        limit: z.number().int().min(1).max(50).optional(),
        position,
      },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.freeAgents(args)),
  );

  server.registerTool(
    "matchups",
    {
      title: "Matchups",
      description:
        "Read-only. Head-to-head matchups for one scoring period. scoringPeriodId is ESPN's daily period. When omitted, the current period comes from the public season feed. scoringPeriodPoints is that day when ESPN provides it; matchupPoints is the matchup total. Does not edit scores.",
      inputSchema: { leagueId, season, scoringPeriodId },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.matchups(args)),
  );

  server.registerTool(
    "lookup_player",
    {
      title: "Player lookup",
      description:
        "Read-only. Look up a player by ESPN playerId or by name. An id uses the public player endpoint. A name searches the public player pool (the first search downloads it and caches compact records in memory). Returns position, NBA team, injury status, site-wide ownership, and a season stat line for an id or a unique name. This is not league roster status and does not use the league's custom scoring.",
      inputSchema: {
        season,
        playerId: playerId.optional(),
        name: z.string().trim().min(2).max(80).optional(),
        limit: z.number().int().min(1).max(25).optional(),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      if (args.playerId === undefined && args.name === undefined) {
        return errorResult(new Error("Pass playerId or name"));
      }
      return run(() => api.lookupPlayer(args));
    },
  );

  server.registerTool(
    "pending_transactions",
    {
      title: "Pending transactions",
      description:
        "Read-only. Pending waiver claims and trade proposals, including transaction ids for cancel, accept, or decline. Uses ESPN's mTransactions view and prefers the pendingTransactions list. Optional teamId keeps claims for that fantasy team and trades that involve it. Does not cancel or change anything.",
      inputSchema: { leagueId, season, teamId: optionalTeamId },
      annotations: READ_ONLY,
    },
    async (args) => run(() => api.pendingTransactions(args)),
  );

  server.registerTool(
    "set_lineup",
    {
      title: "Set lineup",
      description: `Move players between lineup slots for one fantasy team, including bench (BE), IR, and IR+. IR and IR+ are slots 12 and 13 on a ROSTER transaction, not a separate move type. future: true sends FUTURE_ROSTER for a later scoring period. teamId is the fantasy team id. ${PREVIEW}`,
      inputSchema: {
        ...writeContext,
        future: z.boolean().optional(),
        moves: z
          .array(z.object({ playerId, fromSlot: slot, toSlot: slot }))
          .min(1)
          .max(15),
      },
      annotations: WRITE,
    },
    async (args) => run(() => api.setLineup(args)),
  );

  server.registerTool(
    "add_free_agent",
    {
      title: "Add a free agent",
      description: `Add a free agent to a fantasy team. Optional dropPlayerIds drop players in the same FREEAGENT transaction, which is how ESPN adds someone when the roster is full. ${PREVIEW}`,
      inputSchema: { ...writeContext, playerId, dropPlayerIds },
      annotations: WRITE,
    },
    async (args) => run(() => api.addFreeAgent(args)),
  );

  server.registerTool(
    "drop_players",
    {
      title: "Drop players",
      description: `Drop one or more players from a fantasy team. ESPN sends this as a ROSTER transaction with DROP items, separate from a free-agent add. ${PREVIEW}`,
      inputSchema: { ...writeContext, playerIds: z.array(playerId).min(1).max(5) },
      annotations: WRITE,
    },
    async (args) => run(() => api.dropPlayers(args)),
  );

  server.registerTool(
    "claim_waiver",
    {
      title: "Claim a waiver",
      description: `Submit a waiver claim. Optional dropPlayerIds drop players as part of the same claim. bidAmount is the FAAB bid and defaults to 0. ${PREVIEW}`,
      inputSchema: {
        ...writeContext,
        playerId,
        dropPlayerIds,
        bidAmount: z.number().int().min(0).max(10_000).optional(),
      },
      annotations: WRITE,
    },
    async (args) => run(() => api.claimWaiver(args)),
  );

  server.registerTool(
    "cancel_waiver_claim",
    {
      title: "Cancel a waiver claim",
      description: `Cancel a pending waiver claim. transactionId comes from pending_transactions. ${PREVIEW}`,
      inputSchema: { ...writeContext, transactionId },
      annotations: WRITE,
    },
    async (args) => run(() => api.cancelWaiverClaim(args)),
  );

  server.registerTool(
    "update_waiver_bid",
    {
      title: "Update a waiver bid",
      description: `Change the FAAB bid on a pending waiver claim. ESPN posts the new bid to that team's pending transaction, not as a new claim. ${PREVIEW}`,
      inputSchema: { ...writeContext, transactionId, bidAmount: z.number().int().min(0).max(10_000) },
      annotations: WRITE,
    },
    async (args) => run(() => api.updateWaiverBid(args)),
  );

  server.registerTool(
    "propose_trade",
    {
      title: "Propose a trade",
      description: `Propose a trade from teamId to otherTeamId. givePlayerIds leave your team and receivePlayerIds come back. Optional faab moves acquisition budget between those two teams. expiresAt is a Unix millisecond timestamp; omit it to leave the expiration to ESPN. ${PREVIEW}`,
      inputSchema: {
        ...writeContext,
        otherTeamId: teamId,
        givePlayerIds: z.array(playerId).max(8).optional(),
        receivePlayerIds: z.array(playerId).max(8).optional(),
        faab: z
          .object({
            amount: z.number().int().min(1).max(10_000),
            fromTeamId: teamId,
          })
          .optional(),
        comment: z.string().trim().min(1).max(200).optional(),
        expiresAt: z.number().int().min(1_000_000_000_000).max(4_000_000_000_000).optional(),
      },
      annotations: WRITE,
    },
    async (args) => run(() => api.proposeTrade(args)),
  );

  server.registerTool(
    "accept_trade",
    {
      title: "Accept a trade",
      description: `Accept a pending trade. Optional dropPlayerIds drop players in the same accept transaction when the roster would be too large. transactionId comes from pending_transactions. ${PREVIEW}`,
      inputSchema: { ...writeContext, transactionId, dropPlayerIds },
      annotations: WRITE,
    },
    async (args) => run(() => api.acceptTrade(args)),
  );

  server.registerTool(
    "decline_trade",
    {
      title: "Decline a trade",
      description: `Decline a pending trade. Optional comment is sent with the decline. ${PREVIEW}`,
      inputSchema: { ...writeContext, transactionId, comment: z.string().trim().min(1).max(200).optional() },
      annotations: WRITE,
    },
    async (args) => run(() => api.declineTrade(args)),
  );

  server.registerTool(
    "cancel_trade",
    {
      title: "Cancel a trade",
      description: `Cancel a trade proposal your team sent. ESPN sends this as TRADE_PROPOSAL with executionType CANCEL. ${PREVIEW}`,
      inputSchema: { ...writeContext, transactionId },
      annotations: WRITE,
    },
    async (args) => run(() => api.cancelTrade(args)),
  );

  return server;
}

async function run(action: () => Promise<unknown>) {
  try {
    return {
      content: [{ type: "text" as const, text: JSON.stringify(await action(), null, 2) }],
    };
  } catch (error) {
    return errorResult(error);
  }
}

function errorResult(error: unknown) {
  const message = error instanceof Error ? error.message : "Request failed";
  return {
    isError: true,
    content: [{ type: "text" as const, text: message.slice(0, 500) }],
  };
}
