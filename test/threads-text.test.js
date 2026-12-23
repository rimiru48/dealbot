import test from "node:test";
import assert from "node:assert/strict";
import {
  THREADS_MAX_BYTES,
  countThreadsUnits,
  countUtf8Bytes,
  fitPostWithRequiredSuffix,
  measureThreadsText,
  splitGraphemes,
  stripUrls,
  truncateToUtf8Bytes,
} from "../src/utils/threads-text.js";

test("日本語・絵文字の UTF-8 バイト数と Threads 単位数を正しく計測する", () => {
  const sample = "セール速報🔥🎉";
  // "セール速報" (5文字 × 3byte = 15) + "🔥" (4) + "🎉" (4) = 23 bytes
  assert.equal(countUtf8Bytes(sample), 23);
  // Threads単位相当: 通常5文字 + 絵文字2個×4byte = 13
  assert.equal(countThreadsUnits(sample), 13);
  const metrics = measureThreadsText(sample);
  assert.equal(metrics.utf8Bytes, 23);
  assert.equal(metrics.threadsUnits, 13);
  assert.equal(metrics.graphemes, 7);
  assert.equal(metrics.withinLimit, true);
});

test("絵文字大量テキストは UTF-8 500 バイト上限で正しく超過判定される", () => {
  const emojiSpam = "🔥".repeat(126); // 504 bytes
  assert.equal(emojiSpam.length, 252); // UTF-16 length は 500 未満だがバイト超過
  const metrics = measureThreadsText(emojiSpam, THREADS_MAX_BYTES);
  assert.equal(metrics.utf8Bytes, 504);
  assert.equal(metrics.withinLimit, false);
});

test("truncateToUtf8Bytes は ZWJ 絵文字やサロゲートペアを壊さずに切り詰める", () => {
  const text = "お買い得".repeat(30) + "👨‍👩‍👧‍👦🔥✨";
  const truncated = truncateToUtf8Bytes(text, 100);
  const metrics = measureThreadsText(truncated, 100);
  assert.equal(metrics.withinLimit, true);
  assert.ok(!truncated.includes("\uFFFD"));
  // グラフェム列が壊れていないこと
  assert.ok(splitGraphemes(truncated).every((g) => g.length > 0));
});

test("stripUrls は本文内の URL を完全に削除する", () => {
  const input = "おすすめ！ https://store.shopping.yahoo.co.jp/shop/item.html 詳細はこちら www.example.com\n\nぜひチェック";
  const output = stripUrls(input);
  assert.ok(!/https?:\/\//i.test(output));
  assert.ok(!/www\./i.test(output));
  assert.ok(output.includes("おすすめ！"));
  assert.ok(output.includes("ぜひチェック"));
});

test("fitPostWithRequiredSuffix は必須のリンクと #PR を絶対に削らない", () => {
  const suffix = "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=12345&pid=67890&vc_url=https%3A%2F%2Fstore.shopping.yahoo.co.jp%2Fdemo%2Fitem.html\n#PR";
  const longBody = "🔥超お得なタイムセール開催中！今だけ送料無料＆ポイント還元もたっぷり。".repeat(20);
  const result = fitPostWithRequiredSuffix({
    body: longBody,
    requiredSuffix: suffix,
    maxBytes: THREADS_MAX_BYTES,
  });
  const metrics = measureThreadsText(result, THREADS_MAX_BYTES);
  assert.equal(metrics.withinLimit, true);
  assert.ok(result.endsWith(suffix));
});
