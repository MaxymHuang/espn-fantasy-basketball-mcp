import { LINEUP_SLOTS, MAX_SEASON, MIN_SEASON, READS_HOST, WRITES_HOST } from "./constants.js";
import type { EspnCookies } from "./types.js";

const COOKIE_VALUE = /^[A-Za-z0-9._~+/=%{}-]{1,4096}$/;
const LEAGUE_ID = /^\d{1,12}$/;
const TRANSACTION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const TRANSACTIONS_PATH =
  /^\/apis\/v3\/games\/fba\/seasons\/\d{4}\/segments\/0\/leagues\/\d{1,12}\/transactions\/$/;
const WAIVER_BID_PATH =
  /^\/apis\/v3\/games\/fba\/seasons\/\d{4}\/segments\/0\/leagues\/\d{1,12}\/teams\/\d{1,3}\/pendingTransactions\/[A-Za-z0-9_-]{1,80}$/;

export function assertCookieValue(value: string): void {
  if (!COOKIE_VALUE.test(value)) {
    throw new Error("ESPN cookie configuration is invalid. Check ESPN_S2 and ESPN_SWID.");
  }
}

export function cookieHeader(cookies: EspnCookies): string {
  assertCookieValue(cookies.espnS2);
  assertCookieValue(cookies.swid);
  return `espn_s2=${cookies.espnS2}; SWID=${cookies.swid}`;
}

const MEMBER_ID = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

function decodedMember(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.includes("%")) {
    return trimmed;
  }
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

/** Compare an ESPN member id with the session SWID. The result is a boolean; the ids are not returned. */
export function sameMember(memberId: string, swid: string): boolean {
  const member = decodedMember(memberId);
  const session = decodedMember(swid);
  const memberUuid = member.replace(/^\{/, "").replace(/\}$/, "");
  const sessionUuid = session.replace(/^\{/, "").replace(/\}$/, "");
  if (MEMBER_ID.test(memberUuid) && MEMBER_ID.test(sessionUuid)) {
    return memberUuid.toUpperCase() === sessionUuid.toUpperCase();
  }
  if (member.length < 8 || session.length < 8) {
    return false;
  }
  return member.toUpperCase() === session.toUpperCase();
}

export function sessionOwnsTeam(team: Record<string, unknown>, swid: string): boolean {
  const ids: string[] = [];
  if (Array.isArray(team.owners)) {
    for (const owner of team.owners) {
      if (typeof owner === "string") {
        ids.push(owner);
      } else if (isRecord(owner) && typeof owner.id === "string") {
        ids.push(owner.id);
      }
    }
  }
  if (typeof team.primaryOwner === "string") {
    ids.push(team.primaryOwner);
  }
  return ids.some((id) => sameMember(id, swid));
}

export function assertLeagueId(leagueId: string): string {
  if (!LEAGUE_ID.test(leagueId)) {
    throw new Error("League id must be digits");
  }
  return leagueId;
}

export function assertSeason(season: number): number {
  if (!Number.isInteger(season) || season < MIN_SEASON || season > MAX_SEASON) {
    throw new Error(`Season must be an integer from ${MIN_SEASON} to ${MAX_SEASON}`);
  }
  return season;
}

export function assertScoringPeriod(scoringPeriodId: number): number {
  if (!Number.isInteger(scoringPeriodId) || scoringPeriodId < 1 || scoringPeriodId > 400) {
    throw new Error("Scoring period must be an integer from 1 to 400");
  }
  return scoringPeriodId;
}

export function assertPlayerId(playerId: number): number {
  if (!Number.isInteger(playerId) || playerId < 1 || playerId > 99_999_999) {
    throw new Error("Player id must be a positive integer");
  }
  return playerId;
}

export function assertTeamId(teamId: number): number {
  if (!Number.isInteger(teamId) || teamId < 1 || teamId > 100) {
    throw new Error("Team id must be an integer from 1 to 100");
  }
  return teamId;
}

