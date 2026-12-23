import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/config.js";
import {
  canRefreshToken,
  loadTokenMeta,
  refreshLongLivedToken,
  runTokenRefresh,
} from "../src/services/token-refresh.js";

test("canRefreshToken は24時間未満の連続リフレッシュを防止する", () => {
  const now = new Date("2026-12-23T05:00:00.000Z");
  assert.equal(canRefreshToken({ lastRefreshedAt: null }, now).allowed, true);
  assert.equal(
    canRefreshToken({ lastRefreshedAt: "2026-12-22T12:00:00.000Z" }, now).allowed,
    false
  );
  assert.equal(
    canRefreshToken({ lastRefreshedAt: "2026-12-21T00:00:00.000Z" }, now).allowed,
    true
  );
});

test("refreshLongLivedToken は th_refresh_token でリクエストし、エラー時にトークンをマスクする", async () => {
  let calledUrl = "";
  const ok = await refreshLongLivedToken({
    accessToken: "super-secret-old-token",
    fetchImpl: async (url) => {
      calledUrl = url;
      return new Response(
        JSON.stringify({
          access_token: "super-secret-new-token",
          token_type: "bearer",
          expires_in: 5184000,
        }),
        { status: 200 }
      );
    },
  });

  const parsed = new URL(calledUrl);
  assert.equal(parsed.origin + parsed.pathname, "https://graph.threads.net/refresh_access_token");
  assert.equal(parsed.searchParams.get("grant_type"), "th_refresh_token");
  assert.equal(ok.accessToken, "super-secret-new-token");
  assert.equal(ok.expiresInSeconds, 5184000);

  await assert.rejects(
    () =>
      refreshLongLivedToken({
        accessToken: "super-secret-old-token",
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error_type: "OAuthException",
              error_message: "Invalid token super-secret-old-token",
            }),
            { status: 400 }
          ),
      }),
    (err) => {
      assert.ok(!err.message.includes("super-secret-old-token"));
      assert.ok(err.message.includes("OAuthException"));
      return true;
    }
  );
});

test("runTokenRefresh はトークン本体を保存せず最終更新日時と期限のみ記録する", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dealbot-token-"));
  const metaPath = path.join(tempDir, "token-meta.json");
  let updatedSecret = null;

  const config = loadConfig(
    {
      THREADS_ACCESS_TOKEN: "old-token-value-123456",
      TOKEN_META_FILE: metaPath,
    },
    [],
    tempDir
  );

  const result = await runTokenRefresh({
    config,
    updateGitHubSecret: true,
    repo: "rimiru48/dealbot",
    now: new Date("2026-12-23T05:00:00.000Z"),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          access_token: "new-token-value-abcdef",
          token_type: "bearer",
          expires_in: 5184000,
        }),
        { status: 200 }
      ),
    secretUpdater: async (name, value, repo) => {
      updatedSecret = { name, value, repo };
    },
  });

  assert.equal(result.status, "refreshed");
  assert.equal(result.secretUpdated, true);
  assert.equal(updatedSecret.name, "THREADS_ACCESS_TOKEN");
  assert.equal(updatedSecret.value, "new-token-value-abcdef");

  const savedRaw = fs.readFileSync(metaPath, "utf8");
  assert.ok(!savedRaw.includes("old-token-value-123456"));
  assert.ok(!savedRaw.includes("new-token-value-abcdef"));

  const meta = loadTokenMeta(metaPath);
  assert.equal(meta.refreshCount, 1);
  assert.equal(meta.expiresInSeconds, 5184000);
  assert.equal(meta.lastRefreshedAt, "2026-12-23T05:00:00.000Z");

  fs.rmSync(tempDir, { recursive: true, force: true });
});
