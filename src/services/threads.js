import { defaultSleep } from "../utils/rate-limiter.js";
import { redactSecrets } from "../utils/logger.js";
import { THREADS_MAX_BYTES, measureThreadsText, truncateToUtf8Bytes } from "../utils/threads-text.js";

export const THREADS_API_BASE_URL = "https://graph.threads.net/v1.0";

function extractMetaErrorMessage(payload, fallbackText = "") {
  if (payload && typeof payload === "object") {
    if (payload.error?.message) {
      const sub = payload.error?.error_subcode ? ` (subcode=${payload.error.error_subcode})` : "";
      return `${payload.error.message}${sub}`;
    }
    if (payload.error_message) {
      return String(payload.error_message);
    }
  }
  return fallbackText || "Unknown Threads API error";
}

/**
 * Meta Threads API (v1.0) クライアント。
 * 2段階コンテナ投稿（create -> wait/status poll -> publish）とツリー返信、
 * UTF-8 500 バイト事前バリデーション、5xx 公開済みリカバリーに対応。
 */
export class ThreadsClient {
  constructor(
    config,
    { fetchImpl = globalThis.fetch, sleep = defaultSleep, logger = null } = {}
  ) {
    this.apiBaseUrl = (config.threads?.apiBaseUrl || THREADS_API_BASE_URL).replace(/\/+$/, "");
    this.accessToken = config.threads?.accessToken || "";
    this.userId = config.threads?.userId || "me";
    this.maxBytes = config.threads?.maxBytes ?? THREADS_MAX_BYTES;
    this.containerWaitMs = config.threads?.containerWaitMs ?? 5000;
    this.pollIntervalMs = config.threads?.pollIntervalMs ?? 5000;
    this.maxPollAttempts = config.threads?.maxPollAttempts ?? 8;
    this.replyDelayMs = config.threads?.replyDelayMs ?? 3000;
    this.fetchImpl = fetchImpl;
    this.sleep = sleep;
    this.logger = logger;
  }

  assertToken() {
    if (!this.accessToken) {
      throw new Error("THREADS_ACCESS_TOKEN が設定されていません。");
    }
  }

  validateText(text, label = "投稿本文") {
    const metrics = measureThreadsText(text, this.maxBytes);
    if (!metrics.withinLimit) {
      throw new Error(
        `${label} が Threads の上限（${this.maxBytes} バイト/単位）を超えています: utf8Bytes=${metrics.utf8Bytes}, threadsUnits=${metrics.threadsUnits}`
      );
    }
    return metrics;
  }

  async parseJsonResponse(response, contextLabel) {
    const rawText = await response.text().catch(() => "");
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const msg = extractMetaErrorMessage(payload, rawText.slice(0, 300));
      const error = new Error(
        `${contextLabel} 失敗 (HTTP ${response.status}): ${redactSecrets(msg, [this.accessToken])}`
      );
      error.status = response.status;
      error.payload = payload;
      throw error;
    }

