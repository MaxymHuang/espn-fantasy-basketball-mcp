import {
  assertBidAmount,
  assertComment,
  assertExpiresAt,
  assertFaab,
  assertPlayerId,
  assertScoringPeriod,
  assertSeason,
  assertTeamId,
  assertTransactionId,
  lineupSlotId,
  transactionPath,
  waiverBidPath,
} from "./guard.js";
import type {
  AcceptTradeInput,
  AddFreeAgentInput,
  AddMoveItem,
  BudgetMoveItem,
  CancelTradeInput,
  CancelWaiverInput,
  DeclineTradeInput,
  DropMoveItem,
  DropPlayersInput,
  FantasyTransaction,
  LineupMoveItem,
  PendingTransaction,
  PendingTransactionsReport,
  ProposeTradeInput,
  SetLineupInput,
  TradeMoveItem,
  TransactionItem,
  TransactionResult,
  TransactionResultItem,
  UpdateWaiverBidInput,
  WaiverBidUpdate,
  WaiverClaimInput,
} from "./types.js";

export interface PreparedWrite {
  path: string;
  body: FantasyTransaction | WaiverBidUpdate;
}

interface BuiltContext {
  season: number;
  leagueId: string;
  teamId: number;
  scoringPeriodId: number;
}

export function prepareLineup(input: BuiltContext & Pick<SetLineupInput, "moves" | "future">): PreparedWrite {
  if (input.moves.length < 1 || input.moves.length > 15) {
    throw new Error("A lineup change needs 1 to 15 moves");
  }
  const items: LineupMoveItem[] = [];
  const seen = new Set<number>();
  for (const move of input.moves) {
    const playerId = assertPlayerId(move.playerId);
    if (seen.has(playerId)) {
      throw new Error(`Player ${playerId} is listed more than once`);
    }
    seen.add(playerId);
    const fromLineupSlotId = lineupSlotId(move.fromSlot);
    const toLineupSlotId = lineupSlotId(move.toSlot);
    if (fromLineupSlotId === toLineupSlotId) {
      throw new Error(`Player ${playerId} is already in that slot`);
    }
    items.push({ playerId, type: "LINEUP", fromLineupSlotId, toLineupSlotId });
  }
  const body = transaction(input.teamId, input.future ? "FUTURE_ROSTER" : "ROSTER", input.scoringPeriodId, "EXECUTE");
  body.items = items;
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareFreeAgent(
  input: BuiltContext & Pick<AddFreeAgentInput, "playerId" | "dropPlayerIds">,
): PreparedWrite {
  const playerId = assertPlayerId(input.playerId);
  const drops = dropItems(input.dropPlayerIds, input.teamId, [playerId]);
  const add: AddMoveItem = { playerId, type: "ADD", toTeamId: input.teamId };
  const body = transaction(input.teamId, "FREEAGENT", input.scoringPeriodId, "EXECUTE");
  body.items = [add, ...drops];
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareDrops(input: BuiltContext & Pick<DropPlayersInput, "playerIds">): PreparedWrite {
  const drops = dropItems(input.playerIds, input.teamId, []);
  if (drops.length === 0) {
    throw new Error("Drop at least one player");
  }
  const body = transaction(input.teamId, "ROSTER", input.scoringPeriodId, "EXECUTE");
  body.items = drops;
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareWaiverClaim(
  input: BuiltContext & Pick<WaiverClaimInput, "playerId" | "dropPlayerIds" | "bidAmount">,
): PreparedWrite {
  const playerId = assertPlayerId(input.playerId);
  const drops = dropItems(input.dropPlayerIds, input.teamId, [playerId]);
  const add: AddMoveItem = { playerId, type: "ADD", toTeamId: input.teamId };
  const body = transaction(input.teamId, "WAIVER", input.scoringPeriodId, "EXECUTE");
  body.items = [add, ...drops];
  body.bidAmount = assertBidAmount(input.bidAmount ?? 0);
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareCancelWaiver(input: BuiltContext & Pick<CancelWaiverInput, "transactionId">): PreparedWrite {
  const body = transaction(input.teamId, "WAIVER", input.scoringPeriodId, "CANCEL");
  body.relatedTransactionId = assertTransactionId(input.transactionId);
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareWaiverBid(
  input: BuiltContext & Pick<UpdateWaiverBidInput, "transactionId" | "bidAmount">,
): PreparedWrite {
  const body: WaiverBidUpdate = { bidAmount: assertBidAmount(input.bidAmount) };
  return {
    path: waiverBidPath(input.season, input.leagueId, input.teamId, input.transactionId),
    body,
  };
}

export function prepareTradeProposal(
  input: BuiltContext &
    Pick<ProposeTradeInput, "otherTeamId" | "givePlayerIds" | "receivePlayerIds" | "faab" | "comment" | "expiresAt">,
): PreparedWrite {
  const otherTeamId = assertTeamId(input.otherTeamId);
  if (otherTeamId === input.teamId) {
    throw new Error("A trade needs two different teams");
  }
  const give = idList(input.givePlayerIds, "Players offered", 8);
  const receive = idList(input.receivePlayerIds, "Players requested", 8);
  for (const playerId of give) {
    if (receive.includes(playerId)) {
      throw new Error("A player cannot be on both sides of a trade");
    }
  }
  const items: TransactionItem[] = [
    ...give.map(
      (playerId): TradeMoveItem => ({
        playerId,
        type: "TRADE",
        fromTeamId: input.teamId,
        toTeamId: otherTeamId,
      }),
    ),
    ...receive.map(
      (playerId): TradeMoveItem => ({
        playerId,
        type: "TRADE",
        fromTeamId: otherTeamId,
        toTeamId: input.teamId,
      }),
    ),
  ];
  if (input.faab) {
    const fromTeamId = assertTeamId(input.faab.fromTeamId);
    if (fromTeamId !== input.teamId && fromTeamId !== otherTeamId) {
      throw new Error("FAAB must move between the two teams in the trade");
    }
    const budget: BudgetMoveItem = {
      acquisitionBudget: assertFaab(input.faab.amount),
      fromTeamId,
      toTeamId: fromTeamId === input.teamId ? otherTeamId : input.teamId,
      type: "ACQUISITION_BUDGET_TRADE",
    };
    items.push(budget);
  }
  if (items.length === 0) {
    throw new Error("A trade needs at least one player or a FAAB amount");
  }
  const body = transaction(input.teamId, "TRADE_PROPOSAL", input.scoringPeriodId, "EXECUTE");
  body.items = items;
  if (input.expiresAt !== undefined) {
    body.expirationDate = assertExpiresAt(input.expiresAt);
  }
  if (input.comment !== undefined) {
    body.comment = assertComment(input.comment);
  }
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareAcceptTrade(
  input: BuiltContext & Pick<AcceptTradeInput, "transactionId" | "dropPlayerIds">,
): PreparedWrite {
  const drops = dropItems(input.dropPlayerIds, input.teamId, []);
  const body = transaction(input.teamId, "TRADE_ACCEPT", input.scoringPeriodId, "EXECUTE");
  if (drops.length > 0) {
    body.items = drops;
  }
  body.relatedTransactionId = assertTransactionId(input.transactionId);
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareDeclineTrade(
  input: BuiltContext & Pick<DeclineTradeInput, "transactionId" | "comment">,
): PreparedWrite {
  const body = transaction(input.teamId, "TRADE_DECLINE", input.scoringPeriodId, "EXECUTE");
  if (input.comment !== undefined) {
    body.comment = assertComment(input.comment);
  }
  body.relatedTransactionId = assertTransactionId(input.transactionId);
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function prepareCancelTrade(input: BuiltContext & Pick<CancelTradeInput, "transactionId">): PreparedWrite {
  const body = transaction(input.teamId, "TRADE_PROPOSAL", input.scoringPeriodId, "CANCEL");
  body.relatedTransactionId = assertTransactionId(input.transactionId);
  return { path: transactionPath(input.season, input.leagueId), body };
}

export function parseWriteResult(payload: unknown): TransactionResult {
  const record = unwrapTransaction(payload);
  if (!record) {
    throw new Error("ESPN did not accept the transaction");
  }
  const id = readTransactionId(record.id);
  const type = readToken(record.type);
  if (id === undefined && type === undefined) {
    const message = firstMessage(record);
    throw new Error(message ? `ESPN did not accept the transaction: ${message}` : "ESPN did not accept the transaction");
  }
  const result: TransactionResult = {};
  if (id !== undefined) {
    result.id = id;
  }
  if (type !== undefined) {
    result.type = type;
  }
  const status = readToken(record.status);
  if (status !== undefined) {
    result.status = status;
  }
  const executionType = readToken(record.executionType);
  if (executionType !== undefined) {
    result.executionType = executionType;
  }
  const teamId = readTeamId(record.teamId);
  if (teamId !== undefined) {
    result.teamId = teamId;
  }
  const bidAmount = readBid(record.bidAmount);
  if (bidAmount !== undefined) {
    result.bidAmount = bidAmount;
  }
  const scoringPeriodId = readPeriod(record.scoringPeriodId);
  if (scoringPeriodId !== undefined) {
    result.scoringPeriodId = scoringPeriodId;
  }
  const relatedTransactionId = readTransactionId(record.relatedTransactionId);
  if (relatedTransactionId !== undefined) {
    result.relatedTransactionId = relatedTransactionId;
  }
  const items = readItems(record.items);
  if (items.length > 0) {
    result.items = items;
  }
  return result;
}

export function parsePendingTransactions(
  payload: unknown,
  context: { leagueId: string; season: number; teamId?: number },
): PendingTransactionsReport {
  const record = asRecord(payload);
  if (!record) {
    throw new Error("ESPN response did not include transactions");
  }
  const usingPending = Array.isArray(record.pendingTransactions);
  const rows = usingPending
    ? asRecords(record.pendingTransactions)
    : asRecords(record.transactions).filter((row) => readToken(row.status) === "PENDING");
  const transactions: PendingTransaction[] = [];
  for (const row of rows) {
    const id = readTransactionId(row.id);
    if (id === undefined) {
      continue;
    }
    const pending = readPending(row, id);
    if (context.teamId !== undefined && !involvesTeam(pending, context.teamId)) {
      continue;
    }
    transactions.push(pending);
    if (transactions.length === 40) {
      break;
    }
  }
  const report: PendingTransactionsReport = {
    leagueId: context.leagueId,
    season: assertSeason(context.season),
    source: usingPending ? "pendingTransactions" : "transactions",
    transactions,
  };
  if (context.teamId !== undefined) {
    report.teamId = context.teamId;
  }
  if (rows.length > transactions.length && transactions.length === 40) {
    report.truncated = true;
  }
  return report;
}

function transaction(
  teamId: number,
  type: FantasyTransaction["type"],
  scoringPeriodId: number,
  executionType: FantasyTransaction["executionType"],
): FantasyTransaction {
  return {
    isLeagueManager: false,
    teamId: assertTeamId(teamId),
    type,
    scoringPeriodId: assertScoringPeriod(scoringPeriodId),
    executionType,
  };
}

function dropItems(ids: readonly number[] | undefined, teamId: number, adding: readonly number[]): DropMoveItem[] {
  const players = idList(ids, "Drop", 5);
  for (const playerId of players) {
    if (adding.includes(playerId)) {
      throw new Error("A player cannot be added and dropped in the same transaction");
    }
  }
  return players.map((playerId) => ({ playerId, type: "DROP", fromTeamId: teamId }));
}

function idList(ids: readonly number[] | undefined, label: string, max: number): number[] {
  if (ids === undefined || ids.length === 0) {
    return [];
  }
  if (ids.length > max) {
    throw new Error(`${label} can include at most ${max} players`);
  }
  const out: number[] = [];
  for (const id of ids) {
    const playerId = assertPlayerId(id);
    if (out.includes(playerId)) {
      throw new Error(`${label} lists player ${playerId} more than once`);
    }
    out.push(playerId);
  }
  return out;
}

function unwrapTransaction(payload: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(payload)) {
    return asRecord(payload[0]);
  }
  const record = asRecord(payload);
  if (!record) {
    return undefined;
  }
  const nested = asRecord(record.transaction);
  if (nested && (nested.id !== undefined || nested.type !== undefined)) {
    return nested;
  }
  return record;
}

function readPending(row: Record<string, unknown>, id: string): PendingTransaction {
  const pending: PendingTransaction = { id, items: readItems(row.items) };
  const type = readToken(row.type);
  if (type !== undefined) {
    pending.type = type;
  }
  const status = readToken(row.status);
  if (status !== undefined) {
    pending.status = status;
  }
  const teamId = readTeamId(row.teamId);
  if (teamId !== undefined) {
    pending.teamId = teamId;
  }
  const bidAmount = readBid(row.bidAmount);
  if (bidAmount !== undefined) {
    pending.bidAmount = bidAmount;
  }
  const scoringPeriodId = readPeriod(row.scoringPeriodId);
  if (scoringPeriodId !== undefined) {
    pending.scoringPeriodId = scoringPeriodId;
  }
  const executionType = readToken(row.executionType);
  if (executionType !== undefined) {
    pending.executionType = executionType;
  }
  const relatedTransactionId = readTransactionId(row.relatedTransactionId);
  if (relatedTransactionId !== undefined) {
    pending.relatedTransactionId = relatedTransactionId;
  }
  return pending;
}

function involvesTeam(transaction: PendingTransaction, teamId: number): boolean {
  if (transaction.teamId === teamId) {
    return true;
  }
  return transaction.items.some((item) => item.fromTeamId === teamId || item.toTeamId === teamId);
}

function readItems(value: unknown): TransactionResultItem[] {
  const items: TransactionResultItem[] = [];
  for (const entry of asRecords(value)) {
    const item: TransactionResultItem = {};
    const playerId = readPlayerId(entry.playerId);
    if (playerId !== undefined) {
      item.playerId = playerId;
    }
    const type = readToken(entry.type);
    if (type !== undefined) {
      item.type = type;
    }
    const fromTeamId = readTeamId(entry.fromTeamId);
    if (fromTeamId !== undefined) {
      item.fromTeamId = fromTeamId;
    }
    const toTeamId = readTeamId(entry.toTeamId);
    if (toTeamId !== undefined) {
      item.toTeamId = toTeamId;
    }
    const fromLineupSlotId = readSlot(entry.fromLineupSlotId);
    if (fromLineupSlotId !== undefined) {
      item.fromLineupSlotId = fromLineupSlotId;
    }
    const toLineupSlotId = readSlot(entry.toLineupSlotId);
    if (toLineupSlotId !== undefined) {
      item.toLineupSlotId = toLineupSlotId;
    }
    const acquisitionBudget = readBid(entry.acquisitionBudget);
    if (acquisitionBudget !== undefined) {
      item.acquisitionBudget = acquisitionBudget;
    }
    if (Object.keys(item).length > 0) {
      items.push(item);
    }
    if (items.length === 20) {
      break;
    }
  }
  return items;
}

function firstMessage(record: Record<string, unknown>): string | undefined {
  if (!Array.isArray(record.messages) || record.messages.length === 0) {
    return undefined;
  }
  const first = record.messages[0];
  const text = typeof first === "string" ? first : asRecord(first)?.message;
  if (typeof text !== "string") {
    return undefined;
  }
  const clean = text.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 180);
  return clean || undefined;
}

function readTransactionId(value: unknown): string | undefined {
  if (typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value)) {
    return value;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  return undefined;
}

function readToken(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const token = value.trim();
  return /^[A-Z0-9_+-]{1,40}$/.test(token) ? token : undefined;
}

function readTeamId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100 ? value : undefined;
}

function readPlayerId(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 99_999_999
    ? value
    : undefined;
}

function readBid(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10_000 ? value : undefined;
}

function readPeriod(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 400 ? value : undefined;
}

function readSlot(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 20 ? value : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function asRecords(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const records: Record<string, unknown>[] = [];
  for (const entry of value) {
    const record = asRecord(entry);
    if (record) {
      records.push(record);
    }
  }
  return records;
}
