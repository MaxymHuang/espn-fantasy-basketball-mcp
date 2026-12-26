import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EspnClient, type FetchLike } from "../src/client.js";
import { READS_HOST, WRITES_HOST } from "../src/constants.js";
import type { EspnConfig, WriteReport } from "../src/types.js";

const SECRET = "SUPERSECRET-s2-value";
const SWID = "{ABCDEF12-3456-7890-ABCD-EF1234567890}";

interface Call {
  url: string;
  method: string;
  cookie: string | null;
  redirect: string | undefined;
  body: string | undefined;
}

const signedIn: EspnConfig = {
  season: 2027,
  leagueId: "99",
  teamId: null,
  cookies: { espnS2: SECRET, swid: SWID },
};

function clientFor(
  config: EspnConfig,
  responder: (call: Call) => { status?: number; body: unknown },
): { client: EspnClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const headers = new Headers(init?.headers);
    const call: Call = {
      url: url.toString(),
      method: init?.method ?? "GET",
      cookie: headers.get("cookie"),
      redirect: init?.redirect,
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(call);
    const result = responder(call);
    return new Response(JSON.stringify(result.body), { status: result.status ?? 200 });
  };
  return { client: new EspnClient(config, fetchImpl), calls };
}

const lineup = { teamId: 3, scoringPeriodId: 57, moves: [{ playerId: 3112335, fromSlot: "BE", toSlot: "IR" }] };

