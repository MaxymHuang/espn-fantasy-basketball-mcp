import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EspnClient, type FetchLike } from "../src/client.js";
import { READS_HOST } from "../src/constants.js";
import type { EspnConfig } from "../src/types.js";

const SECRET = "SUPERSECRET-s2-value";
const SWID = "{ABCDEF12-3456-7890-ABCD-EF1234567890}";

interface Call {
  url: string;
  method: string;
  cookie: string | null;
  filter: string | null;
}

function clientFor(
  config: EspnConfig,
  responder: (url: URL, call: Call) => { status?: number; body: unknown },
): { client: EspnClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const headers = new Headers(init?.headers);
    const call: Call = {
      url: url.toString(),
      method: init?.method ?? "GET",
      cookie: headers.get("cookie"),
      filter: headers.get("x-fantasy-filter"),
    };
    calls.push(call);
    const result = responder(url, call);
    return new Response(JSON.stringify(result.body), { status: result.status ?? 200 });
  };
  return { client: new EspnClient(config, fetchImpl), calls };
}

const publicConfig: EspnConfig = { season: 2027, leagueId: "99", teamId: null, cookies: null };
const privateConfig: EspnConfig = {
  season: 2027,
  leagueId: "99",
  teamId: null,
  cookies: { espnS2: SECRET, swid: SWID },
};

