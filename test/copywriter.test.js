import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { generatePostThread } from "../src/services/copywriter.js";

const sampleProduct = {
  id: "yahoo:item-1",
  rawId: "item-1",
  provider: "yahoo",
  name: "ワイヤレスイヤホン ノイズキャンセリング Bluetooth 5.4",
  catchCopy: "通勤にも便利な軽量モデル",
  salePrice: 4980,
  originalPrice: 7980,
  discountAmount: 3000,
  discountRate: 38,
  pointAmount: 450,
  inStock: true,
  freeShipping: true,
  imageUrl: "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=600&q=80",
  affiliateUrl:
    "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1234&pid=5678&vc_url=https%3A%2F%2Fstore.shopping.yahoo.co.jp%2Fdemo%2Fitem-1.html",
  shopName: "デモストア",
  shopId: "demo",
  reviewRate: 4.6,
  reviewCount: 300,
};

test("Gemini Interactions API 経由で store: false / gemini-4-hydrogen を呼び、親URLを除去し #PR を付与する", async () => {
  let capturedParams = null;
  const mockClient = {
    interactions: {
      create: async (params) => {
        capturedParams = params;
        return {
          output_text:
            "今だけのセール特価！軽くて使いやすいワイヤレスイヤホンがお得🎧 詳細 https://spam.example.com/remove-me 返信欄をチェック👇",
        };
      },
    },
  };

  const config = loadConfig({ GEMINI_API_KEY: "dummy-key" });
  const result = await generatePostThread(sampleProduct, config, { genaiClient: mockClient });

  assert.equal(capturedParams.model, "gemini-4-hydrogen");
  assert.equal(capturedParams.store, false);
  assert.equal(result.source, "gemini");
  assert.ok(!/https?:\/\//i.test(result.parentText)); // 親投稿リンクなし
  assert.ok(result.parentText.includes("#PR")); // ステマ規制対応
  assert.ok(result.replyText.includes("#PR"));
  assert.ok(result.replyText.includes(sampleProduct.affiliateUrl));
  assert.equal(result.parentMetrics.withinLimit, true);
  assert.equal(result.replyMetrics.withinLimit, true);
});

test("Gemini API キー未設定時はテンプレートフォールバックへ切り替わる", async () => {
  const config = loadConfig({ GEMINI_API_KEY: "" });
  const result = await generatePostThread(sampleProduct, config);

  assert.equal(result.source, "fallback");
  assert.equal(result.fallbackReason, "missing_api_key");
  assert.ok(!/https?:\/\//i.test(result.parentText));
  assert.ok(result.parentText.includes("#PR"));
  assert.ok(result.replyText.includes(sampleProduct.affiliateUrl));
  assert.ok(result.replyText.includes("#PR"));
});

test("Gemini API エラー時も落ちずにテンプレートフォールバックで継続する", async () => {
  const failingClient = {
    interactions: {
      create: async () => {
        throw new Error("429 quota exceeded");
      },
    },
  };
  const config = loadConfig({ GEMINI_API_KEY: "dummy-key" });
  const result = await generatePostThread(sampleProduct, config, { genaiClient: failingClient });

  assert.equal(result.source, "fallback");
  assert.ok(result.fallbackReason.includes("429"));
  assert.ok(result.parentText.includes("#PR"));
  assert.equal(result.parentMetrics.withinLimit, true);
  assert.equal(result.replyMetrics.withinLimit, true);
});