describe("write tools", () => {
  it("previews the exact transaction and does not call ESPN", async () => {
    const { client, calls } = clientFor(signedIn, () => {
      throw new Error("fetch should not run");
    });
    const preview = await client.setLineup(lineup);
    assert.equal(calls.length, 0);
    assert.equal(preview.preview, true);
    assert.equal(preview.sent, false);
    assert.equal(preview.confirm, false);
    assert.equal(preview.method, "POST");
    assert.equal(preview.url, `https://${WRITES_HOST}/apis/v3/games/fba/seasons/2027/segments/0/leagues/99/transactions/`);
    assert.equal(JSON.stringify(preview).includes(SECRET), false);
    assert.equal(JSON.stringify(preview).includes(SWID), false);
    assert.equal(JSON.stringify(preview).includes("memberId"), false);
    const body = preview.body as { type: string; items?: Array<{ toLineupSlotId?: number }> };
    assert.equal(body.type, "ROSTER");
    assert.equal(body.items?.[0]?.toLineupSlotId, 12);
  });

  it("sends that same body only when confirm is true", async () => {
    const { client, calls } = clientFor(signedIn, () => ({
      body: {
        id: "move-1",
        type: "ROSTER",
        status: "EXECUTED",
        teamId: 3,
        memberId: SWID,
        items: [{ playerId: 3112335, type: "LINEUP", toLineupSlotId: 12 }],
      },
    }));
    const preview = await client.setLineup(lineup);
    const sent = await client.setLineup({ ...lineup, confirm: true });
    assert.equal(calls.length, 1);
    const post = calls[0];
    assert.ok(post);
    assert.equal(post.method, "POST");
    assert.equal(post.redirect, "manual");
    assert.equal(new URL(post.url).hostname, WRITES_HOST);
    assert.equal(post.cookie, `espn_s2=${SECRET}; SWID=${SWID}`);
    assert.deepEqual(JSON.parse(post.body ?? "{}"), preview.body);
    assert.equal(sent.sent, true);
    assert.equal(sent.preview, false);
    assert.equal(sent.result?.id, "move-1");
    assert.equal(JSON.stringify(sent).includes(SECRET), false);
    assert.equal(JSON.stringify(sent).includes(SWID), false);
    assert.equal(JSON.stringify(sent).includes("memberId"), false);
  });

  it("reads the current scoring period for a preview and still does not POST", async () => {
    const { client, calls } = clientFor(signedIn, (call) => {
      if (call.method !== "GET") {
        throw new Error("preview posted");
      }
      return { body: { currentScoringPeriod: { id: 57 } } };
    });
    const preview = await client.dropPlayers({ teamId: 3, playerIds: [200] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, "GET");
    assert.equal(new URL(calls[0]?.url ?? "").hostname, READS_HOST);
    const body = preview.body as { scoringPeriodId: number; type: string };
    assert.equal(body.scoringPeriodId, 57);
    assert.equal(body.type, "ROSTER");
    assert.equal(preview.sent, false);
  });

  it("requires cookies and a digit league id before any request", async () => {
    const missing = clientFor({ season: 2027, leagueId: "99", teamId: null, cookies: null }, () => ({ body: {} }));
    await assert.rejects(() => missing.client.addFreeAgent({ teamId: 3, scoringPeriodId: 57, playerId: 100 }), /ESPN_S2/);
    assert.equal(missing.calls.length, 0);

    const badLeague = clientFor(signedIn, () => ({ body: {} }));
    await assert.rejects(
      () => badLeague.client.claimWaiver({ leagueId: "12abc", teamId: 3, scoringPeriodId: 57, playerId: 100 }),
      /digits/,
    );
    assert.equal(badLeague.calls.length, 0);
  });

  it("does not follow a write redirect or return a cookie from an error", async () => {
    const redirect = clientFor(signedIn, () => ({ status: 302, body: { location: SECRET } }));
    await assert.rejects(
      () => redirect.client.cancelTrade({ teamId: 3, scoringPeriodId: 57, transactionId: "trade-1", confirm: true }),
      (error: Error) => {
        assert.equal(error.message, "Refusing to follow a redirect from the ESPN fantasy write API");
        assert.equal(error.message.includes(SECRET), false);
        return true;
      },
    );
    assert.equal(redirect.calls.length, 1);

    const echoed = clientFor(signedIn, () => ({ status: 200, body: { messages: [`failed ${SECRET}`] } }));
    await assert.rejects(
      () => echoed.client.dropPlayers({ teamId: 3, scoringPeriodId: 57, playerIds: [1], confirm: true }),
      (error: Error) => {
        assert.match(error.message, /did not accept/);
        assert.equal(error.message.includes(SECRET), false);
        return true;
      },
    );

    const rejected = clientFor(signedIn, () => ({ status: 401, body: { messages: [`nope ${SECRET}`] } }));
    await assert.rejects(
      () => rejected.client.cancelWaiverClaim({ teamId: 3, scoringPeriodId: 57, transactionId: "claim-1", confirm: true }),
      (error: Error) => {
        assert.match(error.message, /status 401/);
        assert.equal(error.message.includes(SECRET), false);
        return true;
      },
    );
  });

  it("refuses a comment that contains the session cookie", async () => {
    const { client, calls } = clientFor(signedIn, () => ({ body: {} }));
    await assert.rejects(
      () =>
        client.declineTrade({
          teamId: 3,
          scoringPeriodId: 57,
          transactionId: "trade-1",
          comment: `because ${SECRET}`,
        }),
      (error: Error) => {
        assert.match(error.message, /session credentials/);
        assert.equal(error.message.includes(SECRET), false);
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it("builds each roster action without sending it", async () => {
    const { client, calls } = clientFor(signedIn, () => {
      throw new Error("fetch should not run");
    });
    const common = { teamId: 3, scoringPeriodId: 57 };
    const reports: WriteReport[] = [
      await client.addFreeAgent({ ...common, playerId: 100, dropPlayerIds: [200] }),
      await client.claimWaiver({ ...common, playerId: 100, dropPlayerIds: [200], bidAmount: 8 }),
      await client.cancelWaiverClaim({ ...common, transactionId: "claim-1" }),
      await client.updateWaiverBid({ ...common, transactionId: "claim-1", bidAmount: 9 }),
      await client.proposeTrade({ ...common, otherTeamId: 4, givePlayerIds: [100], receivePlayerIds: [300] }),
      await client.acceptTrade({ ...common, transactionId: "trade-1", dropPlayerIds: [200] }),
      await client.declineTrade({ ...common, transactionId: "trade-1" }),
      await client.cancelTrade({ ...common, transactionId: "trade-1" }),
    ];
    assert.equal(calls.length, 0);
    assert.equal(reports.every((report) => report.sent === false && report.method === "POST"), true);
    const types = reports.map((report) => ("type" in report.body ? report.body.type : "BID"));
    assert.deepEqual(types, [
      "FREEAGENT",
      "WAIVER",
      "WAIVER",
      "BID",
      "TRADE_PROPOSAL",
      "TRADE_ACCEPT",
      "TRADE_DECLINE",
      "TRADE_PROPOSAL",
    ]);
    const bid = reports[3];
    assert.ok(bid);
    assert.equal(bid.url.includes("/teams/3/pendingTransactions/claim-1"), true);
    assert.deepEqual(bid.body, { bidAmount: 9 });
    const cancel = reports[2]?.body;
    assert.ok(cancel && "executionType" in cancel);
    assert.equal(cancel.executionType, "CANCEL");
    const tradeCancel = reports[7]?.body;
    assert.ok(tradeCancel && "executionType" in tradeCancel);
    assert.equal(tradeCancel.executionType, "CANCEL");
    assert.equal(tradeCancel.type, "TRADE_PROPOSAL");
  });

  it("connects a private league to the signed-in manager's team", async () => {
    const other = "{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}";
    const { client, calls } = clientFor(signedIn, () => ({
      body: {
        teams: [
          { id: 3, location: "My", nickname: "Squad", owners: [SWID], primaryOwner: SWID },
          { id: 4, name: "Other", owners: [other] },
        ],
      },
    }));
    const mine = await client.myTeams({});
    assert.deepEqual(
      mine.teams.map((team) => team.teamId),
      [3],
    );
    assert.equal(mine.teams[0]?.mine, true);
    assert.equal(mine.teams[0]?.name, "My Squad");
    const shown = JSON.stringify(mine);
    assert.equal(shown.includes(SWID), false);
    assert.equal(shown.includes(SECRET), false);
    assert.equal(shown.includes(other), false);
    assert.equal(calls[0]?.cookie, `espn_s2=${SECRET}; SWID=${SWID}`);
    assert.equal(new URL(calls[0]?.url ?? "").hostname, READS_HOST);

    calls.splice(0);
    const preview = await client.setLineup({
      scoringPeriodId: 57,
      moves: [{ playerId: 3112335, fromSlot: "BE", toSlot: "IR" }],
    });
    assert.equal(preview.sent, false);
    assert.equal("teamId" in preview.body && preview.body.teamId, 3);
    assert.equal(calls.length, 0);
    assert.equal(JSON.stringify(preview).includes(SWID), false);
  });

  it("uses ESPN_TEAM_ID when the session manages more than one team", async () => {
    const pinned: EspnConfig = { ...signedIn, teamId: 8 };
    const many = clientFor(signedIn, () => ({
      body: {
        teams: [
          { id: 3, name: "One", owners: [SWID] },
          { id: 4, name: "Two", owners: [SWID] },
        ],
      },
    }));
    await assert.rejects(() => many.client.dropPlayers({ scoringPeriodId: 57, playerIds: [9] }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /more than one team \(3, 4\)/);
      assert.equal(error.message.includes(SWID), false);
      return true;
    });

    const { client, calls } = clientFor(pinned, () => {
      throw new Error("pinned team should not be looked up");
    });
    const preview = await client.dropPlayers({ scoringPeriodId: 57, playerIds: [9] });
    assert.equal(calls.length, 0);
    assert.equal("teamId" in preview.body && preview.body.teamId, 8);
  });

  it("refuses my teams before any request when the session cookies are missing", async () => {
    const { client, calls } = clientFor(
      { season: 2027, leagueId: "99", teamId: null, cookies: null },
      () => ({ body: {} }),
    );
    await assert.rejects(() => client.myTeams({}), /Private teams require ESPN_S2/);
    assert.equal(calls.length, 0);
  });

  it("keeps league reads on the reads host", async () => {
    const { client, calls } = clientFor(signedIn, (call) => {
      if (call.method !== "GET") {
        throw new Error("read posted");
      }
      if (call.url.includes("mTransactions")) {
        return {
          body: {
            pendingTransactions: [{ id: "claim-1", type: "WAIVER", status: "PENDING", teamId: 3, bidAmount: 2, items: [] }],
          },
        };
      }
      return { body: { settings: { name: "League" }, status: {}, teams: [] } };
    });
    const pending = await client.pendingTransactions({ leagueId: "99" });
    assert.equal(pending.transactions[0]?.id, "claim-1");
    const settings = await client.leagueSettings({ leagueId: "99" });
    assert.equal(settings.name, "League");
    assert.equal(calls.every((call) => call.method === "GET" && new URL(call.url).hostname === READS_HOST), true);
  });
});
