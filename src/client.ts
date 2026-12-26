import {
  MAX_LEAGUE_BYTES,
  MAX_PLAYER_BYTES,
  MAX_PLAYER_POOL_BYTES,
  MAX_WRITE_BYTES,
  POSITION_FILTERS,
} from "./constants.js";
import {
  assertLeagueId,
  assertPlayerId,
  assertPlayerName,
  assertScoringPeriod,
  assertSeason,
  assertTeamId,
  assertWritePath,
  cookieHeader,
  leaguePath,
  publicError,
  readLimited,
  readsUrl,
  redactSecrets,
  writesUrl,
} from "./guard.js";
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
} from "./parse.js";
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
  type PreparedWrite,
} from "./transactions.js";
import type {
  AcceptTradeInput,
  AddFreeAgentInput,
  CancelTradeInput,
  CancelWaiverInput,
  DeclineTradeInput,
  DropPlayersInput,
  EspnConfig,
  FantasyApi,
  FreeAgentsReport,
  LeagueRef,
  LeagueSettings,
  MatchupReport,
  PendingTransactionsReport,
  PlayerLookupReport,
  PlayerSummary,
  ProposeTradeInput,
  RostersReport,
  SetLineupInput,
  TeamsReport,
  UpdateWaiverBidInput,
  WaiverClaimInput,
  WriteReport,
} from "./types.js";

export type FetchLike = (input: URL | string, init?: RequestInit) => Promise<Response>;

const PLAYER_NOTE =
  "Public ESPN player profile. Projected points use ESPN default scoring, which can differ from a league's settings.";
const NAME_NOTE =
  "Name search uses the public ESPN player pool, cached in memory for this process. It does not show which fantasy team owns the player. Projected points use ESPN default scoring.";

/**
 * ESPN fantasy basketball client.
 * Reads are GET requests to the reads host. Writes are POST requests to the write
 * host, and only after confirm is true. Redirects are refused on both so session
 * cookies cannot be forwarded anywhere else. Cookie values are never returned.
 */
export class EspnClient implements FantasyApi {
  private readonly directoryCache = new Map<number, PlayerSummary[]>();
  private readonly directoryInflight = new Map<number, Promise<PlayerSummary[]>>();
  private readonly scoringPeriodCache = new Map<number, number>();
  private readonly myTeamCache = new Map<string, number[]>();

