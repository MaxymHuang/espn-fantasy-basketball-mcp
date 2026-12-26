export interface EspnCookies {
  espnS2: string;
  swid: string;
}

export interface EspnConfig {
  season: number;
  leagueId: string | null;
  /** Fantasy team id to use when a write omits teamId. Null asks the session which team it manages. */
  teamId: number | null;
  cookies: EspnCookies | null;
}

export interface LeagueRef {
  leagueId?: string;
  season?: number;
}

export interface RosterSlotCount {
  slotId: number;
  slot: string;
  count: number;
}

export interface ScoringRule {
  statId: number;
  stat: string;
  points: number;
  reverse?: boolean;
}

export interface LeagueSettings {
  leagueId: string;
  season: number;
  name?: string;
  size?: number;
  isPublic?: boolean;
  scoringType?: string;
  scoringPeriodId?: number;
  currentMatchupPeriod?: number;
  latestScoringPeriod?: number;
  isActive?: boolean;
  rosterSlots: RosterSlotCount[];
  acquisitionType?: string;
  waiverHours?: number;
  waiverBudget?: number;
  minimumBid?: number;
  matchupAcquisitionLimit?: number;
  matchupPeriodCount?: number;
  playoffTeamCount?: number;
  playoffSeedingRule?: string;
  scoringRules?: ScoringRule[];
  scoringRulesTruncated?: boolean;
}

export interface TeamStanding {
  teamId: number;
  name: string;
  abbrev?: string;
  wins?: number;
  losses?: number;
  ties?: number;
  percentage?: number;
  pointsFor?: number;
  pointsAgainst?: number;
  streakType?: string;
  streakLength?: number;
  playoffSeed?: number;
  waiverRank?: number;
  points?: number;
  divisionId?: number;
  /** True when this team is managed by the signed-in session. Owner ids are not included. */
  mine?: boolean;
}

export interface TeamsReport {
  leagueId: string;
  season: number;
  teams: TeamStanding[];
  note?: string;
}

export interface RosterPlayer {
  playerId: number;
  fullName: string;
  lineupSlotId?: number;
  lineupSlot?: string;
  position?: string;
  proTeam?: string;
  injuryStatus?: string;
  percentOwned?: number;
  fantasyPoints?: number;
}

export interface TeamRoster {
  teamId: number;
  name: string;
  abbrev?: string;
  mine?: boolean;
  players: RosterPlayer[];
}

export interface RostersReport {
  leagueId: string;
  season: number;
  scoringPeriodId?: number;
  teams: TeamRoster[];
}

export interface FreeAgent {
  playerId: number;
  fullName: string;
  status?: string;
  position?: string;
  proTeam?: string;
  injuryStatus?: string;
  percentOwned?: number;
  fantasyPoints?: number;
}

export interface FreeAgentsReport {
  leagueId: string;
  season: number;
  scoringPeriodId: number;
  position?: string;
  players: FreeAgent[];
}

export interface MatchupSide {
  teamId: number;
  name?: string;
  abbrev?: string;
  scoringPeriodPoints?: number;
  matchupPoints?: number;
}

export interface MatchupRow {
  matchupPeriodId?: number;
  winner?: string;
  home?: MatchupSide;
  away?: MatchupSide;
}

export interface MatchupReport {
  leagueId: string;
  season: number;
  scoringPeriodId: number;
  matchupPeriodId?: number;
  matchups: MatchupRow[];
}

export interface PlayerSummary {
  playerId: number;
  fullName: string;
  position?: string;
  proTeam?: string;
  injuryStatus?: string;
  active?: boolean;
  percentOwned?: number;
  percentStarted?: number;
  draftRank?: number;
  auctionValue?: number;
  seasonTotals?: Record<string, number>;
  seasonPerGame?: Record<string, number>;
  espnDefaultProjectedPointsPerGame?: number;
  scoringPeriod?: {
    id: number;
    totals: Record<string, number>;
  };
}

export interface PlayerLookupReport {
  season: number;
  source: "player-endpoint" | "public-player-pool";
  name?: string;
  playerId?: number;
  note: string;
  truncated?: boolean;
  matches: PlayerSummary[];
}

export interface FantasyReader {
  leagueSettings(input: LeagueRef): Promise<LeagueSettings>;
  teams(input: LeagueRef): Promise<TeamsReport>;
  rosters(input: LeagueRef & { teamId?: number; scoringPeriodId?: number }): Promise<RostersReport>;
  freeAgents(
    input: LeagueRef & { scoringPeriodId?: number; limit?: number; position?: string },
  ): Promise<FreeAgentsReport>;
  matchups(input: LeagueRef & { scoringPeriodId?: number }): Promise<MatchupReport>;
  lookupPlayer(input: {
    season?: number;
    playerId?: number;
    name?: string;
    limit?: number;
  }): Promise<PlayerLookupReport>;
  pendingTransactions(input: LeagueRef & { teamId?: number }): Promise<PendingTransactionsReport>;
  myTeams(input: LeagueRef): Promise<TeamsReport>;
}

export interface WriteContext {
  leagueId?: string;
  season?: number;
  /** Fantasy team id. Omit it to use ESPN_TEAM_ID, or the one team this session manages. */
  teamId?: number;
  scoringPeriodId?: number;
  /** Send the transaction. Omitted or false returns a preview and does not POST. */
  confirm?: boolean;
}

