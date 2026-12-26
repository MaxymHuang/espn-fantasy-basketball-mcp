import {
  COUNTING_STAT_IDS,
  POSITION_FILTERS,
  POSITION_LABELS,
  PRO_TEAMS,
  SLOT_LABELS,
  STAT_LABELS,
} from "./constants.js";
import { sessionOwnsTeam } from "./guard.js";
import type {
  FreeAgent,
  LeagueSettings,
  MatchupReport,
  MatchupRow,
  MatchupSide,
  PlayerSummary,
  RosterPlayer,
  RostersReport,
  ScoringRule,
  TeamRoster,
  TeamStanding,
  TeamsReport,
} from "./types.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asInt(value: unknown): number | undefined {
  const number = asNumber(value);
  return number !== undefined && Number.isInteger(number) ? number : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function round(value: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

export function positionLabel(positionId: number | undefined): string | undefined {
  if (positionId === undefined) {
    return undefined;
  }
  return POSITION_LABELS[positionId] ?? (positionId < 0 ? "Unknown" : `Position ${positionId}`);
}

export function slotLabel(slotId: number | undefined): string | undefined {
  if (slotId === undefined) {
    return undefined;
  }
  return SLOT_LABELS[slotId] ?? `Slot ${slotId}`;
}

export function proTeamLabel(proTeamId: number | undefined): string | undefined {
  if (proTeamId === undefined) {
    return undefined;
  }
  const team = PRO_TEAMS[proTeamId];
  if (!team) {
    return `Team ${proTeamId}`;
  }
  return proTeamId === 0 ? "FA" : `${team.abbrev} ${team.name}`;
}

export function fantasyTeamName(team: Record<string, unknown>): string {
  const location = asString(team.location) ?? "";
  const nickname = asString(team.nickname) ?? "";
  const combined = `${location} ${nickname}`.trim();
  if (combined) {
    return combined;
  }
  return asString(team.name) ?? `Team ${asInt(team.id) ?? "?"}`;
}

function requireObject(payload: unknown, what: string): Record<string, unknown> {
  const record = asRecord(payload);
  if (!record) {
    throw new Error(`ESPN response did not include ${what}`);
  }
  if (Array.isArray(record.messages) && record.settings === undefined && record.teams === undefined && record.players === undefined && record.fullName === undefined) {
    const first = record.messages[0];
    const message = typeof first === "string" ? first.slice(0, 180) : "ESPN request failed";
    throw new Error(message);
  }
  return record;
}

export function parseCurrentScoringPeriod(payload: unknown): number {
  const record = requireObject(payload, "the current scoring period");
  const current = asRecord(record.currentScoringPeriod);
  const id = asInt(current?.id);
  if (id === undefined) {
    throw new Error("ESPN did not return the current scoring period");
  }
  return id;
}

export function parseLeagueSettings(
  payload: unknown,
  context: { leagueId: string; season: number },
): LeagueSettings {
  const record = requireObject(payload, "league settings");
  const settings = asRecord(record.settings);
  if (!settings) {
    throw new Error("ESPN response did not include league settings");
  }
  const scoring = asRecord(settings.scoringSettings);
  const acquisition = asRecord(settings.acquisitionSettings);
  const schedule = asRecord(settings.scheduleSettings);
  const status = asRecord(record.status);
  const roster = asRecord(settings.rosterSettings);
  const slotCounts = asRecord(roster?.lineupSlotCounts);

  const rosterSlots = Object.entries(slotCounts ?? {})
    .flatMap(([key, value]) => {
      const slotId = Number(key);
      const count = asNumber(value);
      if (!Number.isInteger(slotId) || count === undefined || count === 0) {
        return [];
      }
      return [{ slotId, slot: slotLabel(slotId) ?? `Slot ${slotId}`, count }];
    })
    .sort((left, right) => left.slotId - right.slotId);

  const scoringItems = asArray(scoring?.scoringItems);
  const scoringRules: ScoringRule[] = [];
  for (const item of scoringItems) {
    if (scoringRules.length >= 60) {
      break;
    }
    const rule = asRecord(item);
    const statId = rule ? asInt(rule.statId) : undefined;
    const points = rule ? asNumber(rule.points) : undefined;
    if (statId === undefined || points === undefined) {
      continue;
    }
    const entry: ScoringRule = {
      statId,
      stat: STAT_LABELS[statId] ?? `stat ${statId}`,
      points,
    };
    if (rule?.isReverseItem === true) {
      entry.reverse = true;
    }
    scoringRules.push(entry);
  }

  const report: LeagueSettings = {
    leagueId: context.leagueId,
    season: context.season,
    rosterSlots,
  };
  assign(report, {
    name: asString(settings.name),
    size: asInt(settings.size),
    isPublic: asBoolean(settings.isPublic),
    scoringType: asString(scoring?.scoringType),
    scoringPeriodId: asInt(record.scoringPeriodId) ?? asInt(status?.latestScoringPeriod),
    currentMatchupPeriod: asInt(status?.currentMatchupPeriod),
    latestScoringPeriod: asInt(status?.latestScoringPeriod),
    isActive: asBoolean(status?.isActive),
    acquisitionType: asString(acquisition?.acquisitionType),
    waiverHours: asNumber(acquisition?.waiverHours),
    waiverBudget: asNumber(acquisition?.acquisitionBudget) ?? asNumber(acquisition?.waiverBudget),
    minimumBid: asNumber(acquisition?.minimumBid),
    matchupAcquisitionLimit: asNumber(acquisition?.matchupAcquisitionLimit),
    matchupPeriodCount: asInt(schedule?.matchupPeriodCount),
    playoffTeamCount: asInt(schedule?.playoffTeamCount),
    playoffSeedingRule: asString(schedule?.playoffSeedingRule),
  });
  if (scoringRules.length > 0) {
    report.scoringRules = scoringRules;
    if (scoringItems.length > scoringRules.length) {
      report.scoringRulesTruncated = true;
    }
  }
  return report;
}

export function parseTeams(
  payload: unknown,
  context: { leagueId: string; season: number; sessionSwid?: string },
): TeamsReport {
  const record = requireObject(payload, "teams");
  const teams = asArray(record.teams).flatMap((entry) => {
    const team = asRecord(entry);
    const teamId = team ? asInt(team.id) : undefined;
    if (!team || teamId === undefined) {
      return [];
    }
    const overall = asRecord(asRecord(team.record)?.overall);
    const standing: TeamStanding = {
      teamId,
      name: fantasyTeamName(team),
    };
    if (context.sessionSwid !== undefined) {
      standing.mine = sessionOwnsTeam(team, context.sessionSwid);
    }
    assign(standing, {
      abbrev: asString(team.abbrev),
      wins: asNumber(overall?.wins),
      losses: asNumber(overall?.losses),
      ties: asNumber(overall?.ties),
      percentage: asNumber(overall?.percentage) === undefined ? undefined : round(asNumber(overall?.percentage) as number, 3),
      pointsFor: asNumber(overall?.pointsFor),
      pointsAgainst: asNumber(overall?.pointsAgainst),
      streakType: asString(overall?.streakType),
      streakLength: asNumber(overall?.streakLength),
      playoffSeed: asInt(team.playoffSeed),
      waiverRank: asInt(team.waiverRank),
      points: asNumber(team.points),
      divisionId: asInt(team.divisionId),
    });
    return [standing];
  });

  if (teams.length === 0) {
    throw new Error("ESPN response did not include teams");
  }

  teams.sort((left, right) => {
    const seedLeft = left.playoffSeed ?? Number.MAX_SAFE_INTEGER;
    const seedRight = right.playoffSeed ?? Number.MAX_SAFE_INTEGER;
    if (seedLeft !== seedRight) {
      return seedLeft - seedRight;
    }
    const wins = (right.wins ?? -1) - (left.wins ?? -1);
    if (wins !== 0) {
      return wins;
    }
    return left.teamId - right.teamId;
  });

  return { leagueId: context.leagueId, season: context.season, teams };
}

export function parseRosters(
  payload: unknown,
  context: { leagueId: string; season: number; teamId?: number; scoringPeriodId?: number; sessionSwid?: string },
): RostersReport {
  const record = requireObject(payload, "rosters");
  const selected = asArray(record.teams).flatMap((entry) => {
    const team = asRecord(entry);
    const teamId = team ? asInt(team.id) : undefined;
    if (!team || teamId === undefined) {
      return [];
    }
    if (context.teamId !== undefined && teamId !== context.teamId) {
      return [];
    }
    const roster = asRecord(team.roster);
    const players = asArray(roster?.entries)
      .flatMap((item) => {
        const parsed = rosterPlayer(item);
        return parsed ? [parsed] : [];
      })
      .sort((left, right) => (left.lineupSlotId ?? 99) - (right.lineupSlotId ?? 99) || left.fullName.localeCompare(right.fullName));
    const teamRoster: TeamRoster = { teamId, name: fantasyTeamName(team), players };
    if (context.sessionSwid !== undefined) {
      teamRoster.mine = sessionOwnsTeam(team, context.sessionSwid);
    }
    const abbrev = asString(team.abbrev);
    if (abbrev) {
      teamRoster.abbrev = abbrev;
    }
    return [teamRoster];
  });

  if (context.teamId !== undefined && selected.length === 0) {
    throw new Error(`Team ${context.teamId} was not in the league`);
  }
  if (selected.length === 0) {
    throw new Error("ESPN response did not include rosters");
  }

  const report: RostersReport = {
    leagueId: context.leagueId,
    season: context.season,
    teams: selected,
  };
  if (context.scoringPeriodId !== undefined) {
    report.scoringPeriodId = context.scoringPeriodId;
  }
  return report;
}

export function parseFreeAgents(
  payload: unknown,
  context: { leagueId: string; season: number; scoringPeriodId: number; position?: string; limit: number },
): FreeAgent[] {
  const entries = playerEntries(payload);
  const slotId = context.position ? POSITION_FILTERS[context.position] : undefined;
  const agents = entries.flatMap((entry) => {
    const unwrapped = unwrapPlayer(entry);
    if (!unwrapped) {
      return [];
    }
    if (unwrapped.status === "ONTEAM") {
      return [];
    }
    if (slotId !== undefined && !eligibleForSlot(unwrapped.player, slotId)) {
      return [];
    }
    const summary = basePlayer(unwrapped.player);
    if (!summary) {
      return [];
    }
    const agent: FreeAgent = {
      playerId: summary.playerId,
      fullName: summary.fullName,
    };
    assign(agent, {
      status: unwrapped.status,
      position: summary.position,
      proTeam: summary.proTeam,
      injuryStatus: summary.injuryStatus,
      percentOwned: summary.percentOwned,
      fantasyPoints: unwrapped.fantasyPoints,
    });
    return [agent];
  });

  agents.sort((left, right) => (right.percentOwned ?? -1) - (left.percentOwned ?? -1) || left.fullName.localeCompare(right.fullName));
  return agents.slice(0, context.limit);
}

export function parseMatchups(
  payload: unknown,
  context: { leagueId: string; season: number; scoringPeriodId: number },
): MatchupReport {
  const record = requireObject(payload, "matchups");
  if (asArray(record.schedule).length === 0 && asArray(record.teams).length === 0) {
    throw new Error("ESPN response did not include matchups");
  }
  const names = teamDirectory(record);
  const seen = new Set<string>();
  const rows: MatchupRow[] = [];
  for (const entry of collectSchedule(record)) {
    const item = asRecord(entry);
    if (!item) {
      continue;
    }
    const home = matchupSide(asRecord(item.home), names, context.scoringPeriodId);
    const away = matchupSide(asRecord(item.away), names, context.scoringPeriodId);
    if (!home && !away) {
      continue;
    }
    const key = [
      asInt(item.matchupPeriodId) ?? "",
      home?.teamId ?? "",
      away?.teamId ?? "",
    ].join(":");
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const row: MatchupRow = {};
    const matchupPeriodId = asInt(item.matchupPeriodId);
    if (matchupPeriodId !== undefined) {
      row.matchupPeriodId = matchupPeriodId;
    }
    const winner = asString(item.winner);
    if (winner) {
      row.winner = winner;
    }
    if (home) {
      row.home = home;
    }
    if (away) {
      row.away = away;
    }
    rows.push(row);
  }

  const mappedPeriod = matchupPeriodForScoringPeriod(record, context.scoringPeriodId);
  const periodRows = mappedPeriod === undefined ? [] : rows.filter((row) => row.matchupPeriodId === mappedPeriod);
  const dailyRows = rows.filter((row) => row.home?.scoringPeriodPoints !== undefined || row.away?.scoringPeriodPoints !== undefined);
  const matchups = periodRows.length > 0 ? periodRows : dailyRows.length > 0 ? dailyRows : rows;

  const report: MatchupReport = {
    leagueId: context.leagueId,
    season: context.season,
    scoringPeriodId: context.scoringPeriodId,
    matchups,
  };
  if (mappedPeriod !== undefined) {
    report.matchupPeriodId = mappedPeriod;
  }
  return report;
}

export function parsePlayerDetail(
  payload: unknown,
  context: { season: number; scoringPeriodId?: number },
): PlayerSummary {
  const player = requireObject(payload, "a player");
  const summary = basePlayer(player);
  if (!summary) {
    throw new Error("ESPN response did not include a player");
  }
  const ranks = asRecord(asRecord(player.draftRanksByRankType)?.STANDARD);
  assign(summary, {
    draftRank: asNumber(ranks?.rank),
    auctionValue: asNumber(ranks?.auctionValue),
  });

  const stats = asArray(player.stats).flatMap((entry) => {
    const row = asRecord(entry);
    return row ? [row] : [];
  });
  const seasonRow = findStat(stats, context.season, 0, 0, 0);
  const projected = findStat(stats, context.season, 0, 1, 0);
  if (seasonRow) {
    const line = countingLine(seasonRow);
    if (Object.keys(line.totals).length > 0) {
      summary.seasonTotals = line.totals;
    }
    if (Object.keys(line.perGame).length > 0) {
      summary.seasonPerGame = line.perGame;
    }
  }
  const projectedPoints = asNumber(projected?.appliedAverage);
  if (projectedPoints !== undefined) {
    summary.espnDefaultProjectedPointsPerGame = round(projectedPoints, 2);
  }
  if (context.scoringPeriodId !== undefined) {
    const day = findStat(stats, context.season, context.scoringPeriodId, 0, 5);
    if (day) {
      const line = countingLine(day);
      if (Object.keys(line.totals).length > 0) {
        summary.scoringPeriod = { id: context.scoringPeriodId, totals: line.totals };
      }
    }
  }
  return summary;
}

export function compactPlayers(payload: unknown): PlayerSummary[] {
  const entries = Array.isArray(payload) ? payload : playerEntries(payload);
  return entries.flatMap((entry) => {
    const unwrapped = unwrapPlayer(entry);
    if (!unwrapped) {
      return [];
    }
    const summary = basePlayer(unwrapped.player);
    return summary ? [summary] : [];
  });
}

export function searchPlayers(
  players: readonly PlayerSummary[],
  name: string,
  limit: number,
): { matches: PlayerSummary[]; truncated: boolean } {
  const needle = name.toLowerCase();
  const found = players
    .filter((player) => player.fullName.toLowerCase().includes(needle))
    .sort((left, right) => (right.percentOwned ?? -1) - (left.percentOwned ?? -1) || left.fullName.localeCompare(right.fullName));
  return { matches: found.slice(0, limit), truncated: found.length > limit };
}

function assign(target: object, fields: Record<string, unknown>): void {
  const record = target as Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      record[key] = value;
    }
  }
}

