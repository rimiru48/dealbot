import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { redactSecrets } from "../utils/logger.js";

const execFileAsync = promisify(execFile);
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_REFRESH_URL = "https://graph.threads.net/refresh_access_token";

export function createEmptyTokenMeta() {
  return {
    schemaVersion: 1,
    lastRefreshedAt: null,
    expiresAt: null,
    expiresInSeconds: null,
    refreshCount: 0,
    history: [],
  };
}

export function loadTokenMeta(filePath) {
  if (!fs.existsSync(filePath)) {
    return createEmptyTokenMeta();
  }
  const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return {
    schemaVersion: 1,
    lastRefreshedAt: parsed.lastRefreshedAt || null,
    expiresAt: parsed.expiresAt || null,
    expiresInSeconds: parsed.expiresInSeconds ?? null,
    refreshCount: Number(parsed.refreshCount || 0),
    history: Array.isArray(parsed.history) ? parsed.history : [],
  };
}

export function saveTokenMeta(filePath, meta) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
}

/**
 * Meta の仕様上、長期トークンの更新は発行/前回更新から24時間経過後のみ有効。
 */
export function canRefreshToken(meta, now = new Date()) {
  if (!meta?.lastRefreshedAt) {
    return { allowed: true, hoursSinceLastRefresh: null };
  }
  const lastMs = Date.parse(meta.lastRefreshedAt);
  if (!Number.isFinite(lastMs)) {
    return { allowed: true, hoursSinceLastRefresh: null };
  }
  const hours = (now.getTime() - lastMs) / (60 * 60 * 1000);
  return {
    allowed: now.getTime() - lastMs >= DAY_MS,
    hoursSinceLastRefresh: Math.round(hours * 10) / 10,
  };
}

/**
 * GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token
 * を呼び出して60日長期トークンを延長します。
 */
export async function refreshLongLivedToken({
  accessToken,
  refreshUrl = DEFAULT_REFRESH_URL,
  fetchImpl = globalThis.fetch,
}) {
  if (!accessToken) {
    throw new Error("THREADS_ACCESS_TOKEN が設定されていません。");
  }

  const url = new URL(refreshUrl);
  url.searchParams.set("grant_type", "th_refresh_token");
  url.searchParams.set("access_token", accessToken);

  const response = await fetchImpl(url.toString(), { method: "GET" });
  const rawText = await response.text().catch(() => "");
  let payload = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const errMsg =
      payload?.error?.message ||
      payload?.error_message ||
      rawText.slice(0, 300) ||
      `HTTP ${response.status}`;
    const errType = payload?.error_type || payload?.error?.type || "";
    const detail = errType ? `${errType}: ${errMsg}` : errMsg;
    throw new Error(
      `Threads トークン更新失敗 (HTTP ${response.status}): ${redactSecrets(detail, [accessToken])}`
    );
  }

  if (!payload?.access_token || !Number.isFinite(Number(payload.expires_in))) {
    throw new Error("Threads トークン更新レスポンスの形式が不正です。");
  }

  return {
    accessToken: String(payload.access_token),
    expiresInSeconds: Number(payload.expires_in),
    tokenType: String(payload.token_type || "bearer"),
  };
}

export async function defaultUpdateGitHubSecret(secretName, secretValue, repository) {
  const args = ["secret", "set", secretName, "--body", secretValue];
  if (repository) {
    args.push("-R", repository);
  }
  await execFileAsync("gh", args, {
    env: process.env,
  });
}

export function buildUpdatedTokenMeta(prevMeta, expiresInSeconds, now = new Date(), mode = "api") {
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + expiresInSeconds * 1000).toISOString();
  const prevHistory = Array.isArray(prevMeta?.history) ? prevMeta.history : [];

  return {
    schemaVersion: 1,
    lastRefreshedAt: nowIso,
    expiresAt: expiresAtIso,
    expiresInSeconds,
    refreshCount: Number(prevMeta?.refreshCount || 0) + 1,
    history: [
      {
        refreshedAt: nowIso,
        expiresAt: expiresAtIso,
        expiresInSeconds,
        mode,
      },
      ...prevHistory.slice(0, 19),
    ],
  };
}

export async function runTokenRefresh({
  config,
  force = config.force,
  dryRun = config.dryRun,
  updateGitHubSecret = config.updateGitHubSecret,
  repo = config.github?.repository || "",
  now = new Date(),
  fetchImpl = globalThis.fetch,
  secretUpdater = defaultUpdateGitHubSecret,
  logger = null,
}) {
  const metaFile = config.paths.tokenMetaFile;
  const meta = loadTokenMeta(metaFile);
  const eligibility = canRefreshToken(meta, now);

  if (dryRun) {
    logger?.info("Threads トークンリフレッシュを --dry-run モードで検証します。");
    logger?.info(
      `対象エンドポイント: ${config.threads.refreshUrl}?grant_type=th_refresh_token&access_token=[REDACTED]`
    );
    logger?.info(
      `最終更新日時: ${meta.lastRefreshedAt || "未記録"} / 更新可能: ${
        eligibility.allowed ? "はい" : `いいえ（前回から ${eligibility.hoursSinceLastRefresh} 時間）`
      }`
    );
    return {
      status: "dry-run",
      eligible: eligibility.allowed,
      meta,
      metaUpdated: false,
      secretUpdated: false,
    };
  }

  if (!force && !eligibility.allowed) {
    logger?.info(
      `前回のトークン更新から24時間未満（${eligibility.hoursSinceLastRefresh}時間）のためスキップします。強制実行は --force を指定してください。`
    );
    return {
      status: "skipped_too_recent",
      eligible: false,
      meta,
      metaUpdated: false,
      secretUpdated: false,
    };
  }

  const refreshed = await refreshLongLivedToken({
    accessToken: config.threads.accessToken,
    refreshUrl: config.threads.refreshUrl,
    fetchImpl,
  });

  let secretUpdated = false;
  if (updateGitHubSecret) {
    await secretUpdater("THREADS_ACCESS_TOKEN", refreshed.accessToken, repo);
    secretUpdated = true;
    logger?.info("GitHub Secret THREADS_ACCESS_TOKEN を自動更新しました（値は非表示）。");
  }

  const updatedMeta = buildUpdatedTokenMeta(
    meta,
    refreshed.expiresInSeconds,
    now,
    updateGitHubSecret ? "github_secret_auto" : "api"
  );
  saveTokenMeta(metaFile, updatedMeta);

  const days = Math.round((refreshed.expiresInSeconds / 86400) * 10) / 10;
  logger?.info(
    `Threads 長期トークンを更新しました。有効期限: 約${days}日（${updatedMeta.expiresAt}）`
  );

  return {
    status: "refreshed",
    eligible: true,
    expiresAt: updatedMeta.expiresAt,
    expiresInSeconds: refreshed.expiresInSeconds,
    meta: updatedMeta,
    metaUpdated: true,
    secretUpdated,
  };
}
