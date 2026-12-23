import { RateLimiter, defaultSleep } from "../utils/rate-limiter.js";

export const YAHOO_ITEM_SEARCH_ENDPOINT =
  "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch";

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * NAINS AFFILIATE（旧バリューコマース）用の affiliate_id を正規化します。
 * - URLエンコード済み文字列が渡された場合も二重エンコードを防ぐため一度デコードして返します
 * - vc_url= が末尾に無ければ自動補完します
 * - rawId が空でも sid + pid があれば自動生成します
 */
export function normalizeYahooAffiliateId(rawId = "", vcSid = "", vcPid = "") {
  let candidate = String(rawId || "").trim();

  if (!candidate && vcSid && vcPid) {
    candidate = `https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=${encodeURIComponent(
      String(vcSid).trim()
    )}&pid=${encodeURIComponent(String(vcPid).trim())}&vc_url=`;
    return candidate;
  }

  if (!candidate) return "";

  if (/^https?%3A%2F%2F/i.test(candidate)) {
    candidate = safeDecode(candidate);
  }

  if (/^https?:\/\//i.test(candidate)) {
    if (!/[?&]vc_url=/i.test(candidate)) {
      const separator = candidate.includes("?") ? "&" : "?";
      candidate = `${candidate}${separator}vc_url=`;
    }
  }

  return candidate;
}

function toHttpsUrl(url) {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (trimmed.startsWith("https://")) return trimmed;
  if (trimmed.startsWith("http://")) return `https://${trimmed.slice(7)}`;
  return "";
}

/**
 * Yahoo!ショッピング 商品検索API v3 の1商品レコードを共通形式へ正規化します。
 */
export function normalizeYahooItem(hit, keyword = "") {
  if (!hit || typeof hit !== "object") return null;

  const rawId = String(hit.code || hit.janCode || "").trim();
  const name = String(hit.name || "").trim();
  const salePrice = Number(hit.priceLabel?.discountedPrice ?? hit.price ?? 0);
  const defaultPrice = Number(hit.priceLabel?.defaultPrice ?? 0);
  const fixedPrice = Number(hit.priceLabel?.fixedPrice ?? 0);

  let originalPrice = null;
  if (defaultPrice > salePrice) {
    originalPrice = defaultPrice;
  } else if (fixedPrice > salePrice) {
    originalPrice = fixedPrice;
  }

  const discountAmount = originalPrice ? originalPrice - salePrice : 0;
  const discountRate =
    originalPrice && originalPrice > 0
      ? Math.round(((originalPrice - salePrice) / originalPrice) * 100)
      : 0;

  // 2025年2月以降の PayPayポイント（期間限定）フィールドを優先
  const pointAmount = Number(
    hit.point?.lyLimitedBonusAmount ||
      hit.point?.lyLimitedPremiumBonusAmount ||
      hit.point?.bonusAmount ||
      hit.point?.amount ||
      0
  );

  const imageUrl = toHttpsUrl(hit.exImage?.url || hit.image?.medium || hit.image?.small || "");
  const affiliateUrl = String(hit.url || "").trim();

  const periodEnd = Number(hit.priceLabel?.periodEnd || 0);
  const saleEndAt = periodEnd > 0 ? new Date(periodEnd * 1000).toISOString() : null;

  return {
    id: `yahoo:${rawId}`,
    rawId,
    provider: "yahoo",
    name,
    catchCopy: String(hit.headLine || "").trim(),
    description: String(hit.description || "").trim(),
    salePrice,
    originalPrice,
    discountAmount,
    discountRate,
    pointAmount,
    inStock: hit.inStock !== false,
    freeShipping: Number(hit.shipping?.code) === 2,
    shippingName: String(hit.shipping?.name || "").trim(),
    imageUrl,
    affiliateUrl,
    shopName: String(hit.seller?.name || "").trim(),
    shopId: String(hit.seller?.sellerId || "").trim(),
    reviewRate: Number(hit.review?.rate || 0),
    reviewCount: Number(hit.review?.count || 0),
    categoryName: String(hit.genreCategory?.name || "").trim(),
    affiliateRate: Number(hit.affiliateRate || 0),
    saleEndAt,
    keyword,
  };
}

/**
 * Yahoo!ショッピング 商品検索API v3 のリクエスト URL を構築します。
 */
export function buildYahooSearchUrl(config, keyword) {
  const yahoo = config.yahoo;
  const params = new URLSearchParams();
  params.set("appid", yahoo.appId);
  params.set("query", keyword);
  params.set("image_size", String(yahoo.imageSize || 600));
  params.set("results", String(yahoo.resultsPerQuery || 30));
  params.set("sort", yahoo.sort || "-score");

  if (yahoo.isDiscounted) {
    params.set("is_discounted", "true");
  }
  if (yahoo.inStock) {
    params.set("in_stock", "true");
  }
  if (yahoo.shipping) {
    params.set("shipping", yahoo.shipping);
  }
  if (yahoo.condition) {
    params.set("condition", yahoo.condition);
  }
  if (yahoo.genreCategoryId) {
    params.set("genre_category_id", yahoo.genreCategoryId);
  }
  if (config.limits?.minPrice) {
    params.set("price_from", String(config.limits.minPrice));
  }
  if (config.limits?.maxPrice) {
    params.set("price_to", String(config.limits.maxPrice));
  }

  const affiliateId = normalizeYahooAffiliateId(
    yahoo.affiliateId,
    yahoo.vcSid,
    yahoo.vcPid
  );
  if (affiliateId) {
    params.set("affiliate_type", yahoo.affiliateType || "vc");
    params.set("affiliate_id", affiliateId);
  }

  return `${yahoo.endpoint || YAHOO_ITEM_SEARCH_ENDPOINT}?${params.toString()}`;
}

export function createYahooAdapter(
  config,
  { fetchImpl = globalThis.fetch, sleep = defaultSleep, now = () => Date.now(), logger = null } = {}
) {
  const limiter = new RateLimiter(config.yahoo?.minIntervalMs ?? 1100, { now, sleep });

  async function requestWithRetry(url, maxRetries = 2) {
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const response = await limiter.schedule(() =>
        fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
        })
      );

      if (response.ok) {
        return response.json();
      }

      const bodyText = await response.text().catch(() => "");
      if (response.status === 429 && attempt < maxRetries) {
        const backoffMs = 1500 * 2 ** attempt;
        logger?.warn(`Yahoo! API 429 レート制限。${backoffMs}ms 待機後に再試行します (${attempt + 1}/${maxRetries})`);
        await sleep(backoffMs);
        continue;
      }

      throw new Error(
        `Yahoo!ショッピング API エラー (HTTP ${response.status}): ${bodyText.slice(0, 300)}`
      );
    }
    throw new Error("Yahoo!ショッピング API のリトライ上限に達しました");
  }

  return {
    name: "yahoo",
    isConfigured() {
      return Boolean(config.yahoo?.appId);
    },
    async searchDeals(keywords = config.searchKeywords) {
      if (!config.yahoo?.appId) {
        throw new Error("YAHOO_APP_ID が設定されていません。");
      }

      const targetKeywords = keywords.slice(0, config.maxKeywordsPerRun || 3);
      const results = [];

      for (const keyword of targetKeywords) {
        const url = buildYahooSearchUrl(config, keyword);
        const data = await requestWithRetry(url);
        const hits = Array.isArray(data?.hits) ? data.hits : [];
        for (const hit of hits) {
          const item = normalizeYahooItem(hit, keyword);
          if (item && item.rawId && item.name) {
            results.push(item);
          }
        }
      }

      return results;
    },
  };
}