export function assertTransactionId(transactionId: string): string {
  if (!TRANSACTION_ID.test(transactionId)) {
    throw new Error("Transaction id must be 1 to 80 letters, digits, hyphens, or underscores");
  }
  return transactionId;
}

export function assertBidAmount(amount: number): number {
  if (!Number.isInteger(amount) || amount < 0 || amount > 10_000) {
    throw new Error("Bid must be an integer from 0 to 10000");
  }
  return amount;
}

export function assertFaab(amount: number): number {
  if (!Number.isInteger(amount) || amount < 1 || amount > 10_000) {
    throw new Error("FAAB amount must be an integer from 1 to 10000");
  }
  return amount;
}

export function assertComment(comment: string): string {
  const trimmed = comment.trim();
  if (trimmed.length < 1 || trimmed.length > 200 || /[\u0000-\u001f]/.test(trimmed)) {
    throw new Error("Comment must be 1 to 200 characters");
  }
  return trimmed;
}

export function assertExpiresAt(expiresAt: number): number {
  if (!Number.isInteger(expiresAt) || expiresAt < 1_000_000_000_000 || expiresAt > 4_000_000_000_000) {
    throw new Error("expiresAt must be a Unix timestamp in milliseconds");
  }
  return expiresAt;
}

export function lineupSlotId(slot: number | string): number {
  if (typeof slot === "number") {
    if (!Number.isInteger(slot) || slot < 0 || slot > 20) {
      throw new Error("Lineup slot must be an integer from 0 to 20");
    }
    return slot;
  }
  const trimmed = slot.trim();
  const aliases: Record<string, string> = { bench: "Bench", ir: "IR", "ir+": "IR+" };
  const key = aliases[trimmed.toLowerCase()] ?? trimmed.toUpperCase();
  const id = LINEUP_SLOTS[key] ?? LINEUP_SLOTS[trimmed];
  if (id === undefined) {
    throw new Error(
      "Unknown lineup slot. Use a slot id or PG, SG, SF, PF, C, G, F, SG/SF, G/F, PF/C, F/C, BE, IR, or IR+.",
    );
  }
  return id;
}

export function assertPlayerName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 80 || /[\u0000-\u001f]/.test(trimmed)) {
    throw new Error("Player name must be 2 to 80 characters");
  }
  return trimmed;
}

/**
 * Build a URL on the fantasy reads host. Rejects anything that would change the host,
 * including protocol-relative paths and embedded credentials.
 */
export function readsUrl(pathAndQuery: string): URL {
  if (!pathAndQuery.startsWith("/apis/v3/games/fba/")) {
    throw new Error("Refusing request outside the fantasy basketball read API");
  }
  if (
    pathAndQuery.includes("\\") ||
    pathAndQuery.includes("://") ||
    /[\u0000\r\n]/.test(pathAndQuery)
  ) {
    throw new Error("Refusing request outside the fantasy basketball read API");
  }

  const url = new URL(pathAndQuery, `https://${READS_HOST}`);
  if (
    url.protocol !== "https:" ||
    url.hostname !== READS_HOST ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    throw new Error("Refusing to contact a non-ESPN fantasy host");
  }
  if (!url.pathname.startsWith("/apis/v3/games/fba/")) {
    throw new Error("Refusing request outside the fantasy basketball read API");
  }
  return url;
}

/**
 * Build a URL on the fantasy write host. Rejects anything that would change the host.
 */
export function writesUrl(pathAndQuery: string): URL {
  if (!pathAndQuery.startsWith("/apis/v3/games/fba/")) {
    throw new Error("Refusing request outside the fantasy basketball write API");
  }
  if (
    pathAndQuery.includes("\\") ||
    pathAndQuery.includes("://") ||
    /[\u0000\r\n]/.test(pathAndQuery)
  ) {
    throw new Error("Refusing request outside the fantasy basketball write API");
  }

  const url = new URL(pathAndQuery, `https://${WRITES_HOST}`);
  if (
    url.protocol !== "https:" ||
    url.hostname !== WRITES_HOST ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== ""
  ) {
    throw new Error("Refusing to contact a non-ESPN fantasy host");
  }
  if (!url.pathname.startsWith("/apis/v3/games/fba/")) {
    throw new Error("Refusing request outside the fantasy basketball write API");
  }
  return url;
}

