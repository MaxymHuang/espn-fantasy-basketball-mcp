import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parsePendingTransactions,
  parseWriteResult,
  prepareAcceptTrade,
  prepareCancelTrade,
  prepareCancelWaiver,
  prepareDeclineTrade,
  prepareDrops,
  prepareFreeAgent,
  prepareLineup,
  prepareTradeProposal,
  prepareWaiverBid,
  prepareWaiverClaim,
} from "../src/transactions.js";
import type { FantasyTransaction } from "../src/types.js";

const ctx = { season: 2027, leagueId: "99", teamId: 3, scoringPeriodId: 57 };

function bodyOf(prepared: { body: unknown }): FantasyTransaction {
  return prepared.body as FantasyTransaction;
}

describe("transaction payloads", () => {
  it("moves a player to IR as a lineup slot on a ROSTER transaction", () => {
    const prepared = prepareLineup({
      ...ctx,
      moves: [
        { playerId: 3112335, fromSlot: 0, toSlot: "BE" },
        { playerId: 42, fromSlot: "bench", toSlot: "IR+" },
      ],
    });
    assert.equal(prepared.path, "/apis/v3/games/fba/seasons/2027/segments/0/leagues/99/transactions/");
    const body = bodyOf(prepared);
    assert.deepEqual(Object.keys(body), ["isLeagueManager", "teamId", "type", "scoringPeriodId", "executionType", "items"]);
    assert.equal(body.type, "ROSTER");
    assert.equal(body.isLeagueManager, false);
    assert.equal(body.executionType, "EXECUTE");
    assert.deepEqual(body.items, [
      { playerId: 3112335, type: "LINEUP", fromLineupSlotId: 0, toLineupSlotId: 11 },
      { playerId: 42, type: "LINEUP", fromLineupSlotId: 11, toLineupSlotId: 13 },
    ]);
  });

  it("uses FUTURE_ROSTER only when a later lineup is requested", () => {
    const body = bodyOf(prepareLineup({ ...ctx, future: true, moves: [{ playerId: 7, fromSlot: "IR", toSlot: "C" }] }));
    assert.equal(body.type, "FUTURE_ROSTER");
    assert.deepEqual(body.items?.[0], { playerId: 7, type: "LINEUP", fromLineupSlotId: 12, toLineupSlotId: 4 });
  });

  it("adds a free agent and drops in one FREEAGENT transaction", () => {
    const body = bodyOf(prepareFreeAgent({ ...ctx, playerId: 100, dropPlayerIds: [200] }));
    assert.equal(body.type, "FREEAGENT");
    assert.equal(body.bidAmount, undefined);
    assert.deepEqual(body.items, [
      { playerId: 100, type: "ADD", toTeamId: 3 },
      { playerId: 200, type: "DROP", fromTeamId: 3 },
    ]);
  });

  it("drops without an add as a ROSTER transaction", () => {
    const body = bodyOf(prepareDrops({ ...ctx, playerIds: [200, 201] }));
    assert.equal(body.type, "ROSTER");
    assert.deepEqual(body.items, [
      { playerId: 200, type: "DROP", fromTeamId: 3 },
      { playerId: 201, type: "DROP", fromTeamId: 3 },
    ]);
  });

  it("claims a waiver with a bid and a drop, and cancels without a bid", () => {
    const claim = bodyOf(prepareWaiverClaim({ ...ctx, playerId: 100, dropPlayerIds: [200], bidAmount: 12 }));
    assert.equal(claim.type, "WAIVER");
    assert.equal(claim.bidAmount, 12);
    assert.deepEqual(Object.keys(claim), [
      "isLeagueManager",
      "teamId",
      "type",
      "scoringPeriodId",
      "executionType",
      "items",
      "bidAmount",
    ]);
    const zero = bodyOf(prepareWaiverClaim({ ...ctx, playerId: 100 }));
    assert.equal(zero.bidAmount, 0);
    const cancel = bodyOf(prepareCancelWaiver({ ...ctx, transactionId: "claim-1" }));
    assert.equal(cancel.executionType, "CANCEL");
    assert.equal(cancel.relatedTransactionId, "claim-1");
    assert.equal(cancel.items, undefined);
    assert.equal(cancel.bidAmount, undefined);
    assert.equal("memberId" in cancel, false);
  });

  it("updates a pending bid with only the bid amount", () => {
    const prepared = prepareWaiverBid({ ...ctx, transactionId: "claim-1", bidAmount: 4 });
    assert.equal(
      prepared.path,
      "/apis/v3/games/fba/seasons/2027/segments/0/leagues/99/teams/3/pendingTransactions/claim-1",
    );
    assert.deepEqual(prepared.body, { bidAmount: 4 });
  });

  it("proposes, accepts, declines, and cancels a trade", () => {
    const proposal = bodyOf(
      prepareTradeProposal({
        ...ctx,
        otherTeamId: 8,
        givePlayerIds: [100],
        receivePlayerIds: [300],
        faab: { amount: 15, fromTeamId: 3 },
        comment: "see you",
        expiresAt: 1_800_000_000_000,
      }),
    );
    assert.equal(proposal.type, "TRADE_PROPOSAL");
    assert.deepEqual(proposal.items, [
      { playerId: 100, type: "TRADE", fromTeamId: 3, toTeamId: 8 },
      { playerId: 300, type: "TRADE", fromTeamId: 8, toTeamId: 3 },
      { acquisitionBudget: 15, fromTeamId: 3, toTeamId: 8, type: "ACQUISITION_BUDGET_TRADE" },
    ]);
    assert.equal(proposal.expirationDate, 1_800_000_000_000);
    assert.equal(proposal.comment, "see you");
    assert.deepEqual(Object.keys(proposal), [
      "isLeagueManager",
      "teamId",
      "type",
      "scoringPeriodId",
      "executionType",
      "items",
      "expirationDate",
      "comment",
    ]);

    const accepted = bodyOf(prepareAcceptTrade({ ...ctx, transactionId: "trade-1", dropPlayerIds: [200] }));
    assert.equal(accepted.type, "TRADE_ACCEPT");
    assert.deepEqual(accepted.items, [{ playerId: 200, type: "DROP", fromTeamId: 3 }]);
    assert.equal(accepted.relatedTransactionId, "trade-1");

    const declined = bodyOf(prepareDeclineTrade({ ...ctx, transactionId: "trade-1", comment: "no" }));
    assert.equal(declined.type, "TRADE_DECLINE");
    assert.deepEqual(Object.keys(declined), [
      "isLeagueManager",
      "teamId",
      "type",
      "scoringPeriodId",
      "executionType",
      "comment",
      "relatedTransactionId",
    ]);

    const canceled = bodyOf(prepareCancelTrade({ ...ctx, transactionId: "trade-1" }));
    assert.equal(canceled.type, "TRADE_PROPOSAL");
    assert.equal(canceled.executionType, "CANCEL");
    assert.equal(canceled.relatedTransactionId, "trade-1");
    assert.equal(canceled.items, undefined);
  });

  it("rejects roster moves that would not be a real transaction", () => {
    assert.throws(() => prepareLineup({ ...ctx, moves: [{ playerId: 1, fromSlot: "IR", toSlot: "IR" }] }), /already/);
    assert.throws(() => prepareFreeAgent({ ...ctx, playerId: 5, dropPlayerIds: [5] }), /added and dropped/);
    assert.throws(() => prepareTradeProposal({ ...ctx, otherTeamId: 3, givePlayerIds: [1] }), /two different/);
    assert.throws(() => prepareTradeProposal({ ...ctx, otherTeamId: 8 }), /at least one/);
    assert.throws(
      () => prepareTradeProposal({ ...ctx, otherTeamId: 8, givePlayerIds: [1], receivePlayerIds: [1] }),
      /both sides/,
    );
    assert.throws(() => prepareCancelWaiver({ ...ctx, transactionId: "a/b" }), /Transaction id/);
  });
});

