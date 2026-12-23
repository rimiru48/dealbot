import { RateLimiter, defaultSleep } from "../utils/rate-limiter.js";

export const RAKUTEN_ITEM_SEARCH_ENDPOINT =
  "https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701";

/**
 * 楽天商品画像 URL を HTTPS かつ 600x600 以上に正規化します。
 */
export function normalizeRakutenImageUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  let url = rawUrl.trim();
  if (url.startsWith("http://")) {
    url = `https://${url.slice(7)}`;
  }
  if (!url.startsWith("https://")) return "";
  if (/[?&]_ex=\d+x\d+/i.test(url)) {
    return url.replace(/([?&]_ex=)\d+x\d+/i, "$1600x600");
  }
  return url;
}

/**
 * 楽天商品名やキャッチコピーから「30%OFF」「半額」などの割引目安を抽出します。
 */
export function extractDiscountHint(text = "") {
  const source = String(text);
  if (/半額/.test(source)) return 50;
  const match = source.match(/(\d{1,2})\s*[%％]\s*(?:OFF|オフ|引き|割引)/i);
  if (match) {
    const rate = Number.parseInt(match[1], 10);
    if (rate >= 5 && rate <= 90) return rate;
  }
  return 0;
}

/**
 * 楽天市場商品検索API（20260701版）の1商品レコードを共通形式へ正規化します。
 * formatVersion=2（Items[i]）と互換形式（Items[i].Item）の両方に対応。
 */
export function normalizeRakutenItem(entry, keyword = "") {
  const item = entry?.Item ? entry.Item : entry;
  if (!item || typeof item !== "object") return null;

  const rawId = String(item.itemCode || "").trim();
  const name = String(item.itemName || "").trim();
  const salePrice = Number(item.itemPrice || 0);
  const catchCopy = String(item.catchcopy || "").trim();

  const hintRate = extractDiscountHint(`${name} ${catchCopy}`);
  const originalPrice =
    hintRate > 0 && salePrice > 0
      ? Math.round(salePrice / (1 - hintRate / 100))
      : null;
  const discountAmount = originalPrice ? Math.max(0, originalPrice - salePrice) : 0;

  const firstImage = Array.isArray(item.mediumImageUrls)
    ? typeof item.mediumImageUrls[0] === "string"
      ? item.mediumImageUrls[0]
      : item.mediumImageUrls[0]?.imageUrl
    : "";

  const pointRate = Number(item.pointRate || 0);
  const pointAmount =
    pointRate > 0 && salePrice > 0 ? Math.floor((salePrice * pointRate) / 100) : 0;

  const affiliateUrl = String(item.affiliateUrl || item.itemUrl || "").trim();

  return {
    id: `rakuten:${rawId}`,
    rawId,
    provider: "rakuten",
    name,
    catchCopy,
    description: String(item.itemCaption || "").trim(),
    salePrice,
    originalPrice,
    discountAmount,
    discountRate: hintRate,
    pointAmount,
    inStock: Number(item.availability ?? 1) === 1,
    freeShipping: Number(item.postageFlag) === 0,
    shippingName: Number(item.postageFlag) === 0 ? "送料無料" : "送料別",
    imageUrl: normalizeRakutenImageUrl(firstImage),
    affiliateUrl,
    shopName: String(item.shopName || "").trim(),
    shopId: String(item.shopCode || "").trim(),
    reviewRate: Number(item.reviewAverage || 0),
    reviewCount: Number(item.reviewCount || 0),
    categoryName: String(item.genreId || ""),
    affiliateRate: Number(item.affiliateRate || 0),
    saleEndAt: item.endTime || null,
    keyword,
  };
}

/**
 * 楽天新API 20260701版のリクエスト URL とヘッダーを構築します。
 * accessKey はクエリではなく HTTP ヘッダー `accessKey` で付与します
 * （Authorization: Bearer ではなく `accessKey` ヘッダーが実測上の正仕様）。
 */
