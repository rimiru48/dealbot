import { pathToFileURL } from "node:url";
import { loadDotEnv } from "./utils/env.js";
import { createLogger } from "./utils/logger.js";
import { loadConfig } from "./config.js";
import { createDealAdapter } from "./adapters/index.js";
import {
  loadHistory,
  pruneHistory,
  recordPostedItem,
  saveHistory,
} from "./services/history.js";
import { selectDeals } from "./services/selector.js";
import { generatePostThread } from "./services/copywriter.js";
import { ThreadsClient } from "./services/threads.js";

function collectSecrets(config) {
  return [
    config.yahoo?.appId,
    config.yahoo?.affiliateId,
    config.rakuten?.appId,
    config.rakuten?.accessKey,
    config.rakuten?.affiliateId,
    config.gemini?.apiKey,
    config.threads?.accessToken,
  ].filter(Boolean);
}

/**
 * メインパイプライン（テストや verify から注入付きで呼び出し可能）。
 */
export async function runDealBot({
  env = process.env,
  argv = [],
  rootDir = process.cwd(),
  now = new Date(),
  fetchImpl = globalThis.fetch,
  genaiClient = null,
  logger: externalLogger = null,
} = {}) {
  const config = loadConfig(env, argv, rootDir);
  const logger = externalLogger || createLogger(collectSecrets(config));

  logger.info(
    `dealbot 開始 (provider=${config.provider}, dryRun=${config.dryRun}, maxPostsPerRun=${config.limits.maxPostsPerRun}, maxPostsPerDay=${config.limits.maxPostsPerDay})`
  );

  const rawHistory = loadHistory(config.paths.historyFile, config.limits.historyRetentionDays);
  let history = pruneHistory(rawHistory, now, config.limits.historyRetentionDays);

  const adapter = createDealAdapter(config, { fetchImpl, logger });
  logger.info(`商品取得アダプター: ${adapter.name}`);

  const fetchedItems = await adapter.searchDeals(config.searchKeywords);
  logger.info(`取得件数: ${fetchedItems.length} 件`);

  const selection = selectDeals(fetchedItems, { history, config, now });
  logger.info(
    `選定結果: ${selection.selected.length} 件 / 本日(JST)投稿済み=${selection.postedToday} / 本日残り=${selection.remainingToday}`,
    selection.skippedReasons
  );

  if (selection.selected.length === 0) {
    logger.info("投稿対象の商品がないため終了します。");
    return {
      status: "no_deals",
      adapter: adapter.name,
      fetchedCount: fetchedItems.length,
      selectedCount: 0,
      publishedCount: 0,
      previews: [],
    };
  }

  let threadsClient = null;
  if (!config.dryRun) {
    threadsClient = new ThreadsClient(config, { fetchImpl, logger });
    try {
      const limitInfo = await threadsClient.getPublishingLimit();
      const postUsage = limitInfo.quota_usage ?? 0;
      const postTotal = limitInfo.config?.quota_total ?? 250;
      const replyUsage = limitInfo.reply_quota_usage ?? 0;
      const replyTotal = limitInfo.reply_config?.quota_total ?? 1000;
      logger.info(
        `Threads クォータ確認: 投稿 ${postUsage}/${postTotal}, 返信 ${replyUsage}/${replyTotal}`
      );
      if (postUsage >= postTotal || replyUsage >= replyTotal) {
        logger.warn("Threads 24時間投稿上限に達しているため投稿を中断します。");
        return {
          status: "quota_exceeded",
          adapter: adapter.name,
          fetchedCount: fetchedItems.length,
          selectedCount: selection.selected.length,
          publishedCount: 0,
          previews: [],
        };
      }
    } catch (error) {
      logger.warn("Threads クォータ照会に失敗しましたが、投稿処理を継続します。", error);
    }
  }

  const previews = [];
  let publishedCount = 0;

  for (let i = 0; i < selection.selected.length; i += 1) {
    const product = selection.selected[i];
    const copy = await generatePostThread(product, config, { genaiClient, logger });

    const preview = {
      index: i + 1,
      productId: product.id,
      provider: product.provider,
      name: product.name,
      salePrice: product.salePrice,
      originalPrice: product.originalPrice,
      discountRate: product.discountRate,
      freeShipping: product.freeShipping,
      imageUrl: product.imageUrl,
      affiliateUrl: product.affiliateUrl,
      score: product.score,
      copySource: copy.source,
      model: copy.model,
      fallbackReason: copy.fallbackReason,
      parentText: copy.parentText,
      replyText: copy.replyText,
      parentMetrics: copy.parentMetrics,
      replyMetrics: copy.replyMetrics,
      published: false,
      parentPostId: null,
      replyPostId: null,
    };

    if (config.dryRun) {
      logger.raw("");
      logger.raw(`==================== [DRY-RUN #${i + 1}] ====================`);
      logger.raw(`商品ID      : ${product.id} (score=${product.score})`);
      logger.raw(`画像URL     : ${product.imageUrl}`);
      logger.raw(`生成方式    : ${copy.source}${copy.model ? ` (${copy.model})` : ""}${copy.fallbackReason ? ` [fallback=${copy.fallbackReason}]` : ""}`);
      logger.raw(
        `親投稿サイズ: utf8Bytes=${copy.parentMetrics.utf8Bytes}/${copy.parentMetrics.maxBytes}, threadsUnits=${copy.parentMetrics.threadsUnits}/${copy.parentMetrics.maxBytes}, withinLimit=${copy.parentMetrics.withinLimit}`
      );
      logger.raw("--- 親投稿 (IMAGE + text / リンクなし) ---");
      logger.raw(copy.parentText);
      logger.raw(
        `返信サイズ  : utf8Bytes=${copy.replyMetrics.utf8Bytes}/${copy.replyMetrics.maxBytes}, threadsUnits=${copy.replyMetrics.threadsUnits}/${copy.replyMetrics.maxBytes}, withinLimit=${copy.replyMetrics.withinLimit}`
      );
      logger.raw("--- 返信投稿 (TEXT + reply_to_id=<parentPostId>) ---");
      logger.raw(copy.replyText);
      logger.raw("==========================================================");
      previews.push(preview);
      continue;
    }

    const result = await threadsClient.publishDealThread({
      parentText: copy.parentText,
      imageUrl: product.imageUrl,
      altText: `${product.name} ${product.salePrice}円`,
      replyText: copy.replyText,
    });

    preview.published = true;
    preview.parentPostId = result.parentPostId;
    preview.replyPostId = result.replyPostId;
    previews.push(preview);
    publishedCount += 1;

    history = recordPostedItem(history, product, result, now);
    saveHistory(config.paths.historyFile, history);
    logger.info(
      `投稿完了 (${i + 1}/${selection.selected.length}): ${product.id} parent=${result.parentPostId} reply=${result.replyPostId}`
    );
  }

  return {
    status: config.dryRun ? "dry_run_ok" : "published",
    adapter: adapter.name,
    fetchedCount: fetchedItems.length,
    selectedCount: selection.selected.length,
    publishedCount,
    previews,
  };
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  loadDotEnv();
  runDealBot({ argv: process.argv.slice(2) }).catch((error) => {
    console.error(`[FATAL] ${error?.message || error}`);
    process.exitCode = 1;
  });
}
