import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { READS_HOST, WRITES_HOST } from "../src/constants.js";
import { assertWritePath, leaguePath, publicError, readsUrl, sameMember, transactionPath, waiverBidPath, writesUrl } from "../src/guard.js";

describe("readsUrl", () => {
  it("stays on the ESPN fantasy reads host", () => {
    const url = readsUrl("/apis/v3/games/fba/seasons/2027?view=kona_game_state");
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, READS_HOST);
    assert.equal(url.username, "");
  });

  it("rejects other hosts and path tricks before a request can be sent", () => {
    const rejected = [
      "https://example.com/apis/v3/games/fba/seasons/2027",
      "//example.com/apis/v3/games/fba/seasons/2027",
      "/apis/v3/games/fba/seasons/2027/../../../../@example.com",
      "/apis/v3/games/football/seasons/2027",
      "/apis/v3/games/fba/seasons/2027\nHost: example.com",
      "https://lm-api-writes.fantasy.espn.com/apis/v3/games/fba/seasons/2027",
    ];
    for (const path of rejected) {
      assert.throws(() => readsUrl(path), /Refusing/);
    }
  });

  it("builds a league path only after the id is digits", () => {
    const path = leaguePath(2027, "456", ["mSettings", "mTeam"], 57);
    assert.equal(path.includes("/leagues/456?"), true);
    assert.equal(path.includes("view=mSettings"), true);
    assert.equal(path.includes("view=mTeam"), true);
    assert.equal(path.includes("scoringPeriodId=57"), true);
    assert.throws(() => leaguePath(2027, "12abc", ["mSettings"]), /digits/);
    assert.throws(() => leaguePath(2027, "1", ["mSettings"], 0), /Scoring period/);
  });
});

describe("writesUrl", () => {
  it("stays on the ESPN fantasy write host over HTTPS", () => {
    const path = transactionPath(2027, "456");
    const url = writesUrl(path);
    assert.equal(url.protocol, "https:");
    assert.equal(url.hostname, WRITES_HOST);
    assert.equal(url.pathname.endsWith("/transactions/"), true);
    assert.doesNotThrow(() => assertWritePath(url));
    const bid = writesUrl(waiverBidPath(2027, "456", 3, "claim_1"));
    assert.equal(bid.pathname.endsWith("/teams/3/pendingTransactions/claim_1"), true);
    assert.doesNotThrow(() => assertWritePath(bid));
  });

  it("rejects other hosts, redirects, and non-transaction paths", () => {
    const rejected = [
      "https://example.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/",
      "//example.com/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/",
      "/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/\nHost: example.com",
      `https://${READS_HOST}/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/`,
    ];
    for (const path of rejected) {
      assert.throws(() => writesUrl(path), /Refusing/);
    }
    const dotted = writesUrl(
      "/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/../../../../@example.com",
    );
    assert.equal(dotted.hostname, WRITES_HOST);
    assert.equal(dotted.username, "");
    assert.throws(() => assertWritePath(dotted), /transaction API/);
    const league = writesUrl("/apis/v3/games/fba/seasons/2027/segments/0/leagues/1");
    assert.throws(() => assertWritePath(league), /transaction API/);
    const withQuery = writesUrl("/apis/v3/games/fba/seasons/2027/segments/0/leagues/1/transactions/?x=1");
    assert.throws(() => assertWritePath(withQuery), /transaction API/);
    assert.throws(() => transactionPath(2027, "12abc"), /digits/);
    assert.throws(() => waiverBidPath(2027, "1", 3, "../other"), /Transaction id/);
  });
});

describe("sameMember", () => {
  it("matches a team owner to the session id with or without braces", () => {
    const id = "ABCDEF12-3456-7890-ABCD-EF1234567890";
    assert.equal(sameMember(`{${id}}`, id), true);
    assert.equal(sameMember(`%7B${id}%7D`, `{${id.toLowerCase()}}`), true);
    assert.equal(sameMember("{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}", `{${id}}`), false);
  });
});

describe("publicError", () => {
  it("drops a response detail that contains a cookie", () => {
    const secret = "SUPERSECRET-s2-value";
    const body = JSON.stringify({ messages: [`failed for ${secret}`] });
    const message = publicError(500, body, [secret]);
    assert.equal(message.includes(secret), false);
    assert.equal(message, "ESPN fantasy request failed with status 500");
  });

  it("describes private-league auth failures without the response body", () => {
    const body = JSON.stringify({ messages: ["cookie=SUPERSECRET-s2-value"] });
    const message = publicError(401, body, ["SUPERSECRET-s2-value"]);
    assert.equal(message.includes("SUPERSECRET"), false);
    assert.match(message, /status 401/);
    assert.match(message, /private/);
  });

  it("describes a rejected write without copying the response body", () => {
    const body = JSON.stringify({ messages: ["cookie=SUPERSECRET-s2-value"] });
    const message = publicError(401, body, ["SUPERSECRET-s2-value"], "write");
    assert.equal(message.includes("SUPERSECRET"), false);
    assert.match(message, /write failed with status 401/);
    assert.match(message, /signed-in session/);
  });
});