    return payload || {};
  }

  async createContainer({ mediaType = "TEXT", text = "", imageUrl = "", altText = "", replyToId = "" }) {
    this.assertToken();
    this.validateText(text, replyToId ? "返信投稿" : "親投稿");

    const params = new URLSearchParams();
    params.set("media_type", mediaType);
    // Threads API は Instagram の caption ではなく text フィールドが必須
    params.set("text", text);
    params.set("access_token", this.accessToken);

    if (mediaType === "IMAGE") {
      if (!imageUrl || !imageUrl.startsWith("https://")) {
        throw new Error("IMAGE 投稿には公開 HTTPS の image_url が必要です。");
      }
      params.set("image_url", imageUrl);
      if (altText) {
        params.set("alt_text", truncateToUtf8Bytes(altText, 900));
      }
    }

    if (replyToId) {
      params.set("reply_to_id", String(replyToId));
    }

    const endpoint = `${this.apiBaseUrl}/${encodeURIComponent(this.userId)}/threads`;
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
    });

    const data = await this.parseJsonResponse(response, "Threads コンテナ作成");
    if (!data.id) {
      throw new Error("Threads コンテナ作成レスポンスに id が含まれていません。");
    }
    return String(data.id);
  }

  async getContainerStatus(containerId) {
    this.assertToken();
    const params = new URLSearchParams({
      fields: "status,error_message",
      access_token: this.accessToken,
    });
    const endpoint = `${this.apiBaseUrl}/${encodeURIComponent(containerId)}?${params.toString()}`;
    const response = await this.fetchImpl(endpoint, { method: "GET" });
    return this.parseJsonResponse(response, "Threads コンテナステータス確認");
  }

  async waitForContainerReady(containerId, mediaType = "IMAGE") {
    if (this.containerWaitMs > 0) {
      await this.sleep(this.containerWaitMs);
    }

    // テキストコンテナは通常即座に利用可能だが、必要なら1回以上ステータス確認
    const maxAttempts = mediaType === "TEXT" ? Math.min(2, this.maxPollAttempts) : this.maxPollAttempts;
    let lastStatus = "UNKNOWN";

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const statusData = await this.getContainerStatus(containerId);
      lastStatus = statusData.status || "UNKNOWN";

      if (lastStatus === "FINISHED" || lastStatus === "PUBLISHED") {
        return lastStatus;
      }
      if (lastStatus === "ERROR" || lastStatus === "EXPIRED") {
        throw new Error(
          `Threads コンテナ処理失敗 (status=${lastStatus}, error_message=${statusData.error_message || "unknown"})`
        );
      }

      if (attempt < maxAttempts && this.pollIntervalMs > 0) {
        this.logger?.info(
          `Threads コンテナ処理待ち (${attempt}/${maxAttempts}, status=${lastStatus})...`
        );
        await this.sleep(this.pollIntervalMs);
      }
    }

    throw new Error(
      `Threads コンテナ準備完了がタイムアウトしました (containerId=${containerId}, lastStatus=${lastStatus})`
    );
  }

  async publishContainer(containerId) {
    this.assertToken();
    const params = new URLSearchParams({
      creation_id: String(containerId),
      access_token: this.accessToken,
    });
    const endpoint = `${this.apiBaseUrl}/${encodeURIComponent(this.userId)}/threads_publish`;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      });
      const data = await this.parseJsonResponse(response, "Threads 投稿公開");
      if (!data.id) {
        throw new Error("Threads 公開レスポンスに id が含まれていません。");
      }
      return String(data.id);
    } catch (error) {
      // Meta 側は公開成功後に 500 を返す場合があるため、重複投稿防止にステータスを再確認する
      if (error.status >= 500) {
        try {
          const check = await this.getContainerStatus(containerId);
          if (check.status === "PUBLISHED") {
            this.logger?.warn(
              `threads_publish が HTTP ${error.status} を返しましたが、コンテナが PUBLISHED 済みのため重複投稿を回避しました。`
            );
            return String(containerId);
          }
        } catch {
          // ステータス確認失敗時は安全のため元エラーをそのまま投げる（楽観判定しない）
        }
      }
      throw error;
    }
  }

  async getPublishingLimit() {
    this.assertToken();
    const params = new URLSearchParams({
      fields: "quota_usage,config,reply_quota_usage,reply_config",
      access_token: this.accessToken,
    });
    const endpoint = `${this.apiBaseUrl}/${encodeURIComponent(
      this.userId
    )}/threads_publishing_limit?${params.toString()}`;
    const response = await this.fetchImpl(endpoint, { method: "GET" });
    return this.parseJsonResponse(response, "Threads 投稿制限確認");
  }

  /**
   * 親投稿（画像 + URLなし紹介文 + #PR）→ 返信投稿（アフィリエイトURL + #PR + 価格/割引要点）
   * のツリー形式で自動投稿します。
   */
  async publishDealThread({ parentText, imageUrl, altText = "", replyText }) {
    this.validateText(parentText, "親投稿");
    this.validateText(replyText, "返信投稿");

    // 1. 親投稿コンテナ作成 → 待機/ステータス確認 → 公開
    const parentContainerId = await this.createContainer({
      mediaType: "IMAGE",
      text: parentText,
      imageUrl,
      altText,
    });
    await this.waitForContainerReady(parentContainerId, "IMAGE");
    const parentPostId = await this.publishContainer(parentContainerId);

    if (this.replyDelayMs > 0) {
      await this.sleep(this.replyDelayMs);
    }

    // 2. 返信投稿コンテナ作成（reply_to_id に親投稿ID）→ 待機/ステータス確認 → 公開
    const replyContainerId = await this.createContainer({
      mediaType: "TEXT",
      text: replyText,
      replyToId: parentPostId,
    });
    await this.waitForContainerReady(replyContainerId, "TEXT");
    const replyPostId = await this.publishContainer(replyContainerId);

    return {
      parentContainerId,
      parentPostId,
      replyContainerId,
      replyPostId,
    };
  }
}