/** POST targets used by ESPN's fantasy client: the league transaction collection, or one pending waiver bid. */
export function assertWritePath(url: URL): void {
  if (
    url.protocol !== "https:" ||
    url.hostname !== WRITES_HOST ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== ""
  ) {
    throw new Error("Refusing to contact a non-ESPN fantasy host");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new Error("Refusing to write outside the fantasy transaction API");
  }
  if (!TRANSACTIONS_PATH.test(url.pathname) && !WAIVER_BID_PATH.test(url.pathname)) {
    throw new Error("Refusing to write outside the fantasy transaction API");
  }
}

export function transactionPath(season: number, leagueId: string): string {
  return `/apis/v3/games/fba/seasons/${assertSeason(season)}/segments/0/leagues/${assertLeagueId(leagueId)}/transactions/`;
}

export function waiverBidPath(
  season: number,
  leagueId: string,
  teamId: number,
  transactionId: string,
): string {
  return `/apis/v3/games/fba/seasons/${assertSeason(season)}/segments/0/leagues/${assertLeagueId(leagueId)}/teams/${assertTeamId(teamId)}/pendingTransactions/${assertTransactionId(transactionId)}`;
}

export function leaguePath(
  season: number,
  leagueId: string,
  views: readonly string[],
  scoringPeriodId?: number,
): string {
  const params = new URLSearchParams();
  for (const view of views) {
    if (!/^[A-Za-z0-9_]+$/.test(view)) {
      throw new Error("Invalid ESPN view");
    }
    params.append("view", view);
  }
  if (scoringPeriodId !== undefined) {
    params.set("scoringPeriodId", String(assertScoringPeriod(scoringPeriodId)));
  }
  return `/apis/v3/games/fba/seasons/${assertSeason(season)}/segments/0/leagues/${assertLeagueId(leagueId)}?${params.toString()}`;
}

export function publicError(
  status: number,
  body: string,
  secrets: readonly string[],
  kind: "read" | "write" = "read",
): string {
  if (status === 401 || status === 403) {
    if (kind === "write") {
      return `ESPN fantasy write failed with status ${status}. The signed-in session was rejected. Check ESPN_S2 and ESPN_SWID.`;
    }
    return `ESPN fantasy request failed with status ${status}. The league may be private. Set ESPN_S2 and ESPN_SWID to the signed-in session cookies, or read a public league.`;
  }

  let detail = "";
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed) && Array.isArray(parsed.messages)) {
      const first = parsed.messages[0];
      if (typeof first === "string") {
        detail = first.slice(0, 180);
      }
    }
  } catch {
    detail = "";
  }

  if (secrets.some((secret) => secret.length > 0 && detail.includes(secret))) {
    detail = "";
  }

  const action = kind === "write" ? "write" : "request";
  if (status === 404) {
    return detail
      ? `ESPN fantasy ${action} failed with status 404: ${detail}`
      : kind === "write"
        ? "ESPN fantasy write failed with status 404. The transaction was not found."
        : "ESPN fantasy request failed with status 404. The league or player was not found.";
  }
  return detail
    ? `ESPN fantasy ${action} failed with status ${status}: ${detail}`
    : `ESPN fantasy ${action} failed with status ${status}`;
}

export function redactSecrets(message: string, secrets: readonly string[]): string {
  let safe = message.slice(0, 500);
  for (const secret of secrets) {
    if (secret) {
      safe = safe.split(secret).join("[redacted]");
    }
  }
  return safe;
}

export async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    if (text.length > maxBytes) {
      throw new Error("ESPN response exceeded the size limit");
    }
    return text;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("ESPN response exceeded the size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