  constructor(
    private readonly config: EspnConfig,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async leagueSettings(input: LeagueRef = {}): Promise<LeagueSettings> {
    const { season, leagueId } = this.resolveLeague(input);
    const payload = await this.getJson(leaguePath(season, leagueId, ["mSettings"]), MAX_LEAGUE_BYTES);
    return this.checked(parseLeagueSettings(payload, { season, leagueId }));
  }

  async teams(input: LeagueRef = {}): Promise<TeamsReport> {
    const { season, leagueId } = this.resolveLeague(input);
    const payload = await this.getJson(leaguePath(season, leagueId, ["mTeam"]), MAX_LEAGUE_BYTES);
    const report = this.checked(parseTeams(payload, { season, leagueId, ...this.sessionContext() }));
    if (this.config.cookies) {
      this.myTeamCache.set(
        `${season}:${leagueId}`,
        report.teams.flatMap((team) => (team.mine === true ? [team.teamId] : [])),
      );
    }
    return report;
  }

  async myTeams(input: LeagueRef = {}): Promise<TeamsReport> {
    if (!this.config.cookies) {
      throw new Error(
        "Private teams require ESPN_S2 and ESPN_SWID in the server environment. They are not tool arguments.",
      );
    }
    const report = await this.teams(input);
    const teams = report.teams.filter((team) => team.mine === true);
    const mine: TeamsReport = { leagueId: report.leagueId, season: report.season, teams };
    if (teams.length === 0) {
      mine.note = "The signed-in session does not manage a team in this league.";
    }
    return this.checked(mine);
  }

  async rosters(input: LeagueRef & { teamId?: number; scoringPeriodId?: number } = {}): Promise<RostersReport> {
    const { season, leagueId } = this.resolveLeague(input);
    const teamId = input.teamId === undefined ? undefined : assertTeamId(input.teamId);
    const scoringPeriodId = await this.resolveScoringPeriod(season, input.scoringPeriodId);
    const payload = await this.getJson(
      leaguePath(season, leagueId, ["mRoster", "mTeam"], scoringPeriodId),
      MAX_LEAGUE_BYTES,
    );
    return this.checked(parseRosters(payload, { season, leagueId, teamId, scoringPeriodId, ...this.sessionContext() }));
  }

  async freeAgents(
    input: LeagueRef & { scoringPeriodId?: number; limit?: number; position?: string } = {},
  ): Promise<FreeAgentsReport> {
    const { season, leagueId } = this.resolveLeague(input);
    const scoringPeriodId = await this.resolveScoringPeriod(season, input.scoringPeriodId);
    const limit = normalizeLimit(input.limit, 25, 50, "Free agent limit");
    const slotId = positionSlot(input.position);
    const playersFilter: Record<string, unknown> = {
      filterStatus: { value: ["FREEAGENT", "WAIVERS"] },
      limit,
      offset: 0,
      sortPercOwned: { sortPriority: 1, sortAsc: false },
    };
    if (slotId !== undefined) {
      playersFilter.filterSlotIds = { value: [slotId] };
    }
    const filterHeader = JSON.stringify({ players: playersFilter });
    if (/[\r\n]/.test(filterHeader)) {
      throw new Error("Refusing to send an invalid player filter");
    }
    const payload = await this.getJson(
      leaguePath(season, leagueId, ["kona_player_info"], scoringPeriodId),
      MAX_LEAGUE_BYTES,
      { "X-Fantasy-Filter": filterHeader },
    );
    const report: FreeAgentsReport = {
      leagueId,
      season,
      scoringPeriodId,
      players: parseFreeAgents(payload, {
        leagueId,
        season,
        scoringPeriodId,
        limit,
        ...(input.position ? { position: input.position } : {}),
      }),
    };
    if (input.position) {
      report.position = input.position;
    }
    return this.checked(report);
  }

  async matchups(input: LeagueRef & { scoringPeriodId?: number } = {}): Promise<MatchupReport> {
    const { season, leagueId } = this.resolveLeague(input);
    const scoringPeriodId = await this.resolveScoringPeriod(season, input.scoringPeriodId);
    const payload = await this.getJson(
      leaguePath(season, leagueId, ["mMatchup", "mMatchupScore", "mTeam"], scoringPeriodId),
      MAX_LEAGUE_BYTES,
    );
    return this.checked(parseMatchups(payload, { season, leagueId, scoringPeriodId }));
  }

  async lookupPlayer(input: {
    season?: number;
    playerId?: number;
    name?: string;
    limit?: number;
  } = {}): Promise<PlayerLookupReport> {
    const season = assertSeason(input.season ?? this.config.season);
    if (input.playerId !== undefined) {
      const playerId = assertPlayerId(input.playerId);
      const report: PlayerLookupReport = {
        season,
        source: "player-endpoint",
        playerId,
        note: PLAYER_NOTE,
        matches: [await this.playerDetail(season, playerId)],
      };
      return this.checked(report);
    }
    if (input.name === undefined) {
      throw new Error("Pass playerId or name");
    }
    const name = assertPlayerName(input.name);
    const limit = normalizeLimit(input.limit, 10, 25, "Player lookup limit");
    const directory = await this.playerDirectory(season);
    const found = searchPlayers(directory, name, limit);
    let matches = found.matches;
    const only = matches[0];
    if (matches.length === 1 && only) {
      matches = [await this.playerDetail(season, only.playerId)];
    }
    const report: PlayerLookupReport = {
      season,
      source: "public-player-pool",
      name,
      note: NAME_NOTE,
      matches,
    };
    if (found.truncated) {
      report.truncated = true;
    }
    return this.checked(report);
  }

  async pendingTransactions(input: LeagueRef & { teamId?: number } = {}): Promise<PendingTransactionsReport> {
    const { season, leagueId } = this.resolveLeague(input);
    const teamId = input.teamId === undefined ? undefined : assertTeamId(input.teamId);
    const payload = await this.getJson(leaguePath(season, leagueId, ["mTransactions", "mStatus"]), MAX_LEAGUE_BYTES);
    return this.checked(parsePendingTransactions(payload, { season, leagueId, ...(teamId === undefined ? {} : { teamId }) }));
  }

  async setLineup(input: SetLineupInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(prepareLineup({ ...ctx, moves: input.moves, future: input.future === true }), input.confirm);
  }

  async addFreeAgent(input: AddFreeAgentInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareFreeAgent({ ...ctx, playerId: input.playerId, dropPlayerIds: input.dropPlayerIds }),
      input.confirm,
    );
  }

