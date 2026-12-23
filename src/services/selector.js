import { countPostedTodayJst, isRecentlyPosted } from "./history.js";

function isValidHttpsImageUrl(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidHttpUrl(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * セール商品の魅力度スコアを算出します。
 * 割引率・送料無料・レビュー評価＆件数・ポイント還元・アフィリエイト料率を加味。
 */
export function scoreDeal(product) {
  let score = 0;

  score += Math.min(Number(product.discountRate || 0), 70) * 1.6;
  if (product.freeShipping) score += 18;

  const rate = Number(product.reviewRate || 0);
  const count = Number(product.reviewCount || 0);
  if (rate >= 4.0) {
    score += (rate - 3.5) * 15;
  }
  score += Math.min(Math.log10(count + 1) * 8, 24);

  if (product.salePrice > 0 && product.pointAmount > 0) {
    const pointRatio = (product.pointAmount / product.salePrice) * 100;
    score += Math.min(pointRatio * 1.5, 18);
  }

  score += Math.min(Number(product.affiliateRate || 0) * 1.2, 10);

  return Math.round(score * 100) / 100;
}

/**
 * 候補商品リストから安全条件と重複除外・日次上限を適用して投稿対象を選出します。
 */
export function selectDeals(products = [], { history, config, now = new Date() }) {
  const limits = config.limits || {};
  const retentionDays = limits.historyRetentionDays ?? 30;
  const maxPostsPerDay = limits.maxPostsPerDay ?? 8;
  const maxPostsPerRun = limits.maxPostsPerRun ?? 2;
  const minDiscountRate = limits.minDiscountRate ?? 15;
  const minPrice = limits.minPrice ?? 500;
  const maxPrice = limits.maxPrice ?? 100000;

  const postedToday = countPostedTodayJst(history, now);
  const remainingToday = Math.max(0, maxPostsPerDay - postedToday);
  const targetCount = Math.min(maxPostsPerRun, remainingToday);

  if (targetCount === 0) {
    return {
      selected: [],
      postedToday,
      remainingToday: 0,
      targetCount: 0,
      skippedReasons: { dailyLimitReached: 1 },
    };
  }

  const seenIds = new Set();
  const skippedReasons = {};
  const incSkip = (reason) => {
    skippedReasons[reason] = (skippedReasons[reason] || 0) + 1;
  };

  const candidates = [];

  for (const product of products) {
    if (!product || !product.id || seenIds.has(product.id)) {
      incSkip("duplicateInBatch");
      continue;
    }
    seenIds.add(product.id);

    if (!product.inStock) {
      incSkip("outOfStock");
      continue;
    }
    if (!isValidHttpsImageUrl(product.imageUrl)) {
      incSkip("invalidImageUrl");
      continue;
    }
    if (!isValidHttpUrl(product.affiliateUrl)) {
      incSkip("invalidAffiliateUrl");
      continue;
    }
    if (product.salePrice < minPrice || product.salePrice > maxPrice) {
      incSkip("priceOutOfRange");
      continue;
    }
    // Yahooは価格ラベルで割引率を厳密判定、楽天はタイトル抽出のため割引情報がある場合のみ閾値チェック
    const hasDiscountThresholdCheck =
      product.provider === "yahoo" || Number(product.discountRate || 0) > 0;
    if (hasDiscountThresholdCheck && Number(product.discountRate || 0) < minDiscountRate) {
      incSkip("discountTooLow");
      continue;
    }
    if (isRecentlyPosted(history, product, now, retentionDays)) {
      incSkip("recentlyPosted");
      continue;
    }

    candidates.push({
      ...product,
      score: scoreDeal(product),
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  // 同一ストアの連続投稿を避けるための優先選出
  const selected = [];
  const usedShops = new Set();

  for (const item of candidates) {
    if (selected.length >= targetCount) break;
    const shopKey = item.shopId || item.shopName || "";
    if (shopKey && usedShops.has(shopKey)) continue;
    selected.push(item);
    if (shopKey) usedShops.add(shopKey);
  }

  // 異なるストアが足りない場合のみ残候補から補完
  if (selected.length < targetCount) {
    const selectedIds = new Set(selected.map((item) => item.id));
    for (const item of candidates) {
      if (selected.length >= targetCount) break;
      if (selectedIds.has(item.id)) continue;
      selected.push(item);
    }
  }

  return {
    selected,
    postedToday,
    remainingToday,
    targetCount,
    skippedReasons,
  };
}
