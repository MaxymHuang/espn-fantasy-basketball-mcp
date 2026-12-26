import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "../src/config.js";

const SECRET = "SUPERSECRET-s2-value";
const SWID = "{ABCDEF12-3456-7890-ABCD-EF1234567890}";

describe("loadConfig", () => {
  it("defaults the season to 2027 and allows a public league without cookies", () => {
    const config = loadConfig({ ESPN_LEAGUE_ID: "42" });
    assert.equal(config.season, 2027);
    assert.equal(config.leagueId, "42");
    assert.equal(config.teamId, null);
    assert.equal(config.cookies, null);
  });

  it("reads a fantasy team id and does not echo an invalid one", () => {
    assert.equal(loadConfig({ ESPN_TEAM_ID: "3" }).teamId, 3);
    assert.throws(() => loadConfig({ ESPN_TEAM_ID: SECRET }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes(SECRET), false);
      assert.match(error.message, /ESPN_TEAM_ID/);
      return true;
    });
  });

  it("reads a four-digit season and a digit league id", () => {
    const config = loadConfig({ ESPN_SEASON: "2026", ESPN_LEAGUE_ID: "00123" });
    assert.equal(config.season, 2026);
    assert.equal(config.leagueId, "00123");
  });

  it("strips matching quotes around cookie values without returning them from errors", () => {
    const config = loadConfig({
      ESPN_S2: `"${SECRET}"`,
      ESPN_SWID: `'${SWID}'`,
    });
    assert.equal(config.cookies?.espnS2, SECRET);
    assert.equal(config.cookies?.swid, SWID);
  });

  it("rejects a non-digit league id without echoing it", () => {
    const bad = "12nope-SECRET";
    assert.throws(() => loadConfig({ ESPN_LEAGUE_ID: bad }), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "League id must be digits");
      assert.equal(error.message.includes(bad), false);
      return true;
    });
  });

  it("rejects a cookie that could break the header and does not include the value", () => {
    assert.throws(
      () => loadConfig({ ESPN_S2: `${SECRET}; evil=1`, ESPN_SWID: SWID }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes(SECRET), false);
        assert.equal(error.message.includes("invalid"), true);
        return true;
      },
    );
  });

  it("requires both cookies", () => {
    assert.throws(() => loadConfig({ ESPN_S2: SECRET }), /both be set/);
    assert.throws(() => loadConfig({ ESPN_SWID: SWID }), /both be set/);
  });

  it("rejects a season that is not a four-digit year", () => {
    assert.throws(() => loadConfig({ ESPN_SEASON: "27" }), /four-digit/);
    assert.throws(() => loadConfig({ ESPN_SEASON: "2017" }), /2018/);
    assert.throws(() => loadConfig({ ESPN_SEASON: "2e3" }), /four-digit/);
  });
});