describe("transaction responses", () => {
  it("keeps pending claims and drops account fields", () => {
    const report = parsePendingTransactions(
      {
        pendingTransactions: [
          {
            id: 44,
            memberId: "{SECRET}",
            type: "WAIVER",
            status: "PENDING",
            teamId: 3,
            bidAmount: 9,
            items: [{ playerId: 100, type: "ADD", toTeamId: 3, memberId: "{SECRET}" }],
          },
          { id: "trade-1", type: "TRADE_PROPOSAL", status: "PENDING", teamId: 8, items: [{ playerId: 5, type: "TRADE", fromTeamId: 8, toTeamId: 3 }] },
        ],
        transactions: [{ id: "old", type: "FREEAGENT", status: "EXECUTED", teamId: 3 }],
      },
      { leagueId: "99", season: 2027, teamId: 3 },
    );
    assert.equal(report.source, "pendingTransactions");
    assert.deepEqual(
      report.transactions.map((row) => row.id),
      ["44", "trade-1"],
    );
    assert.equal(JSON.stringify(report).includes("SECRET"), false);
    assert.equal(JSON.stringify(report).includes("memberId"), false);
    assert.equal(report.transactions[0]?.bidAmount, 9);
  });

  it("filters the history list to pending transactions when ESPN omits pendingTransactions", () => {
    const report = parsePendingTransactions(
      {
        transactions: [
          { id: "done", type: "FREEAGENT", status: "EXECUTED" },
          { id: "open", type: "TRADE_PROPOSAL", status: "PENDING", teamId: 2 },
        ],
      },
      { leagueId: "99", season: 2027 },
    );
    assert.equal(report.source, "transactions");
    assert.deepEqual(report.transactions.map((row) => row.id), ["open"]);
  });

  it("reads a successful write and refuses a message-only body", () => {
    const result = parseWriteResult({
      id: "claim-1",
      type: "WAIVER",
      status: "EXECUTED",
      teamId: 3,
      memberId: "{SECRET}",
      items: [{ playerId: 100, type: "ADD", toTeamId: 3 }],
    });
    assert.equal(result.id, "claim-1");
    assert.equal(JSON.stringify(result).includes("memberId"), false);
    assert.throws(() => parseWriteResult({ messages: ["roster is full"] }), /roster is full/);
  });
});