function basePlayer(player: Record<string, unknown>): PlayerSummary | null {
  const playerId = asInt(player.id);
  const fullName = asString(player.fullName);
  if (playerId === undefined || !fullName) {
    return null;
  }
  const ownership = asRecord(player.ownership);
  const summary: PlayerSummary = { playerId, fullName };
  assign(summary, {
    position: positionLabel(asInt(player.defaultPositionId)),
    proTeam: proTeamLabel(asInt(player.proTeamId)),
    injuryStatus: asString(player.injuryStatus),
    active: asBoolean(player.active),
    percentOwned: asNumber(ownership?.percentOwned),
    percentStarted: asNumber(ownership?.percentStarted),
  });
  return summary;
}

interface UnwrappedPlayer {
  player: Record<string, unknown>;
  status?: string;
  fantasyPoints?: number;
}

function unwrapPlayer(entry: unknown): UnwrappedPlayer | null {
  const record = asRecord(entry);
  if (!record) {
    return null;
  }
  const pool = asRecord(record.playerPoolEntry);
  const nested = asRecord(record.player) ?? asRecord(pool?.player);
  const player = nested ?? (asString(record.fullName) && asInt(record.id) !== undefined ? record : null);
  if (!player) {
    return null;
  }
  const unwrapped: UnwrappedPlayer = { player };
  const status = asString(record.status) ?? asString(pool?.status);
  const fantasyPoints = asNumber(record.appliedStatTotal) ?? asNumber(pool?.appliedStatTotal);
  if (status) {
    unwrapped.status = status;
  }
  if (fantasyPoints !== undefined) {
    unwrapped.fantasyPoints = fantasyPoints;
  }
  return unwrapped;
}

