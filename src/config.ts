import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { DEFAULT_SEASON, MAX_SEASON, MIN_SEASON } from "./constants.js";
import { assertCookieValue, assertLeagueId, assertTeamId } from "./guard.js";
import type { EspnConfig } from "./types.js";

function unquote(value: string): string {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

/** Default credentials file, used only when neither cookie is in the environment. */
export const DEFAULT_COOKIE_FILE = "/home/box/.espn-fantasy/session.env";
const MAX_COOKIE_FILE_BYTES = 64 * 1024;

/**
 * Values that startup error output should redact: the environment cookies and, when both
 * are absent from the environment, any cookie values the credentials file provides.
 * A file that fails the safety checks contributes nothing.
 */
export function startupSecrets(env: NodeJS.ProcessEnv = process.env): string[] {
  const values: string[] = [unquote(env.ESPN_S2?.trim() ?? ""), unquote(env.ESPN_SWID?.trim() ?? "")];
  if (values[0] === "" && values[1] === "") {
    try {
      const file = readCookieFile(cookieFilePath(env));
      if (file) values.push(file.rawS2, file.rawSwid, file.espnS2, file.swid);
    } catch {
      // Unreadable or refused file: nothing to redact from it.
    }
  }
  return [...new Set(values.filter((value) => value.length > 0))];
}

function cookieFilePath(env: NodeJS.ProcessEnv): string {
  const override = env.ESPN_COOKIE_FILE?.trim() ?? "";
  return override === "" ? DEFAULT_COOKIE_FILE : override;
}

function parseCookieFile(text: string): { espnS2: string; swid: string; rawS2: string; rawSwid: string } {
  let espnS2 = "";
  let swid = "";
  let rawS2 = "";
  let rawSwid = "";
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawValue = line.slice(eq + 1).trim();
    if (key === "ESPN_S2") {
      rawS2 = rawValue;
      espnS2 = unquote(rawValue);
    } else if (key === "ESPN_SWID") {
      rawSwid = rawValue;
      swid = unquote(rawValue);
    }
  }
  return { espnS2, swid, rawS2, rawSwid };
}

/**
 * Reads and parses the credentials file. Returns null when the file does not exist.
 * Refuses symlinks, non-regular files, and files with any group or other permission bits.
 * The file is never executed or shell-expanded.
 */
function readCookieFile(
  path: string,
): { espnS2: string; swid: string; rawS2: string; rawSwid: string } | null {
  let link;
  try {
    link = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("ESPN credentials file could not be checked.");
  }
  if (!link.isFile()) {
    throw new Error("ESPN credentials file was refused: it is not a regular file (symlinks and directories are not allowed).");
  }

  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("ESPN credentials file could not be opened.");
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error("ESPN credentials file was refused: it is not a regular file.");
    }
    if ((stat.mode & 0o077) !== 0) {
      throw new Error("ESPN credentials file was refused: it is readable or writable by group or others. Set it to mode 0600.");
    }
    if (stat.size > MAX_COOKIE_FILE_BYTES) {
      throw new Error("ESPN credentials file was refused: it is too large.");
    }
    const buffer = Buffer.alloc(MAX_COOKIE_FILE_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const n = readSync(fd, buffer, total, buffer.length - total, null);
      if (n === 0) break;
      total += n;
    }
    if (total > MAX_COOKIE_FILE_BYTES) {
      throw new Error("ESPN credentials file was refused: it is too large.");
    }
    return parseCookieFile(buffer.subarray(0, total).toString("utf8"));
  } finally {
    closeSync(fd);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EspnConfig {
  const seasonRaw = env.ESPN_SEASON?.trim() ?? "";
  let season = DEFAULT_SEASON;
  if (seasonRaw !== "") {
    if (!/^\d{4}$/.test(seasonRaw)) {
      throw new Error("ESPN_SEASON must be a four-digit year");
    }
    season = Number(seasonRaw);
    if (season < MIN_SEASON || season > MAX_SEASON) {
      throw new Error(`ESPN_SEASON must be from ${MIN_SEASON} to ${MAX_SEASON}`);
    }
  }

  const leagueRaw = env.ESPN_LEAGUE_ID?.trim() ?? "";
  const leagueId = leagueRaw === "" ? null : assertLeagueId(leagueRaw);

  const teamRaw = env.ESPN_TEAM_ID?.trim() ?? "";
  let teamId: number | null = null;
  if (teamRaw !== "") {
    if (!/^\d{1,3}$/.test(teamRaw)) {
      throw new Error("ESPN_TEAM_ID must be a fantasy team id from 1 to 100");
    }
    teamId = assertTeamId(Number(teamRaw));
  }

  let espnS2 = unquote(env.ESPN_S2?.trim() ?? "");
  let swid = unquote(env.ESPN_SWID?.trim() ?? "");

  // The credentials file is consulted only when both cookies are absent from the environment.
  if (espnS2 === "" && swid === "") {
    const file = readCookieFile(cookieFilePath(env));
    if (file) {
      espnS2 = file.espnS2;
      swid = file.swid;
    }
  }

  if ((espnS2 === "") !== (swid === "")) {
    throw new Error("ESPN_S2 and ESPN_SWID must both be set, or both omitted");
  }

  if (espnS2 === "") {
    return { season, leagueId, teamId, cookies: null };
  }

  assertCookieValue(espnS2);
  assertCookieValue(swid);
  return { season, leagueId, teamId, cookies: { espnS2, swid } };
}
