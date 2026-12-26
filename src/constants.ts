/** ESPN fantasy basketball read API. */
export const READS_HOST = "lm-api-reads.fantasy.espn.com";

/** ESPN fantasy basketball write API. Roster transactions are POSTed only to this host. */
export const WRITES_HOST = "lm-api-writes.fantasy.espn.com";

export const SERVER_NAME = "espn-fantasy-basketball";
export const SERVER_VERSION = "0.2.0";

/**
 * ESPN's basketball season id is the year that season ends.
 * 2027 is the 2026-27 season.
 */
export const DEFAULT_SEASON = 2027;

export const MIN_SEASON = 2018;
export const MAX_SEASON = 2100;

/** Public player-pool download cap. The kona player view is large because it includes stats. */
export const MAX_PLAYER_POOL_BYTES = 48 * 1024 * 1024;
export const MAX_LEAGUE_BYTES = 8 * 1024 * 1024;
export const MAX_PLAYER_BYTES = 2 * 1024 * 1024;
export const MAX_WRITE_BYTES = 1024 * 1024;

/**
 * Primary position ids on the public 2026-27 player pool.
 * Slot ids used for lineups are a separate numbering (see SLOT_LABELS).
 */
export const POSITION_LABELS: Record<number, string> = {
  1: "PG",
  2: "SG",
  3: "SF",
  4: "PF",
  5: "C",
};

/**
 * Lineup slot ids. Position slots 0-6 match the players who are eligible for them.
 * Flex labels 7-10 follow eligibility: pure centers are not eligible for G/F,
 * and pure guards are not eligible for F/C or PF/C. Bench and IR are universal.
 */
export const SLOT_LABELS: Record<number, string> = {
  0: "PG",
  1: "SG",
  2: "SF",
  3: "PF",
  4: "C",
  5: "G",
  6: "F",
  7: "SG/SF",
  8: "G/F",
  9: "PF/C",
  10: "F/C",
  11: "BE",
  12: "IR",
  13: "IR+",
  15: "Other",
};

/**
 * Lineup slot names accepted by set_lineup, including bench and IR.
 * IR is a slot change on a ROSTER transaction, not its own transaction type.
 */
export const LINEUP_SLOTS: Record<string, number> = {
  PG: 0,
  SG: 1,
  SF: 2,
  PF: 3,
  C: 4,
  G: 5,
  F: 6,
  "SG/SF": 7,
  "G/F": 8,
  "PF/C": 9,
  "F/C": 10,
  BE: 11,
  Bench: 11,
  IR: 12,
  "IR+": 13,
  Other: 15,
};

/** Filter names accepted by the free-agent tool, mapped to lineup slot ids. */
export const POSITION_FILTERS: Record<string, number> = {
  PG: 0,
  SG: 1,
  SF: 2,
  PF: 3,
  C: 4,
  G: 5,
  F: 6,
  "SG/SF": 7,
  "G/F": 8,
  "PF/C": 9,
  "F/C": 10,
};

/** Counting stat ids verified against a public 2026-27 player profile. */
export const COUNTING_STAT_IDS = {
  points: 0,
  blocks: 1,
  steals: 2,
  assists: 3,
  offensiveRebounds: 4,
  defensiveRebounds: 5,
  rebounds: 6,
  personalFouls: 9,
  turnovers: 11,
  fieldGoalsMade: 13,
  fieldGoalsAttempted: 14,
  freeThrowsMade: 15,
  freeThrowsAttempted: 16,
  threePointersMade: 17,
  threePointersAttempted: 18,
  minutes: 40,
  gamesPlayed: 42,
} as const;

export const STAT_LABELS: Record<number, string> = {
  0: "PTS",
  1: "BLK",
  2: "STL",
  3: "AST",
  4: "OREB",
  5: "DREB",
  6: "REB",
  9: "PF",
  11: "TO",
  13: "FGM",
  14: "FGA",
  15: "FTM",
  16: "FTA",
  17: "3PM",
  18: "3PA",
  19: "FG%",
  20: "FT%",
  21: "3P%",
  40: "MIN",
};

/** NBA teams as returned by the public fba pro-team schedule for this era. */
export const PRO_TEAMS: Record<number, { abbrev: string; name: string }> = {
  0: { abbrev: "FA", name: "Free agent" },
  1: { abbrev: "Atl", name: "Hawks" },
  2: { abbrev: "Bos", name: "Celtics" },
  3: { abbrev: "NO", name: "Pelicans" },
  4: { abbrev: "Chi", name: "Bulls" },
  5: { abbrev: "Cle", name: "Cavaliers" },
  6: { abbrev: "Dal", name: "Mavericks" },
  7: { abbrev: "Den", name: "Nuggets" },
  8: { abbrev: "Det", name: "Pistons" },
  9: { abbrev: "GS", name: "Warriors" },
  10: { abbrev: "Hou", name: "Rockets" },
  11: { abbrev: "Ind", name: "Pacers" },
  12: { abbrev: "LAC", name: "Clippers" },
  13: { abbrev: "LAL", name: "Lakers" },
  14: { abbrev: "Mia", name: "Heat" },
  15: { abbrev: "Mil", name: "Bucks" },
  16: { abbrev: "Min", name: "Timberwolves" },
  17: { abbrev: "Bkn", name: "Nets" },
  18: { abbrev: "NY", name: "Knicks" },
  19: { abbrev: "Orl", name: "Magic" },
  20: { abbrev: "Phi", name: "76ers" },
  21: { abbrev: "Phx", name: "Suns" },
  22: { abbrev: "Por", name: "Trail Blazers" },
  23: { abbrev: "Sac", name: "Kings" },
  24: { abbrev: "SA", name: "Spurs" },
  25: { abbrev: "OKC", name: "Thunder" },
  26: { abbrev: "Utah", name: "Jazz" },
  27: { abbrev: "Wsh", name: "Wizards" },
  28: { abbrev: "Tor", name: "Raptors" },
  29: { abbrev: "Mem", name: "Grizzlies" },
  30: { abbrev: "Cha", name: "Hornets" },
};