function playerEntries(payload: unknown): unknown[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  const record = requireObject(payload, "players");
  if (!Array.isArray(record.players)) {
    throw new Error("ESPN response did not include a player list");
  }
  return record.players;
}

function rosterPlayer(entry: unknown): RosterPlayer | null {
  const record = asRecord(entry);
  if (!record) {
    return null;
  }
  const unwrapped = unwrapPlayer(entry);
  if (!unwrapped) {
    return null;
  }
  const summary = basePlayer(unwrapped.player);
  if (!summary) {
    return null;
  }
  const player: RosterPlayer = { playerId: summary.playerId, fullName: summary.fullName };
  const lineupSlotId = asInt(record.lineupSlotId);
  assign(player, {
    lineupSlotId,
    lineupSlot: slotLabel(lineupSlotId),
    position: summary.position,
    proTeam: summary.proTeam,
    injuryStatus: summary.injuryStatus,
    percentOwned: summary.percentOwned,
    fantasyPoints: unwrapped.fantasyPoints,
  });
  return player;
}

function eligibleForSlot(player: Record<string, unknown>, slotId: number): boolean {
  const eligible = asArray(player.eligibleSlots).flatMap((value) => {
    const slot = asInt(value);
    return slot === undefined ? [] : [slot];
  });
  if (eligible.length > 0) {
    return eligible.includes(slotId);
  }
  return true;
}