export interface LineupMoveInput {
  playerId: number;
  fromSlot: number | string;
  toSlot: number | string;
}

export interface SetLineupInput extends WriteContext {
  moves: LineupMoveInput[];
  /** Use FUTURE_ROSTER for a later scoring period. IR is still a lineup slot, not this flag. */
  future?: boolean;
}

export interface AddFreeAgentInput extends WriteContext {
  playerId: number;
  dropPlayerIds?: number[];
}

export interface DropPlayersInput extends WriteContext {
  playerIds: number[];
}

export interface WaiverClaimInput extends WriteContext {
  playerId: number;
  dropPlayerIds?: number[];
  bidAmount?: number;
}

export interface CancelWaiverInput extends WriteContext {
  transactionId: string;
}

export interface UpdateWaiverBidInput extends WriteContext {
  transactionId: string;
  bidAmount: number;
}

export interface TradeFaab {
  amount: number;
  fromTeamId: number;
}

export interface ProposeTradeInput extends WriteContext {
  otherTeamId: number;
  givePlayerIds?: number[];
  receivePlayerIds?: number[];
  faab?: TradeFaab;
  comment?: string;
  /** Unix timestamp in milliseconds. Omitted proposals leave expiration to ESPN. */
  expiresAt?: number;
}

export interface AcceptTradeInput extends WriteContext {
  transactionId: string;
  dropPlayerIds?: number[];
}

export interface DeclineTradeInput extends WriteContext {
  transactionId: string;
  comment?: string;
}

export interface CancelTradeInput extends WriteContext {
  transactionId: string;
}

export interface LineupMoveItem {
  playerId: number;
  type: "LINEUP";
  fromLineupSlotId: number;
  toLineupSlotId: number;
}

export interface AddMoveItem {
  playerId: number;
  type: "ADD";
  toTeamId: number;
}

export interface DropMoveItem {
  playerId: number;
  type: "DROP";
  fromTeamId: number;
}

export interface TradeMoveItem {
  playerId: number;
  type: "TRADE";
  fromTeamId: number;
  toTeamId: number;
}

export interface BudgetMoveItem {
  acquisitionBudget: number;
  fromTeamId: number;
  toTeamId: number;
  type: "ACQUISITION_BUDGET_TRADE";
}

export type TransactionItem = LineupMoveItem | AddMoveItem | DropMoveItem | TradeMoveItem | BudgetMoveItem;

export type TransactionType =
  | "ROSTER"
  | "FUTURE_ROSTER"
  | "FREEAGENT"
  | "WAIVER"
  | "TRADE_PROPOSAL"
  | "TRADE_ACCEPT"
  | "TRADE_DECLINE";

export interface FantasyTransaction {
  isLeagueManager: false;
  teamId: number;
  type: TransactionType;
  scoringPeriodId: number;
  executionType: "EXECUTE" | "CANCEL";
  items?: TransactionItem[];
  bidAmount?: number;
  relatedTransactionId?: string;
  comment?: string;
  expirationDate?: number;
}

export interface WaiverBidUpdate {
  bidAmount: number;
}

export type WriteBody = FantasyTransaction | WaiverBidUpdate;

export interface TransactionResultItem {
  playerId?: number;
  type?: string;
  fromTeamId?: number;
  toTeamId?: number;
  fromLineupSlotId?: number;
  toLineupSlotId?: number;
  acquisitionBudget?: number;
}

export interface TransactionResult {
  id?: string;
  type?: string;
  status?: string;
  executionType?: string;
  teamId?: number;
  bidAmount?: number;
  scoringPeriodId?: number;
  relatedTransactionId?: string;
  items?: TransactionResultItem[];
}

export interface WriteReport {
  preview: boolean;
  sent: boolean;
  confirm: boolean;
  method: "POST";
  url: string;
  body: WriteBody;
  note: string;
  result?: TransactionResult;
}

export interface PendingTransaction {
  id: string;
  type?: string;
  status?: string;
  teamId?: number;
  bidAmount?: number;
  scoringPeriodId?: number;
  executionType?: string;
  relatedTransactionId?: string;
  items: TransactionResultItem[];
}

export interface PendingTransactionsReport {
  leagueId: string;
  season: number;
  teamId?: number;
  source: "pendingTransactions" | "transactions";
  truncated?: boolean;
  transactions: PendingTransaction[];
}

export interface FantasyWriter {
  setLineup(input: SetLineupInput): Promise<WriteReport>;
  addFreeAgent(input: AddFreeAgentInput): Promise<WriteReport>;
  dropPlayers(input: DropPlayersInput): Promise<WriteReport>;
  claimWaiver(input: WaiverClaimInput): Promise<WriteReport>;
  cancelWaiverClaim(input: CancelWaiverInput): Promise<WriteReport>;
  updateWaiverBid(input: UpdateWaiverBidInput): Promise<WriteReport>;
  proposeTrade(input: ProposeTradeInput): Promise<WriteReport>;
  acceptTrade(input: AcceptTradeInput): Promise<WriteReport>;
  declineTrade(input: DeclineTradeInput): Promise<WriteReport>;
  cancelTrade(input: CancelTradeInput): Promise<WriteReport>;
}

export type FantasyApi = FantasyReader & FantasyWriter;
