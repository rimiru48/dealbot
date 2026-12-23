import { GoogleGenAI } from "@google/genai";
import {
  THREADS_MAX_BYTES,
  fitPostWithRequiredSuffix,
  measureThreadsText,
  stripUrls,
  truncateToUtf8Bytes,
} from "../utils/threads-text.js";

const yenFormatter = new Intl.NumberFormat("ja-JP");

export function formatYen(amount) {
  return `¥${yenFormatter.format(Math.round(Number(amount) || 0))}`;
}

function getProviderLabel(provider) {
  if (provider === "rakuten") return "楽天市場";
  return "Yahoo!ショッピング";
}

function cleanProductTitle(name = "", maxBytes = 120) {
  const compact = String(name).replace(/\s+/g, " ").trim();
  return truncateToUtf8Bytes(compact, maxBytes);
}

/**
 * Gemini 応答オブジェクト（Interaction）からテキストを安全に取り出します。
 */
export function extractInteractionText(interaction) {
  if (!interaction) return "";
  if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const chunks = [];
  for (const step of steps) {
    if (step?.type !== "model_output") continue;
    const contents = Array.isArray(step.content) ? step.content : [];
    for (const part of contents) {
      if (part?.type === "text" && typeof part.text === "string" && part.text.trim()) {
        chunks.push(part.text.trim());
      }
    }
  }
  return chunks.join("\n").trim();
}

/**
 * APIキー未設定・エラー時用の安全なテンプレート紹介文（URLなし）。
 */
export function buildFallbackParentPost(product) {
  const title = cleanProductTitle(product.name, 130);
  const priceLine =
    product.originalPrice && product.originalPrice > product.salePrice
      ? `${formatYen(product.originalPrice)} → ${formatYen(product.salePrice)}（${product.discountRate}%OFF）`
      : `セール価格 ${formatYen(product.salePrice)}`;

  const badges = [];
  if (product.freeShipping) badges.push("送料無料");
  if (product.pointAmount > 0) badges.push(`ポイント+${yenFormatter.format(product.pointAmount)}相当`);
  if (product.reviewRate > 0 && product.reviewCount > 0) {
    badges.push(`★${product.reviewRate.toFixed(1)}（${product.reviewCount}件）`);
  }

  const lines = [
    "【本日の注目セール】",
    title,
    "",
    priceLine,
  ];

  if (badges.length > 0) {
    lines.push(badges.join(" / "));
  }
  if (product.catchCopy) {
    lines.push("");
    lines.push(truncateToUtf8Bytes(product.catchCopy, 90));
  }
  lines.push("");
  lines.push("商品リンクは返信欄にまとめています👇");

  return lines.join("\n");
}

/**
 * 返信投稿（アフィリエイトリンク + #PR + 価格/割引要点）を生成します。
 * #PR とアフィリエイトURLは絶対に削られません。
 */
export function buildReplyPost(product, maxBytes = THREADS_MAX_BYTES) {
  const providerLabel = getProviderLabel(product.provider);
  const summaryLines = [`🛒 ${providerLabel}で見る`];

  if (product.originalPrice && product.originalPrice > product.salePrice) {
    summaryLines.push(
      `価格: ${formatYen(product.originalPrice)} → ${formatYen(product.salePrice)}（${product.discountRate}%OFF・${formatYen(
        product.discountAmount
      )}引き）`
    );
  } else {
    summaryLines.push(`価格: ${formatYen(product.salePrice)}`);
  }

  const extras = [];
  if (product.freeShipping) extras.push("送料無料");
  if (product.pointAmount > 0) {
    extras.push(`ポイント+${yenFormatter.format(product.pointAmount)}相当`);
  }
  if (product.reviewRate > 0 && product.reviewCount > 0) {
    extras.push(`★${product.reviewRate.toFixed(1)}(${product.reviewCount})`);
  }
  if (extras.length > 0) {
    summaryLines.push(extras.join(" / "));
  }
  summaryLines.push("※価格・在庫・ポイントは変動する場合があります");

  const requiredSuffix = `${product.affiliateUrl}\n#PR`;

  return fitPostWithRequiredSuffix({
    body: summaryLines.join("\n"),
    requiredSuffix,
    separator: "\n\n",
    maxBytes,
  });
}