  async dropPlayers(input: DropPlayersInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(prepareDrops({ ...ctx, playerIds: input.playerIds }), input.confirm);
  }

  async claimWaiver(input: WaiverClaimInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareWaiverClaim({
        ...ctx,
        playerId: input.playerId,
        dropPlayerIds: input.dropPlayerIds,
        bidAmount: input.bidAmount,
      }),
      input.confirm,
    );
  }

  async cancelWaiverClaim(input: CancelWaiverInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(prepareCancelWaiver({ ...ctx, transactionId: input.transactionId }), input.confirm);
  }

  async updateWaiverBid(input: UpdateWaiverBidInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareWaiverBid({ ...ctx, transactionId: input.transactionId, bidAmount: input.bidAmount }),
      input.confirm,
    );
  }

  async proposeTrade(input: ProposeTradeInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareTradeProposal({
        ...ctx,
        otherTeamId: input.otherTeamId,
        givePlayerIds: input.givePlayerIds,
        receivePlayerIds: input.receivePlayerIds,
        faab: input.faab,
        comment: input.comment,
        expiresAt: input.expiresAt,
      }),
      input.confirm,
    );
  }

  async acceptTrade(input: AcceptTradeInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareAcceptTrade({ ...ctx, transactionId: input.transactionId, dropPlayerIds: input.dropPlayerIds }),
      input.confirm,
    );
  }

  async declineTrade(input: DeclineTradeInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(
      prepareDeclineTrade({ ...ctx, transactionId: input.transactionId, comment: input.comment }),
      input.confirm,
    );
  }

  async cancelTrade(input: CancelTradeInput): Promise<WriteReport> {
    const ctx = await this.writeContext(input);
    return this.submit(prepareCancelTrade({ ...ctx, transactionId: input.transactionId }), input.confirm);
  }

  private async playerDetail(season: number, playerId: number): Promise<PlayerSummary> {
    let scoringPeriodId: number | undefined;
    try {
      scoringPeriodId = await this.currentScoringPeriod(season);
    } catch {
      scoringPeriodId = undefined;
    }
    const period = scoringPeriodId === undefined ? "" : `&scoringPeriodId=${scoringPeriodId}`;
    const payload = await this.getJson(
      `/apis/v3/games/fba/seasons/${season}/players/${assertPlayerId(playerId)}?view=kona_player_info${period}`,
      MAX_PLAYER_BYTES,
    );
    return parsePlayerDetail(payload, { season, ...(scoringPeriodId === undefined ? {} : { scoringPeriodId }) });
  }

  private playerDirectory(season: number): Promise<PlayerSummary[]> {
    const cached = this.directoryCache.get(season);
    if (cached) {
      return Promise.resolve(cached);
    }
    const existing = this.directoryInflight.get(season);
    if (existing) {
      return existing;
    }
    const pending = this.loadDirectory(season);
    this.directoryInflight.set(season, pending);
    return pending;
  }

  private async loadDirectory(season: number): Promise<PlayerSummary[]> {
    try {
      // Without X-Fantasy-Filter this route returns only the first 50 names.
      // With the header it returns the whole public pool and ignores filter limits,
      // so name matching happens locally after one cached download.
      const payload = await this.getJson(
        `/apis/v3/games/fba/seasons/${assertSeason(season)}/players?view=kona_player_info`,
        MAX_PLAYER_POOL_BYTES,
        { "X-Fantasy-Filter": JSON.stringify({ players: {} }) },
      );
      const players = compactPlayers(payload);
      if (players.length === 0) {
        throw new Error("ESPN player pool was empty");
      }
      this.directoryCache.set(season, players);
      return players;
    } finally {
      this.directoryInflight.delete(season);
    }
  }

  private async currentScoringPeriod(season: number): Promise<number> {
    const cached = this.scoringPeriodCache.get(season);
    if (cached !== undefined) {
      return cached;
    }
    const payload = await this.getJson(
      `/apis/v3/games/fba/seasons/${assertSeason(season)}?view=kona_game_state`,
      MAX_LEAGUE_BYTES,
    );
    const id = assertScoringPeriod(parseCurrentScoringPeriod(payload));
    this.scoringPeriodCache.set(season, id);
    return id;
  }

  private async resolveScoringPeriod(season: number, scoringPeriodId: number | undefined): Promise<number> {
    return scoringPeriodId === undefined ? this.currentScoringPeriod(season) : assertScoringPeriod(scoringPeriodId);
  }

  private requireCookies(): void {
    if (!this.config.cookies) {
      throw new Error(
        "Roster changes require ESPN_S2 and ESPN_SWID in the server environment. They are not tool arguments.",
      );
    }
    cookieHeader(this.config.cookies);
  }

  private sessionContext(): { sessionSwid?: string } {
    const swid = this.config.cookies?.swid;
    return swid === undefined ? {} : { sessionSwid: swid };
  }

  private async myTeamIds(season: number, leagueId: string): Promise<number[]> {
    const key = `${season}:${leagueId}`;
    const cached = this.myTeamCache.get(key);
    if (cached) {
      return cached;
    }
    await this.teams({ season, leagueId });
    return this.myTeamCache.get(key) ?? [];
  }

  private async resolveTeamId(season: number, leagueId: string, teamId: number | undefined): Promise<number> {
    if (teamId !== undefined) {
      return assertTeamId(teamId);
    }
    if (this.config.teamId !== null) {
      return assertTeamId(this.config.teamId);
    }
    const mine = await this.myTeamIds(season, leagueId);
    if (mine.length === 1) {
      const only = mine[0];
      if (only !== undefined) {
        return only;
      }
    }
    if (mine.length === 0) {
      throw new Error(
        "The signed-in session does not manage a team in this league. Pass teamId or set ESPN_TEAM_ID.",
      );
    }
    throw new Error(`This session manages more than one team (${mine.join(", ")}). Pass teamId or set ESPN_TEAM_ID.`);
  }

  private async writeContext(input: {
    leagueId?: string;
    season?: number;
    teamId?: number;
    scoringPeriodId?: number;
  }): Promise<{ season: number; leagueId: string; teamId: number; scoringPeriodId: number }> {
    this.requireCookies();
    const { season, leagueId } = this.resolveLeague(input);
    const teamId = await this.resolveTeamId(season, leagueId, input.teamId);
    const scoringPeriodId = await this.resolveScoringPeriod(season, input.scoringPeriodId);
    return { season, leagueId, teamId, scoringPeriodId };
  }

  private async submit(prepared: PreparedWrite, confirm: boolean | undefined): Promise<WriteReport> {
    this.requireCookies();
    const url = writesUrl(prepared.path);
    assertWritePath(url);
    const raw = JSON.stringify(prepared.body);
    if (raw.length > 16_384) {
      throw new Error("Transaction is too large");
    }
    const secrets = this.secretValues().filter((secret) => secret.length >= 8);
    if (secrets.some((secret) => raw.includes(secret))) {
      throw new Error("Refusing to send a transaction that includes session credentials");
    }
    const sending = confirm === true;
    const report: WriteReport = {
      preview: !sending,
      sent: false,
      confirm: sending,
      method: "POST",
      url: url.toString(),
      body: prepared.body,
      note: sending
        ? "Sent to the ESPN fantasy write API."
        : "Preview only. The transaction was not sent. Pass confirm: true to send this exact body.",
    };
    if (!sending) {
      return this.checked(report);
    }
    const payload = await this.postJson(url, raw);
    try {
      report.result = parseWriteResult(payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ESPN did not accept the transaction";
      throw new Error(redactSecrets(message, this.secretValues()));
    }
    report.preview = false;
    report.sent = true;
    return this.checked(report);
  }

  private resolveLeague(input: LeagueRef): { season: number; leagueId: string } {
    const season = assertSeason(input.season ?? this.config.season);
    const leagueRaw = input.leagueId ?? this.config.leagueId;
    if (!leagueRaw) {
      throw new Error("League id is required. Set ESPN_LEAGUE_ID or pass leagueId.");
    }
    return { season, leagueId: assertLeagueId(leagueRaw) };
  }

  private checked<T>(value: T): T {
    const secrets = this.secretValues().filter((secret) => secret.length >= 8);
    if (secrets.some((secret) => JSON.stringify(value).includes(secret))) {
      throw new Error("Refusing to return a response that echoed session credentials");
    }
    return value;
  }

  private secretValues(): string[] {
    return this.config.cookies ? [this.config.cookies.espnS2, this.config.cookies.swid] : [];
  }

  private async getJson(path: string, maxBytes: number, extraHeaders?: Record<string, string>): Promise<unknown> {
    const url = readsUrl(path);
    const headers = new Headers();
    headers.set("Accept", "application/json");
    headers.set("User-Agent", "espn-fantasy-basketball-mcp");
    if (extraHeaders) {
      for (const [key, value] of Object.entries(extraHeaders)) {
        if (key.toLowerCase() === "cookie" || /[\r\n]/.test(key) || /[\r\n]/.test(value)) {
          throw new Error("Refusing to send an invalid request header");
        }
        headers.set(key, value);
      }
    }
    if (this.config.cookies) {
      headers.set("Cookie", cookieHeader(this.config.cookies));
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(maxBytes > MAX_LEAGUE_BYTES ? 45_000 : 20_000),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      throw new Error(`ESPN fantasy request failed (${name})`);
    }

    if (response.status >= 300 && response.status < 400) {
      throw new Error("Refusing to follow a redirect from the ESPN fantasy API");
    }

    const body = await readLimited(response, maxBytes);
    if (!response.ok) {
      throw new Error(publicError(response.status, body, this.secretValues()));
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new Error(`ESPN fantasy response was not JSON (status ${response.status})`);
    }
  }

  private async postJson(url: URL, rawBody: string): Promise<unknown> {
    assertWritePath(url);
    if (!this.config.cookies) {
      throw new Error(
        "Roster changes require ESPN_S2 and ESPN_SWID in the server environment. They are not tool arguments.",
      );
    }
    const headers = new Headers();
    headers.set("Accept", "application/json");
    headers.set("Content-Type", "application/json");
    headers.set("User-Agent", "espn-fantasy-basketball-mcp");
    headers.set("Cookie", cookieHeader(this.config.cookies));

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers,
        body: rawBody,
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "Error";
      throw new Error(`ESPN fantasy write failed (${name})`);
    }

    if (response.status >= 300 && response.status < 400) {
      throw new Error("Refusing to follow a redirect from the ESPN fantasy write API");
    }

    const body = await readLimited(response, MAX_WRITE_BYTES);
    if (!response.ok) {
      throw new Error(publicError(response.status, body, this.secretValues(), "write"));
    }
    try {
      return JSON.parse(body) as unknown;
    } catch {
      throw new Error(`ESPN fantasy write response was not JSON (status ${response.status})`);
    }
  }
}

function normalizeLimit(limit: number | undefined, fallback: number, max: number, label: string): number {
  const value = limit ?? fallback;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(`${label} must be an integer from 1 to ${max}`);
  }
  return value;
}

function positionSlot(position: string | undefined): number | undefined {
  if (position === undefined) {
    return undefined;
  }
  const slotId = POSITION_FILTERS[position];
  if (slotId === undefined) {
    throw new Error("Unknown position filter");
  }
  return slotId;
}