export function buildRakutenRequest(config, keyword) {
  const rakuten = config.rakuten;
  const params = new URLSearchParams();
  params.set("applicationId", rakuten.appId);
  params.set("keyword", `${keyword} セール`.trim());
  params.set("format", "json");
  params.set("formatVersion", "2");
  params.set("availability", "1");
  params.set("imageFlag", "1");
  params.set("hits", String(Math.min(30, rakuten.hitsPerQuery || 30)));
  params.set("sort", rakuten.sort || "-reviewCount");

  if (rakuten.affiliateId) {
    params.set("affiliateId", rakuten.affiliateId);
  }
  if (rakuten.freeShippingOnly) {
    // 楽天APIの postageFlag=1 は「送料無料のみ」
    params.set("postageFlag", "1");
  }
  if (config.limits?.minPrice) {
    params.set("minPrice", String(config.limits.minPrice));
  }
  if (config.limits?.maxPrice) {
    params.set("maxPrice", String(config.limits.maxPrice));
  }

  const headers = {
    Accept: "application/json",
    accessKey: rakuten.accessKey,
  };
  if (rakuten.origin) {
    headers.Origin = rakuten.origin;
  }
  if (rakuten.referer) {
    headers.Referer = rakuten.referer;
  }

  return {
    url: `${rakuten.endpoint || RAKUTEN_ITEM_SEARCH_ENDPOINT}?${params.toString()}`,
    headers,
  };
}

export function createRakutenAdapter(
  config,
  { fetchImpl = globalThis.fetch, sleep = defaultSleep, now = () => Date.now(), logger = null } = {}
) {
  // 1秒1リクエスト以下を絶対に守るため下限 1050ms を強制
  const intervalMs = Math.max(1050, Number(config.rakuten?.minIntervalMs) || 1200);
  const limiter = new RateLimiter(intervalMs, { now, sleep });

  async function requestWithRetry(request, maxRetries = 3) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const response = await limiter.schedule(() =>
        fetchImpl(request.url, {
          method: "GET",
          headers: request.headers,
        })
      );

      if (response.ok) {
        return response.json();
      }

      const bodyText = await response.text().catch(() => "");

      if ((response.status === 429 || response.status === 503) && attempt < maxRetries) {
        const backoffMs = 1500 * 2 ** attempt;
        logger?.warn(
          `楽天API HTTP ${response.status}。${backoffMs}ms 待機後に再試行します (${attempt + 1}/${maxRetries})`
        );
        await sleep(backoffMs);
        continue;
      }

      if (response.status === 400 || response.status === 403) {
        throw new Error(
          `楽天API 認証/パラメータエラー (HTTP ${response.status}): applicationId・accessKey・許可Webサイト設定(Origin/Referer)を確認してください。詳細: ${bodyText.slice(0, 300)}`
        );
      }

      throw new Error(`楽天API エラー (HTTP ${response.status}): ${bodyText.slice(0, 300)}`);
    }

    throw new Error("楽天API のリトライ上限に達しました");
  }

  return {
    name: "rakuten",
    minIntervalMs: intervalMs,
    isConfigured() {
      return Boolean(config.rakuten?.appId && config.rakuten?.accessKey);
    },
    async searchDeals(keywords = config.searchKeywords) {
      if (!config.rakuten?.appId || !config.rakuten?.accessKey) {
        throw new Error(
          "RAKUTEN_APP_ID と RAKUTEN_ACCESS_KEY の両方が必要です（2026年楽天新API仕様）。"
        );
      }

      const targetKeywords = keywords.slice(0, config.maxKeywordsPerRun || 3);
      const results = [];

      for (const keyword of targetKeywords) {
        const req = buildRakutenRequest(config, keyword);
        const data = await requestWithRetry(req);
        const items = Array.isArray(data?.Items) ? data.Items : [];
        for (const entry of items) {
          const item = normalizeRakutenItem(entry, keyword);
          if (item && item.rawId && item.name) {
            results.push(item);
          }
        }
      }

      return results;
    },
  };
}
