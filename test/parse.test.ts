import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compactPlayers,
  parseCurrentScoringPeriod,
  parseFreeAgents,
  parseLeagueSettings,
  parseMatchups,
  parsePlayerDetail,
  parseRosters,
  parseTeams,
  searchPlayers,
} from "../src/parse.js";

const context = { leagueId: "99", season: 2027 };

describe("parsers", () => {
  it("reads the current scoring period", () => {
    assert.equal(parseCurrentScoringPeriod({ currentScoringPeriod: { id: 57 } }), 57);
  });

  it("summarizes league settings and roster slot counts", () => {
    const settings = parseLeagueSettings(
      {
        scoringPeriodId: 57,
        status: { currentMatchupPeriod: 8, latestScoringPeriod: 57, isActive: true },
        settings: {
          name: "Test League",
          size: 10,
          isPublic: false,
          scoringSettings: {
            scoringType: "H2H_POINTS",
            scoringItems: [
              { statId: 0, points: 1 },
              { statId: 11, points: 1, isReverseItem: true },
            ],
          },
          rosterSettings: { lineupSlotCounts: { "0": 1, "4": 1, "11": 3, "12": 0 } },
          acquisitionSettings: { acquisitionType: "WAIVERS", waiverHours: 24, acquisitionBudget: 100 },
          scheduleSettings: { matchupPeriodCount: 18, playoffTeamCount: 6, playoffSeedingRule: "TOTAL_POINTS_SCORED" },
        },
      },
      context,
    );
    assert.equal(settings.name, "Test League");
    assert.equal(settings.scoringType, "H2H_POINTS");
    assert.deepEqual(
      settings.rosterSlots.map((slot) => slot.slot),
      ["PG", "C", "BE"],
    );
    assert.equal(settings.waiverBudget, 100);
    assert.equal(settings.scoringRules?.[1]?.reverse, true);
    assert.equal(settings.scoringRules?.[1]?.stat, "TO");
  });

  it("sorts teams by playoff seed and skips owner identifiers", () => {
    const report = parseTeams(
      {
        teams: [
          {
            id: 2,
            location: "Away",
            nickname: "Squad",
            abbrev: "AWY",
            playoffSeed: 2,
            owners: ["{SHOULD-NOT-APPEAR}"],
            primaryOwner: "{ALSO-HIDDEN}",
            record: { overall: { wins: 4, losses: 1, ties: 0, percentage: 0.8, pointsFor: 500, pointsAgainst: 400 } },
          },
          {
            id: 1,
            name: "Home Club",
            playoffSeed: 1,
            record: { overall: { wins: 3, losses: 2, pointsFor: 450, pointsAgainst: 420 } },
          },
        ],
      },
      context,
    );
    assert.deepEqual(
      report.teams.map((team) => team.teamId),
      [1, 2],
    );
    assert.equal(report.teams[1]?.name, "Away Squad");
    assert.equal(JSON.stringify(report).includes("SHOULD-NOT-APPEAR"), false);
    assert.equal(JSON.stringify(report).includes("ALSO-HIDDEN"), false);
    assert.equal(report.teams[1]?.mine, undefined);
  });

  it("marks the signed-in manager's team and leaves the account id out", () => {
    const swid = "{ABCDEF12-3456-7890-ABCD-EF1234567890}";
    const report = parseTeams(
      {
        teams: [
          { id: 3, name: "My Squad", owners: [swid.toLowerCase()] },
          { id: 4, name: "Other", primaryOwner: "{AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA}" },
        ],
      },
      { ...context, sessionSwid: `%7B${swid.slice(1, -1)}%7D` },
    );
    assert.equal(report.teams.find((team) => team.teamId === 3)?.mine, true);
    assert.equal(report.teams.find((team) => team.teamId === 4)?.mine, false);
    assert.equal(JSON.stringify(report).includes(swid.slice(1, 9)), false);
  });

  it("reads a roster entry from the player pool wrapper", () => {
    const report = parseRosters(
      {
        teams: [
          {
            id: 7,
            location: "Denver",
            nickname: "Fans",
            roster: {
              entries: [
                {
                  lineupSlotId: 11,
                  playerPoolEntry: {
                    appliedStatTotal: 12.5,
                    player: {
                      id: 3112335,
                      fullName: "Bench Player",
                      defaultPositionId: 5,
                      proTeamId: 7,
                      injuryStatus: "ACTIVE",
                      ownership: { percentOwned: 99.9 },
                    },
                  },
                },
                {
                  lineupSlotId: 4,
                  playerPoolEntry: {
                    player: { id: 1, fullName: "Starter", defaultPositionId: 5, proTeamId: 7 },
                  },
                },
              ],
            },
          },
        ],
      },
      { ...context, teamId: 7, scoringPeriodId: 57 },
    );
    assert.equal(report.teams[0]?.players[0]?.fullName, "Starter");
    assert.equal(report.teams[0]?.players[0]?.lineupSlot, "C");
    assert.equal(report.teams[0]?.players[1]?.fantasyPoints, 12.5);
    assert.equal(report.teams[0]?.players[1]?.proTeam, "Den Nuggets");
    assert.throws(() => parseRosters({ teams: [{ id: 3, roster: { entries: [] } }] }, { ...context, teamId: 7 }), /Team 7/);
  });

  it("keeps free agents and drops rostered players", () => {
    const players = parseFreeAgents(
      {
        players: [
          {
            status: "ONTEAM",
            player: { id: 1, fullName: "Rostered", defaultPositionId: 1, eligibleSlots: [0, 5], ownership: { percentOwned: 90 } },
          },
          {
            status: "FREEAGENT",
            appliedStatTotal: 20,
            player: { id: 2, fullName: "Available Guard", defaultPositionId: 1, proTeamId: 9, eligibleSlots: [0, 5, 8], ownership: { percentOwned: 40 } },
          },
          {
            status: "WAIVERS",
            player: { id: 3, fullName: "Waiver Center", defaultPositionId: 5, eligibleSlots: [4, 9], ownership: { percentOwned: 55 } },
          },
        ],
      },
      { ...context, scoringPeriodId: 57, position: "PG", limit: 10 },
    );
    assert.deepEqual(
      players.map((player) => player.fullName),
      ["Available Guard"],
    );
    assert.equal(players[0]?.fantasyPoints, 20);
  });

  it("dedupes team schedules and prefers the matchup period that contains the scoring period", () => {
    const home = { teamId: 1, totalPoints: 80, pointsByScoringPeriod: { "57": 30 } };
    const away = { teamId: 2, totalPoints: 70, pointsByScoringPeriod: { "57": 22 } };
    const row = { matchupPeriodId: 8, winner: "HOME", home, away };
    const other = { matchupPeriodId: 9, winner: "UNDECIDED", home: { teamId: 1, totalPoints: 10 }, away: { teamId: 2, totalPoints: 11 } };
    const report = parseMatchups(
      {
        settings: { scheduleSettings: { matchupPeriods: { "8": { startScoringPeriod: 50, endScoringPeriod: 60 } } } },
        teams: [
          { id: 1, abbrev: "HOM", name: "Home", schedule: [row, other] },
          { id: 2, abbrev: "AWY", name: "Away", schedule: [row] },
        ],
      },
      { ...context, scoringPeriodId: 57 },
    );
    assert.equal(report.matchups.length, 1);
    assert.equal(report.matchupPeriodId, 8);
    assert.equal(report.matchups[0]?.home?.name, "Home");
    assert.equal(report.matchups[0]?.home?.scoringPeriodPoints, 30);
    assert.equal(report.matchups[0]?.away?.matchupPoints, 70);
  });

  it("builds a season line and per-game averages from counting stats", () => {
    const player = parsePlayerDetail(
      {
        id: 3112335,
        fullName: "Nikola Jokic",
        defaultPositionId: 5,
        proTeamId: 7,
        injuryStatus: "ACTIVE",
        ownership: { percentOwned: 99.9, percentStarted: 97 },
        draftRanksByRankType: { STANDARD: { rank: 1, auctionValue: 65 } },
        stats: [
          {
            seasonId: 2027,
            scoringPeriodId: 0,
            statSourceId: 0,
            statSplitTypeId: 0,
            stats: { "0": 48, "6": 24, "3": 16, "42": 2, "40": 70 },
          },
          {
            seasonId: 2027,
            scoringPeriodId: 0,
            statSourceId: 1,
            statSplitTypeId: 0,
            appliedAverage: 67.1944,
            stats: { "0": 2000 },
          },
          {
            seasonId: 2027,
            scoringPeriodId: 57,
            statSourceId: 0,
            statSplitTypeId: 5,
            stats: { "0": 17, "6": 8, "42": 1 },
          },
        ],
      },
      { season: 2027, scoringPeriodId: 57 },
    );
    assert.equal(player.position, "C");
    assert.equal(player.proTeam, "Den Nuggets");
    assert.equal(player.seasonTotals?.points, 48);
    assert.equal(player.seasonPerGame?.points, 24);
    assert.equal(player.seasonPerGame?.rebounds, 12);
    assert.equal(player.espnDefaultProjectedPointsPerGame, 67.19);
    assert.equal(player.scoringPeriod?.totals.points, 17);
    assert.equal(player.draftRank, 1);
  });

  it("searches compact players by name and truncates", () => {
    const players = compactPlayers([
      { id: 1, fullName: "Nikola Jokic", defaultPositionId: 5, ownership: { percentOwned: 99 } },
      { id: 2, fullName: "Nikola Vucevic", defaultPositionId: 5, ownership: { percentOwned: 70 } },
      { id: 3, fullName: "Jamal Murray", defaultPositionId: 2, ownership: { percentOwned: 95 } },
    ]);
    const found = searchPlayers(players, "nikola", 1);
    assert.equal(found.truncated, true);
    assert.equal(found.matches[0]?.fullName, "Nikola Jokic");
    assert.equal(searchPlayers(players, "murray", 5).matches[0]?.position, "SG");
  });
});
