export const THREADS_MAX_BYTES = 500;

const graphemeSegmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
const emojiRegex = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u200D|\uFE0F|\u20E3/u;
const urlRegex = /(?:https?:\/\/|www\.)[^\s<>"')\]】」』、。]+/gi;

/**
 * 文字列の UTF-8 バイト長を返します。
 */
export function countUtf8Bytes(text = "") {
  return Buffer.byteLength(String(text), "utf8");
}

/**
 * 文字列をグラフェム（見た目の1文字）配列に分割します。
 * サロゲートペア・ZWJ絵文字・結合文字を安全に扱います。
 */
export function splitGraphemes(text = "") {
  return Array.from(graphemeSegmenter.segment(String(text)), (item) => item.segment);
}

/**
 * Meta Threads のカウントルール相当（絵文字は UTF-8 バイト数、通常文字は 1）で長さを算出します。
 */
export function countThreadsUnits(text = "") {
  let units = 0;
  for (const grapheme of splitGraphemes(text)) {
    if (emojiRegex.test(grapheme)) {
      units += countUtf8Bytes(grapheme);
    } else {
      units += 1;
    }
  }
  return units;
}

/**
 * Threads 投稿テキストのバイト数・単位数・文字数をまとめて計測します。
 * 日本語・絵文字のどちらも安全側に収めるため、withinLimit は
 * 「UTF-8 バイト数 <= maxBytes」かつ「Threads 単位数 <= maxBytes」の両方を要求します。
 */
export function measureThreadsText(text = "", maxBytes = THREADS_MAX_BYTES) {
  const str = String(text);
  const utf8Bytes = countUtf8Bytes(str);
  const threadsUnits = countThreadsUnits(str);
  const graphemes = splitGraphemes(str).length;
  const codePoints = Array.from(str).length;

  return {
    utf8Bytes,
    threadsUnits,
    graphemes,
    codePoints,
    maxBytes,
    withinLimit: utf8Bytes <= maxBytes && threadsUnits <= maxBytes,
  };
}

/**
 * グラフェム境界を壊さず、UTF-8 バイト数上限（および Threads 単位数上限）以内に切り詰めます。
 */
export function truncateToUtf8Bytes(text = "", maxBytes = THREADS_MAX_BYTES, suffix = "…") {
  const str = String(text);
  if (maxBytes <= 0) return "";
  if (measureThreadsText(str, maxBytes).withinLimit) return str;

  const safeSuffix = measureThreadsText(suffix, maxBytes).withinLimit ? suffix : "";
  const graphemes = splitGraphemes(str);
  let result = "";

  for (const grapheme of graphemes) {
    const candidate = `${result}${grapheme}${safeSuffix}`;
    if (!measureThreadsText(candidate, maxBytes).withinLimit) {
      break;
    }
    result += grapheme;
  }

  return `${result.trimEnd()}${safeSuffix}`;
}

/**
 * 親投稿のインプレッション低下対策として本文内の URL を完全に除去します。
 */
export function stripUrls(text = "") {
  return String(text)
    .replace(urlRegex, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * 必須の末尾部分（#PR やアフィリエイトリンク）を絶対に削らずに本文だけを切り詰めて
 * Threads の 500 バイト上限に収めます。
 */
export function fitPostWithRequiredSuffix({
  body = "",
  requiredSuffix = "",
  separator = "\n\n",
  maxBytes = THREADS_MAX_BYTES,
}) {
  const cleanBody = String(body).trim();
  const cleanSuffix = String(requiredSuffix).trim();

  if (!cleanSuffix) {
    return truncateToUtf8Bytes(cleanBody, maxBytes);
  }

  const suffixMetrics = measureThreadsText(cleanSuffix, maxBytes);
  if (!suffixMetrics.withinLimit) {
    throw new Error(
      `必須フッター（#PR・リンク等）自体が Threads 上限(${maxBytes}バイト)を超えています: ${suffixMetrics.utf8Bytes} bytes`
    );
  }

  if (!cleanBody) {
    return cleanSuffix;
  }

  const combined = `${cleanBody}${separator}${cleanSuffix}`;
  if (measureThreadsText(combined, maxBytes).withinLimit) {
    return combined;
  }

  const reserveBytes = countUtf8Bytes(`${separator}${cleanSuffix}`);
  const bodyMaxBytes = maxBytes - reserveBytes;
  if (bodyMaxBytes <= 0) {
    return cleanSuffix;
  }

  const trimmedBody = truncateToUtf8Bytes(cleanBody, bodyMaxBytes);
  const candidate = trimmedBody ? `${trimmedBody}${separator}${cleanSuffix}` : cleanSuffix;

  // 念のため再確認し、1バイトでも超過していれば 1 グラフェムずつ削る
  if (measureThreadsText(candidate, maxBytes).withinLimit) {
    return candidate;
  }

  const bodyGraphemes = splitGraphemes(cleanBody);
  while (bodyGraphemes.length > 0) {
    bodyGraphemes.pop();
    const retry = `${bodyGraphemes.join("").trimEnd()}…${separator}${cleanSuffix}`;
    if (measureThreadsText(retry, maxBytes).withinLimit) {
      return retry;
    }
  }

  return cleanSuffix;
}
