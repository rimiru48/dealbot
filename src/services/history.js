import fs from "node:fs";
import path from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

export function createEmptyHistory(retentionDays = 30) {
  return {
    schemaVersion: 1,
    retentionDays,
    updatedAt: null,
    items: [],
  };
}

export function loadHistory(filePath, retentionDays = 30) {
  if (!fs.existsSync(filePath)) {
    return createEmptyHistory(retentionDays);
  }
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  return {
    schemaVersion: 1,
    retentionDays: Number(parsed.retentionDays) || retentionDays,
    updatedAt: parsed.updatedAt || null,
    items: Array.isArray(parsed.items) ? parsed.items : [],
  };
}

export function saveHistory(filePath, history) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = `${JSON.stringify(history, null, 2)}\n`;
  fs.writeFileSync(filePath, payload, "utf8");
}

/**
 * 保持日数（デフォルト30日）を超えた古い履歴を削除します。
 */
export function pruneHistory(history, now = new Date(), retentionDays = 30) {
  const cutoffMs = now.getTime() - retentionDays * DAY_MS;
  const items = (history.items || []).filter((entry) => {
    const postedMs = Date.parse(entry.postedAt || "");
    return Number.isFinite(postedMs) && postedMs >= cutoffMs;
  });

  return {
    schemaVersion: 1,
    retentionDays,
    updatedAt: history.updatedAt || null,
    items,
  };
}

/**
 * 過去30日以内に同一商品（id または provider + rawId）が投稿済みか判定します。
 */
export function isRecentlyPosted(history, product, now = new Date(), retentionDays = 30) {
  const cutoffMs = now.getTime() - retentionDays * DAY_MS;
  return (history.items || []).some((entry) => {
    const postedMs = Date.parse(entry.postedAt || "");
    if (!Number.isFinite(postedMs) || postedMs < cutoffMs) {
      return false;
    }
    if (entry.id && product.id && entry.id === product.id) {
      return true;
    }
    if (
      entry.provider &&
      entry.rawId &&
      product.provider &&
      product.rawId &&
      entry.provider === product.provider &&
      entry.rawId === product.rawId
    ) {
      return true;
    }
    return false;
  });
}

const jstDateFormatter = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function toJstDateKey(dateInput = new Date()) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return jstDateFormatter.format(date);
}

/**
 * 日本時間（Asia/Tokyo）で当日に投稿済みの件数を返します。
 */
export function countPostedTodayJst(history, now = new Date()) {
  const todayKey = toJstDateKey(now);
  return (history.items || []).filter((entry) => {
    if (!entry.postedAt) return false;
    const ms = Date.parse(entry.postedAt);
    if (!Number.isFinite(ms)) return false;
    return toJstDateKey(ms) === todayKey;
  }).length;
}

export function recordPostedItem(history, product, postResult = {}, now = new Date()) {
  const next = {
    ...history,
    updatedAt: now.toISOString(),
    items: [
      {
        id: product.id,
        rawId: product.rawId,
        provider: product.provider,
        name: product.name,
        shopId: product.shopId || "",
        salePrice: product.salePrice,
        discountRate: product.discountRate || 0,
        parentPostId: postResult.parentPostId || null,
        replyPostId: postResult.replyPostId || null,
        postedAt: now.toISOString(),
      },
      ...(history.items || []),
    ],
  };
  return pruneHistory(next, now, history.retentionDays || 30);
}
