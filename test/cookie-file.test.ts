import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { loadConfig, startupSecrets } from "../src/config.js";

const FILE_S2 = "FAKE-file-s2-value";
const FILE_SWID = "{FAKE-file-swid-0000-0000-0000-000000000000}";
const ENV_S2 = "FAKE-env-s2-value";
const ENV_SWID = "{FAKE-env-swid-1111-1111-1111-111111111111}";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "espn-cookie-file-test-"));
  dirs.push(dir);
  return dir;
}
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function writeCookieFile(path: string, text: string, mode = 0o600): string {
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, mode);
  return path;
}

function pair(s2: string, swid: string): string {
  return `ESPN_S2=${s2}\nESPN_SWID=${swid}\n`;
}

describe("credentials file",
 () => {
  it("behaves as no cookies when the file is missing", () => {
    const env = { ESPN_COOKIE_FILE: join(tempDir(), "does-not-exist.env") };
    const config = loadConfig(env);
    assert.equal(config.cookies, null);
  });

  it("behaves as no cookies when the default path is absent and no override is set", () => {
    // The real default path is not created by these tests; only check the missing-file behaviour
    // through an override that points at a path that does not exist.
    const env = { ESPN_COOKIE_FILE: join(tempDir(), "absent.env") };
    assert.equal(loadConfig(env).cookies, null);
  });

  it("loads both cookies from a valid 0600 file, ignoring comments and blank lines", () => {
    const path = writeCookieFile(
      join(tempDir(), "session.env"),
      `# comment line\n\nESPN_S2=${FILE_S2}\n  # indented comment\nESPN_SWID="${FILE_SWID}"\n`,
    );
    const config = loadConfig({ ESPN_COOKIE_FILE: path });
    assert.equal(config.cookies?.espnS2, FILE_S2);
    assert.equal(config.cookies?.swid, FILE_SWID);
  });

  it("rejects a file that is group- or world-readable or writable", () => {
    for (const mode of [0o644, 0o640, 0o604, 0o666, 0o660, 0o606, 0o622]) {
      const path = writeCookieFile(join(tempDir(), "session.env"), pair(FILE_S2, FILE_SWID), mode);
      assert.throws(
        () => loadConfig({ ESPN_COOKIE_FILE: path }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.match(error.message, /refused/);
          assert.equal(error.message.includes(FILE_S2), false);
          assert.equal(error.message.includes(FILE_SWID), false);
          return true;
        },
        `mode ${mode.toString(8)} should be refused`,
      );
    }
  });

  it("rejects a partial file with the same message as the environment check and does not echo values", () => {
    const onlyS2 = writeCookieFile(join(tempDir(), "a.env"), `ESPN_S2=${FILE_S2}\n`);
    const onlySwid = writeCookieFile(join(tempDir(), "b.env"), `ESPN_SWID=${FILE_SWID}\n`);
    for (const [path, secret] of [[onlyS2, FILE_S2], [onlySwid, FILE_SWID]] as const) {
      assert.throws(
        () => loadConfig({ ESPN_COOKIE_FILE: path }),
        (error: unknown) => {
          assert.ok(error instanceof Error);
          assert.equal(error.message, "ESPN_S2 and ESPN_SWID must both be set, or both omitted");
          assert.equal(error.message.includes(secret), false);
          return true;
        },
      );
    }
  });

  it("lets environment cookies win over the file, even when the file is loose", () => {
    const path = writeCookieFile(join(tempDir(), "session.env"), pair(FILE_S2, FILE_SWID), 0o644);
    const config = loadConfig({ ESPN_S2: ENV_S2, ESPN_SWID: ENV_SWID, ESPN_COOKIE_FILE: path });
    assert.equal(config.cookies?.espnS2, ENV_S2);
    assert.equal(config.cookies?.swid, ENV_SWID);
  });

  it("does not read the file when only one environment cookie is set, and fails the partial check", () => {
    const path = writeCookieFile(join(tempDir(), "session.env"), pair(FILE_S2, FILE_SWID));
    assert.throws(
      () => loadConfig({ ESPN_S2: ENV_S2, ESPN_COOKIE_FILE: path }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, "ESPN_S2 and ESPN_SWID must both be set, or both omitted");
        assert.equal(error.message.includes(ENV_S2), false);
        return true;
      },
    );
  });

  it("refuses a symlink even when its target is a 0600 file", () => {
    const dir = tempDir();
    const target = writeCookieFile(join(dir, "target.env"), pair(FILE_S2, FILE_SWID));
    const link = join(dir, "link.env");
    symlinkSync(target, link);
    assert.throws(
      () => loadConfig({ ESPN_COOKIE_FILE: link }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /not a regular file/);
        assert.equal(error.message.includes(FILE_S2), false);
        return true;
      },
    );
  });

  it("exposes file-loaded cookie values for startup redaction without printing them", () => {
    const path = writeCookieFile(join(tempDir(), "session.env"), pair(FILE_S2, FILE_SWID));
    const secrets = startupSecrets({ ESPN_COOKIE_FILE: path });
    assert.ok(secrets.includes(FILE_S2));
    assert.ok(secrets.includes(FILE_SWID));
  });

});