function teamDirectory(record: Record<string, unknown>): Map<number, { name: string; abbrev?: string }> {
  const directory = new Map<number, { name: string; abbrev?: string }>();
  for (const entry of asArray(record.teams)) {
    const team = asRecord(entry);
    const teamId = team ? asInt(team.id) : undefined;
    if (!team || teamId === undefined) {
      continue;
    }
    const info: { name: string; abbrev?: string } = { name: fantasyTeamName(team) };
    const abbrev = asString(team.abbrev);
    if (abbrev) {
      info.abbrev = abbrev;
    }
    directory.set(teamId, info);
  }
  return directory;
}

function collectSchedule(record: Record<string, unknown>): unknown[] {
  const direct = asArray(record.schedule);
  if (direct.length > 0) {
    return direct;
  }
  const rows: unknown[] = [];
  for (const entry of asArray(record.teams)) {
    const team = asRecord(entry);
    if (team) {
      rows.push(...asArray(team.schedule));
    }
  }
  return rows;
}

function matchupSide(
  side: Record<string, unknown> | null,
  names: Map<number, { name: string; abbrev?: string }>,
  scoringPeriodId: number,
): MatchupSide | null {
  if (!side) {
    return null;
  }
  const teamId = asInt(side.teamId);
  if (teamId === undefined || teamId === 0) {
    return null;
  }
  const result: MatchupSide = { teamId };
  const known = names.get(teamId);
  assign(result, {
    name: known?.name,
    abbrev: known?.abbrev,
    scoringPeriodPoints: asNumber(asRecord(side.pointsByScoringPeriod)?.[String(scoringPeriodId)]),
    matchupPoints: asNumber(side.totalPoints),
  });
  return result;
}

