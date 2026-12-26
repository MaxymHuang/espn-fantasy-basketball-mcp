# ESPN Fantasy Basketball MCP

A local [MCP](https://modelcontextprotocol.io) server for ESPN fantasy basketball. It speaks MCP over stdio. Read tools work for a public league. A private league, and the team you manage in it, need the signed-in session cookies. Write tools can change that team's roster: lineups (including IR), free-agent adds and drops, waiver claims, and trades.

ESPN has no official public fantasy API. Reads use `lm-api-reads.fantasy.espn.com`. Writes use `lm-api-writes.fantasy.espn.com`. Basketball's game code is `fba`. The server talks only to those two hosts.

## Requirements

- Node.js 22 or newer

## Setup

```bash
npm ci
npm test
npm run build
```

`npm test` does not call ESPN, does not use real cookies, and does not send a live write.

## Run

The process is a stdio MCP server. It does not open a port. Start it only from an MCP client.

```bash
npm start
```

That runs `node dist/index.js`. A client config can call the built file directly:

```json
{
  "mcpServers": {
    "espn-fantasy-basketball": {
      "command": "node",
      "args": ["dist/index.js"],
      "env": {
        "ESPN_LEAGUE_ID": "1234567",
        "ESPN_SEASON": "2027",
        "ESPN_S2": "paste-the-espn_s2-cookie-value",
        "ESPN_SWID": "{paste-the-swid-cookie-value}",
        "ESPN_TEAM_ID": "1"
      }
    }
  }
}
```

Use the repo path in `args` if the client does not start in this directory. Paste each cookie's value, not the whole `Cookie` header, and do not wrap the values in extra text. Do not commit those values. `.env` files are gitignored. There is no `.env` in this repo.

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `ESPN_LEAGUE_ID` | For league tools | Digits only. This is the `leagueId` query parameter on a `fantasy.espn.com` league URL. A tool argument can override it. |
| `ESPN_SEASON` | No | ESPN season id. Defaults to `2027`, the 2026-27 season. ESPN numbers basketball seasons by the year they end, so `2026` is the completed 2025-26 season. |
| `ESPN_S2` | Private leagues, and every write | Value of the `espn_s2` cookie from a signed-in fantasy session. Omit both cookies to read a public league. |
| `ESPN_SWID` | Private leagues, and every write | Value of the `SWID` cookie, usually including the braces. Set this together with `ESPN_S2`, or omit both. |
| `ESPN_TEAM_ID` | No | Fantasy team id from 1 to 100. Set this when the session manages more than one team. Otherwise a write with no `teamId` uses the one team that session manages. |

Cookies come from the environment first. They are not tool arguments, and the server does not log or return them.

If both `ESPN_S2` and `ESPN_SWID` are set in the environment, the server uses those and does not read the credentials file. If both are absent from the environment, it also looks for a credentials file at `/home/box/.espn-fantasy/session.env`. Set `ESPN_COOKIE_FILE` to use a different path. The file is optional. If it is missing, the server behaves as if no cookies were set.

The file is a plain list of lines, one per cookie:

```text
ESPN_S2=paste-the-espn_s2-cookie-value
ESPN_SWID={paste-the-swid-cookie-value}
```

Blank lines and lines that start with `#` are ignored. The file is parsed, never executed or shell-expanded. The file must be a regular file with mode `0600`, owner read and write only. If it is a symlink, a directory, or readable or writable by group or others, the server refuses it and does not load the cookies. If the file has only one of the two cookies, startup fails with the same error as a partial environment setting, and the message does not include the value. Create `/home/box/.espn-fantasy` yourself when you write the file, and set `chmod 600` on the file.

A read sends them as a `Cookie` header on GET to `lm-api-reads.fantasy.espn.com`. A confirmed write sends them on POST to `lm-api-writes.fantasy.espn.com`. Redirects are refused, so a cookie cannot be forwarded to another host.

To copy the cookies, open fantasy.espn.com while signed in, and read `espn_s2` and `SWID` from the browser's cookies for `.espn.com`. Treat them like a password.

A private league answers league reads only when those cookies are sent. `my_teams` then lists the teams that session manages. The server compares the SWID with each team's owner on the server and returns the team id and name. It does not return the owner id. `league_teams` and `league_rosters` set `mine` to true on that team when the cookies are configured. A write that omits `teamId` uses that team when the session manages exactly one, or `ESPN_TEAM_ID` when you set it.

## Preview and confirmation

Every write tool previews by default. The preview is the exact JSON body and the POST URL. Nothing is sent. Pass `confirm: true` to send that body. `confirm: false` and an omitted `confirm` both stay on the preview. A string such as `"true"` is rejected.

If `scoringPeriodId` is omitted, the preview reads the current period from the public season feed first. That GET is not the roster transaction. Pass `scoringPeriodId` when you want the preview to make no request at all.

The body matches the transaction object ESPN's fantasy site posts. `memberId` is left out, because the site sets that field to the SWID and this server does not put cookie values in tool results. The `Cookie` header still authenticates the POST. `isLeagueManager` is always false, so the server does not skip roster limits or act as the commissioner.

`teamId` is the fantasy team id from `league_teams`, not an NBA team id.

## Read tools

| Tool | What it returns |
| --- | --- |
| `league_settings` | Name, team count, scoring type, roster slots, waiver rules, playoff setup, and scoring rules. |
| `league_teams` | Standings: record, points for and against, playoff seed, waiver rank. `mine` marks your team when cookies are set. |
| `my_teams` | Teams in this league managed by the signed-in session. Required for a private league. |
| `league_rosters` | Lineup slot, position, NBA team, injury status, and fantasy points when ESPN includes them. Optional `teamId`. |
| `free_agents` | Free agents and waiver players, highest percent owned first. Optional `position` and `limit` (max 50). |
| `matchups` | Head-to-head games for one scoring period. Omit `scoringPeriodId` to use the current period from the public season feed. |
| `lookup_player` | Public player profile by `playerId`, or a name search of the public player pool. |
| `pending_transactions` | Pending waiver claims and trade proposals, including the transaction id a later write needs. Optional `teamId`. |

`leagueId` and `season` can be passed to the league tools to override the environment. `lookup_player` does not need a league id.

## Write tools

| Tool | ESPN transaction |
| --- | --- |
| `set_lineup` | `ROSTER` with `LINEUP` items. `future: true` sends `FUTURE_ROSTER` for a later scoring period. |
| `add_free_agent` | `FREEAGENT` with an `ADD` item and optional `DROP` items. |
| `drop_players` | `ROSTER` with `DROP` items. This is a drop on its own, not a free-agent add. |
| `claim_waiver` | `WAIVER` with an `ADD`, optional `DROP` items, and `bidAmount` (default 0). |
| `cancel_waiver_claim` | `WAIVER` with `executionType` `CANCEL` and `relatedTransactionId`. |
| `update_waiver_bid` | POST `{ "bidAmount" }` to that team's pending transaction. |
| `propose_trade` | `TRADE_PROPOSAL` with `TRADE` items and an optional `ACQUISITION_BUDGET_TRADE` item. |
| `accept_trade` | `TRADE_ACCEPT`. Optional drops ride along when the roster would be too large. |
| `decline_trade` | `TRADE_DECLINE`, with an optional comment. |
| `cancel_trade` | `TRADE_PROPOSAL` with `executionType` `CANCEL`. |

Moving a player to or from IR is a lineup change. IR is slot 12 and IR+ is slot 13. Slot names accepted by `set_lineup` are `PG`, `SG`, `SF`, `PF`, `C`, `G`, `F`, `SG/SF`, `G/F`, `PF/C`, `F/C`, `BE`, `IR`, and `IR+`. Bench is `BE`.

Writes go to:

- `POST /apis/v3/games/fba/seasons/{season}/segments/0/leagues/{leagueId}/transactions/`
- `POST /apis/v3/games/fba/seasons/{season}/segments/0/leagues/{leagueId}/teams/{teamId}/pendingTransactions/{transactionId}` for a bid change

League ids must be digits before they are placed in a URL. Transaction ids must be letters, digits, hyphens, or underscores.

## What ESPN supports that this server does not send

ESPN's own client can also do these. They are not ordinary roster moves for the signed-in manager, or the request body was not stable enough to send safely:

- Trade veto (`TRADE_VETO`) and trade uphold (`TRADE_UPHOLD`), which are commissioner actions.
- Acting as the league manager, or skipping transaction counters.
- Draft, undraft, and draft-pick trades.
- A past-period roster repair (`RETRO_ROSTER`).
- Deleting a team.
- A separate counter-offer type. Decline the current offer and propose a new trade instead.
- Reordering the waiver priority queue. Canceling a claim and changing its bid are supported.

ESPN does not have a separate IR transaction. Use `set_lineup`.

## Scope

- Reads use `https://lm-api-reads.fantasy.espn.com/apis/v3/games/fba/...`.
- Writes use `https://lm-api-writes.fantasy.espn.com` and only the two transaction paths above.
- League ids are checked for digits before they are placed in a URL.
- No install scripts, shell commands, or `eval`.

Direct dependencies are `@modelcontextprotocol/sdk` and `zod`. The SDK also installs packages for its HTTP transports. This program only uses the stdio transport.

`npm audit` on the locked tree reports no vulnerabilities. Zod is pinned to 4.6.6 or newer because older Zod releases can exhaust memory while validating oversized constrained collections ([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)). Tool inputs are also capped with `maxToolInputElements`.

## Caveats

- The ESPN fantasy API is undocumented and can change without notice. These payloads follow the transaction object the fantasy site posts. They were not verified with a live write.
- A private league returns an authorization error until `ESPN_S2` and `ESPN_SWID` are set. A wrong or expired pair fails the same way. Writes fail closed without those cookies, including previews.
- Name search downloads the public player pool once per process (about 30MB) and caches compact records in memory. The reads API returns that full pool only when the request includes its fantasy filter header; without the header it returns the first 50 names. An id lookup does not download the pool.
- Projected points on `lookup_player` use ESPN's default scoring, not a league's custom scoring. Roster `fantasyPoints` uses the figure ESPN attaches to that league view when it is present.
- `percentOwned` on free agents and player lookups is the ownership percentage ESPN publishes, which is site-wide rather than "rostered in this league".
- Flex slot labels (`SG/SF`, `G/F`, `PF/C`, `F/C`) are inferred from which players are eligible for those slot ids.
- The server does not return owner ids or `memberId`, because ESPN sometimes puts account ids on team and transaction objects.
- Pending transactions come from the `mTransactions` league view. When that view includes `pendingTransactions`, that list is used. Otherwise the server keeps transactions whose status is `PENDING`.