describe("EspnClient", () => {
  it("requests league settings with GET and no cookie when none is configured", async () => {
    const { client, calls } = clientFor(publicConfig, () => ({
      body: { settings: { name: "Public", size: 8 } },
    }));
    const settings = await client.leagueSettings({});
    assert.equal(settings.name, "Public");
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.ok(call);
    assert.equal(call.method, "GET");
    assert.equal(call.cookie, null);
    assert.equal(new URL(call.url).hostname, READS_HOST);
    assert.match(call.url, /\/leagues\/99\?/);
    assert.match(call.url, /view=mSettings/);
  });

  it("sends both cookies on the fantasy reads host and omits owner ids from the result", async () => {
    const { client, calls } = clientFor(privateConfig, () => ({
      body: {
        settings: { name: "Private League", size: 10 },
        teams: [{ id: 1, owners: [SWID] }],
      },
    }));
    const settings = await client.leagueSettings({});
    assert.equal(calls[0]?.cookie, `espn_s2=${SECRET}; SWID=${SWID}`);
    assert.equal(new URL(calls[0]?.url ?? "").hostname, READS_HOST);
    assert.equal(JSON.stringify(settings).includes(SECRET), false);
    assert.equal(JSON.stringify(settings).includes(SWID), false);
  });

  it("refuses a parsed result that echoes a session cookie", async () => {
    const { client } = clientFor(privateConfig, () => ({
      body: { settings: { name: SECRET, size: 10 } },
    }));
    await assert.rejects(() => client.leagueSettings({}), /echoed session credentials/);
  });

  it("does not call ESPN when the league id is not digits", async () => {
    const { client, calls } = clientFor(publicConfig, () => ({ body: {} }));
    await assert.rejects(() => client.teams({ leagueId: "12abc" }), /digits/);
    assert.equal(calls.length, 0);
  });

  it("refuses redirects instead of following them", async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (input) => {
      calls.push(String(input));
      return new Response(null, { status: 302, headers: { Location: "https://example.com/steal" } });
    };
    const client = new EspnClient(publicConfig, fetchImpl);
    await assert.rejects(() => client.teams({}), /redirect/);
    assert.equal(calls.length, 1);
  });

  it("hides cookie text echoed in an error body", async () => {
    const { client } = clientFor(privateConfig, () => ({
      status: 500,
      body: { messages: [`bad ${SECRET}`] },
    }));
    await assert.rejects(() => client.leagueSettings({}), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes(SECRET), false);
      assert.match(error.message, /status 500/);
      return true;
    });
  });

  it("asks the league endpoint for free agents with a read filter", async () => {
    const { client, calls } = clientFor(publicConfig, (url) => {
      if (url.pathname.endsWith("/seasons/2027")) {
        return { body: { currentScoringPeriod: { id: 57 } } };
      }
      return {
        body: {
          players: [
            {
              status: "FREEAGENT",
              player: { id: 5, fullName: "Free Guard", defaultPositionId: 1, ownership: { percentOwned: 10 } },
            },
          ],
        },
      };
    });
    const report = await client.freeAgents({ position: "PG", limit: 5 });
    assert.equal(report.scoringPeriodId, 57);
    assert.equal(report.players[0]?.fullName, "Free Guard");
    const leagueCall = calls.find((call) => call.url.includes("/leagues/99"));
    assert.ok(leagueCall);
    assert.equal(leagueCall.method, "GET");
    const filter = JSON.parse(leagueCall.filter ?? "{}") as { players: { filterStatus: { value: string[] }; limit: number } };
    assert.deepEqual(filter.players.filterStatus.value, ["FREEAGENT", "WAIVERS"]);
    assert.equal(filter.players.limit, 5);
    assert.equal(leagueCall.url.includes("scoringPeriodId=57"), true);
  });

  it("uses the current scoring period for matchups when one is not passed", async () => {
    const { client, calls } = clientFor(publicConfig, (url) => {
      if (url.searchParams.get("view") === "kona_game_state") {
        return { body: { currentScoringPeriod: { id: 57 } } };
      }
      return {
        body: {
          schedule: [{ matchupPeriodId: 8, home: { teamId: 1, totalPoints: 10 }, away: { teamId: 2, totalPoints: 9 } }],
          teams: [
            { id: 1, name: "Home" },
            { id: 2, name: "Away" },
          ],
        },
      };
    });
    const report = await client.matchups({});
    assert.equal(report.scoringPeriodId, 57);
    assert.equal(report.matchups[0]?.home?.name, "Home");
    assert.equal(calls.filter((call) => call.url.includes("kona_game_state")).length, 1);
    const again = await client.matchups({});
    assert.equal(again.scoringPeriodId, 57);
    assert.equal(calls.filter((call) => call.url.includes("kona_game_state")).length, 1);
  });

  it("looks up a player by id and caches the pool for a later name search", async () => {
    const { client, calls } = clientFor(publicConfig, (url) => {
      const playerId = url.pathname.match(/\/players\/(\d+)$/)?.[1];
      if (playerId === "3112335") {
        return {
          body: {
            id: 3112335,
            fullName: "Nikola Jokic",
            defaultPositionId: 5,
            proTeamId: 7,
            stats: [{ seasonId: 2027, scoringPeriodId: 0, statSourceId: 0, statSplitTypeId: 0, stats: { "0": 40, "42": 2 } }],
          },
        };
      }
      if (playerId === "4") {
        return { body: { id: 4, fullName: "Nikola Vucevic", defaultPositionId: 5, proTeamId: 4 } };
      }
      if (url.pathname.endsWith("/seasons/2027")) {
        return { body: { currentScoringPeriod: { id: 57 } } };
      }
      return {
        body: [
          { id: 3112335, fullName: "Nikola Jokic", defaultPositionId: 5, proTeamId: 7, ownership: { percentOwned: 99 } },
          { id: 4, fullName: "Nikola Vucevic", defaultPositionId: 5, ownership: { percentOwned: 40 } },
        ],
      };
    });

    const byId = await client.lookupPlayer({ playerId: 3112335 });
    assert.equal(byId.matches[0]?.fullName, "Nikola Jokic");
    assert.equal(byId.matches[0]?.seasonPerGame?.points, 20);
    assert.equal(byId.source, "player-endpoint");

    const byName = await client.lookupPlayer({ name: "vucevic" });
    assert.equal(byName.matches.length, 1);
    assert.equal(byName.matches[0]?.fullName, "Nikola Vucevic");
    const poolCalls = calls.filter((call) => call.url.endsWith("/players?view=kona_player_info"));
    assert.equal(poolCalls.length, 1);
    assert.equal(poolCalls[0]?.filter, JSON.stringify({ players: {} }));
    assert.equal(poolCalls[0]?.url.toLowerCase().includes("vucevic"), false);

    await client.lookupPlayer({ name: "nikola", limit: 1 });
    assert.equal(calls.filter((call) => call.url.endsWith("/players?view=kona_player_info")).length, 1);
  });

  it("does not put a player name into the request URL", async () => {
    const { client, calls } = clientFor(publicConfig, (url) => {
      if (/\/players\/\d+$/.test(url.pathname)) {
        return { body: { id: 4, fullName: "Nikola Vucevic", defaultPositionId: 5 } };
      }
      if (url.pathname.endsWith("/seasons/2027")) {
        return { body: { currentScoringPeriod: { id: 57 } } };
      }
      return { body: [{ id: 4, fullName: "Nikola Vucevic", defaultPositionId: 5 }] };
    });
    await client.lookupPlayer({ name: "Vucevic" });
    assert.equal(calls.some((call) => call.url.toLowerCase().includes("vucevic")), false);
  });
});