function matchupPeriodForScoringPeriod(record: Record<string, unknown>, scoringPeriodId: number): number | undefined {
  const settings = asRecord(record.settings);
  const schedule = asRecord(settings?.scheduleSettings);
  const scoring = asRecord(settings?.scoringSettings);
  const periods = schedule?.matchupPeriods ?? scoring?.matchupPeriods;
  if (Array.isArray(periods)) {
    for (const entry of periods) {
      const period = asRecord(entry);
      if (!period) {
        continue;
      }
      const id = asInt(period.id) ?? asInt(period.matchupPeriodId);
      if (id !== undefined && periodContains(period, scoringPeriodId)) {
        return id;
      }
    }
    return undefined;
  }
  if (!isRecord(periods)) {
    return undefined;
  }
  for (const [key, value] of Object.entries(periods)) {
    const keyId = Number(key);
    if (Array.isArray(value) && Number.isInteger(keyId) && value.some((item) => asInt(item) === scoringPeriodId)) {
      return keyId;
    }
    const period = asRecord(value);
    if (!period) {
      continue;
    }
    const id = asInt(period.id) ?? (Number.isInteger(keyId) ? keyId : undefined);
    if (id !== undefined && periodContains(period, scoringPeriodId)) {
      return id;
    }
  }
  return undefined;
}