function buildGeminiPrompt(product) {
  const info = [
    `ショップ区分: ${getProviderLabel(product.provider)}`,
    `商品名: ${product.name}`,
    `セール価格: ${formatYen(product.salePrice)}`,
  ];
  if (product.originalPrice && product.originalPrice > product.salePrice) {
    info.push(
      `通常価格: ${formatYen(product.originalPrice)}（${product.discountRate}%OFF / ${formatYen(
        product.discountAmount
      )}引き）`
    );
  }
  if (product.freeShipping) info.push("送料: 送料無料");
  if (product.pointAmount > 0) info.push(`ポイント目安: +${product.pointAmount}ポイント相当`);
  if (product.reviewRate > 0 && product.reviewCount > 0) {
    info.push(`レビュー: ★${product.reviewRate.toFixed(1)}（${product.reviewCount}件）`);
  }
  if (product.catchCopy) info.push(`キャッチコピー: ${product.catchCopy}`);
  if (product.shopName) info.push(`ストア: ${product.shopName}`);

  return [
    "以下のセール商品を Threads で自然に紹介する日本語の親投稿本文を作成してください。",
    "",
    "【厳守ルール】",
    "- URL やリンクは絶対に書かない（リンクは返信欄に載せます）",
    "- 誇大表現（「絶対買うべき」「最安値確定」など）は避け、事実ベースで親しみやすく書く",
    "- 最後に「商品リンクは返信欄に載せています👇」のような短い誘導を1文入れる",
    "- #PR はシステムが末尾に自動付与するため、本文中で重複しなくてもよい",
    "- 全体で120〜180文字程度の簡潔な文章にする（絵文字は2〜3個まで）",
    "- 前置きや説明は不要。投稿本文のみ出力する",
    "",
    "【商品情報】",
    ...info,
  ].join("\n");
}

/**
 * Gemini Interactions API（store: false）を使って自然な日本語のセール紹介文を生成し、
 * エラー・未設定時はテンプレートフォールバックへ切り替えます。
 */
export async function generatePostThread(
  product,
  config,
  { genaiClient = null, logger = null } = {}
) {
  const maxBytes = config.threads?.maxBytes ?? THREADS_MAX_BYTES;
  const includePrInParent = config.threads?.includePrInParent !== false;
  const model = config.gemini?.model || "gemini-4-hydrogen";

  let rawParentText = "";
  let source = "fallback";
  let fallbackReason = null;

  const canUseAi = !config.noAi && Boolean(genaiClient || config.gemini?.apiKey);

  if (canUseAi) {
    try {
      const ai = genaiClient || new GoogleGenAI({ apiKey: config.gemini.apiKey });
      const interaction = await ai.interactions.create({
        model,
        input: buildGeminiPrompt(product),
        system_instruction:
          "あなたは日本のSNSユーザー向けに、誠実で読みやすいセール速報を書く編集者です。",
        store: false,
        generation_config: {
          max_output_tokens: config.gemini?.maxOutputTokens || 350,
        },
      });
      const generated = extractInteractionText(interaction);
      if (generated) {
        rawParentText = generated;
        source = "gemini";
      } else {
        fallbackReason = "empty_response";
        logger?.warn("Gemini 応答が空のためテンプレートフォールバックを使用します。");
      }
    } catch (error) {
      fallbackReason = error?.message || "gemini_error";
      logger?.warn("Gemini Interactions API 呼び出しに失敗したためフォールバックします。", error);
    }
  } else {
    fallbackReason = config.noAi ? "disabled_by_flag" : "missing_api_key";
  }

  if (!rawParentText) {
    rawParentText = buildFallbackParentPost(product);
  }

  // 親投稿から URL を完全除去し、#PR を確実に付与（重复除去）
  let cleanedParent = stripUrls(rawParentText);
  if (includePrInParent) {
    cleanedParent = cleanedParent.replace(/(?:^|\s)#PR\b/gi, " ").trim();
    cleanedParent = fitPostWithRequiredSuffix({
      body: cleanedParent,
      requiredSuffix: "#PR",
      separator: "\n\n",
      maxBytes,
    });
  } else {
    cleanedParent = truncateToUtf8Bytes(cleanedParent, maxBytes);
  }

  const replyText = buildReplyPost(product, maxBytes);
  const parentMetrics = measureThreadsText(cleanedParent, maxBytes);
  const replyMetrics = measureThreadsText(replyText, maxBytes);

  if (!parentMetrics.withinLimit) {
    throw new Error(`親投稿が Threads バイト上限を超過しています: ${parentMetrics.utf8Bytes} bytes`);
  }
  if (!replyMetrics.withinLimit) {
    throw new Error(`返信投稿が Threads バイト上限を超過しています: ${replyMetrics.utf8Bytes} bytes`);
  }

  return {
    parentText: cleanedParent,
    replyText,
    parentMetrics,
    replyMetrics,
    source,
    model: source === "gemini" ? model : null,
    fallbackReason,
  };
}