function periodContains(period: Record<string, unknown>, scoringPeriodId: number): boolean {
  if (asArray(period.scoringPeriodIds).some((item) => asInt(item) === scoringPeriodId)) {
    return true;
  }
  const start = asInt(period.startScoringPeriod) ?? asInt(period.startScoringPeriodId);
  const end = asInt(period.endScoringPeriod) ?? asInt(period.endScoringPeriodId);
  return start !== undefined && end !== undefined && scoringPeriodId >= start && scoringPeriodId <= end;
}

function findStat(
  rows: readonly Record<string, unknown>[],
  seasonId: number,
  scoringPeriodId: number,
  statSourceId: number,
  statSplitTypeId: number,
): Record<string, unknown> | undefined {
  return rows.find((row) =>
    asInt(row.seasonId) === seasonId &&
    asInt(row.scoringPeriodId) === scoringPeriodId &&
    asInt(row.statSourceId) === statSourceId &&
    asInt(row.statSplitTypeId) === statSplitTypeId,
  );
}

function countingLine(row: Record<string, unknown>): { totals: Record<string, number>; perGame: Record<string, number> } {
  const raw = asRecord(row.stats) ?? {};
  const totals: Record<string, number> = {};
  for (const [name, statId] of Object.entries(COUNTING_STAT_IDS)) {
    const value = asNumber(raw[String(statId)]);
    if (value !== undefined) {
      totals[name] = value;
    }
  }
  const games = totals.gamesPlayed;
  const perGame: Record<string, number> = {};
  if (games !== undefined && games > 0) {
    for (const [name, value] of Object.entries(totals)) {
      if (name === "gamesPlayed") {
        continue;
      }
      perGame[name] = round(value / games, 2);
    }
  }
  return { totals, perGame };
}
