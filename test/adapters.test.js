import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import {
  buildYahooSearchUrl,
  normalizeYahooAffiliateId,
  normalizeYahooItem,
} from "../src/adapters/yahoo.js";
import {
  RAKUTEN_ITEM_SEARCH_ENDPOINT,
  buildRakutenRequest,
  createRakutenAdapter,
  normalizeRakutenImageUrl,
  normalizeRakutenItem,
} from "../src/adapters/rakuten.js";

test("normalizeYahooAffiliateId は二重エンコードを防ぎ vc_url= を補完する", () => {
  const encoded = encodeURIComponent(
    "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1111&pid=2222"
  );
  const normalized = normalizeYahooAffiliateId(encoded);
  assert.equal(
    normalized,
    "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1111&pid=2222&vc_url="
  );

  const fromSidPid = normalizeYahooAffiliateId("", "1111", "2222");
  assert.equal(
    fromSidPid,
    "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1111&pid=2222&vc_url="
  );
});

test("buildYahooSearchUrl は is_discounted/image_size=600/affiliate_type=vc を付与する", () => {
  const config = loadConfig({
    YAHOO_APP_ID: "test-yahoo-app-id",
    YAHOO_AFFILIATE_ID: encodeURIComponent(
      "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=111&pid=222&vc_url="
    ),
  });
  const url = new URL(buildYahooSearchUrl(config, "ワイヤレスイヤホン"));
  assert.equal(url.origin + url.pathname, "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch");
  assert.equal(url.searchParams.get("is_discounted"), "true");
  assert.equal(url.searchParams.get("in_stock"), "true");
  assert.equal(url.searchParams.get("image_size"), "600");
  assert.equal(url.searchParams.get("affiliate_type"), "vc");
  assert.equal(
    url.searchParams.get("affiliate_id"),
    "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=111&pid=222&vc_url="
  );
});

test("normalizeYahooItem は価格ラベル・期間限定PayPayポイント・600px画像を正規化する", () => {
  const item = normalizeYahooItem(
    {
      code: "shop_item01",
      name: "テスト商品",
      headLine: "今だけ特価",
      inStock: true,
      url: "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1&pid=2&vc_url=https%3A%2F%2Fexample.com",
      price: 5000,
      priceLabel: {
        defaultPrice: 8000,
        discountedPrice: 5000,
        periodEnd: 1798729199,
      },
      point: {
        amount: 0,
        lyLimitedBonusAmount: 450,
      },
      exImage: { url: "https://item-shopping.c.yimg.jp/i/n/test_600" },
      shipping: { code: 2, name: "送料無料" },
      seller: { sellerId: "shop", name: "公式ストア" },
      review: { rate: 4.7, count: 120 },
    },
    "イヤホン"
  );

  assert.equal(item.id, "yahoo:shop_item01");
  assert.equal(item.discountAmount, 3000);
  assert.equal(item.discountRate, 38);
  assert.equal(item.pointAmount, 450);
  assert.equal(item.freeShipping, true);
  assert.equal(item.imageUrl, "https://item-shopping.c.yimg.jp/i/n/test_600");
  assert.ok(item.saleEndAt);
});

test("buildRakutenRequest は 20260701 エンドポイントと accessKey ヘッダー（Bearer不使用）を使う", () => {
  const config = loadConfig({
    DEAL_PROVIDER: "rakuten",
    RAKUTEN_APP_ID: "uuid-app-id",
    RAKUTEN_ACCESS_KEY: "secret-access-key",
    RAKUTEN_AFFILIATE_ID: "rakuten-aff-id",
    RAKUTEN_ORIGIN: "https://example.github.io",
  });
  const req = buildRakutenRequest(config, "コーヒー");
  const parsed = new URL(req.url);

  assert.equal(parsed.origin + parsed.pathname, RAKUTEN_ITEM_SEARCH_ENDPOINT);
  assert.equal(parsed.searchParams.get("applicationId"), "uuid-app-id");
  assert.equal(parsed.searchParams.get("accessKey"), null); // クエリではなくヘッダー
  assert.equal(parsed.searchParams.get("affiliateId"), "rakuten-aff-id");
  assert.equal(parsed.searchParams.get("formatVersion"), "2");
  assert.equal(parsed.searchParams.get("postageFlag"), "1");
  assert.equal(req.headers.accessKey, "secret-access-key");
  assert.equal(req.headers.Authorization, undefined);
  assert.equal(req.headers.Origin, "https://example.github.io");
});

test("normalizeRakutenImageUrl と normalizeRakutenItem は formatVersion=2 を正しく変換する", () => {
  assert.equal(
    normalizeRakutenImageUrl("http://thumbnail.image.rakuten.co.jp/@0_mall/shop/img.jpg?_ex=128x128"),
    "https://thumbnail.image.rakuten.co.jp/@0_mall/shop/img.jpg?_ex=600x600"
  );

  const item = normalizeRakutenItem({
    itemCode: "shop:abc-1",
    itemName: "【30%OFF】電気ケトル 温度調節",
    catchcopy: "送料無料キャンペーン",
    itemPrice: 7000,
    pointRate: 10,
    availability: 1,
    postageFlag: 0, // レスポンス 0 = 送料無料
    mediumImageUrls: ["https://thumbnail.image.rakuten.co.jp/@0_mall/shop/a.jpg?_ex=128x128"],
    affiliateUrl: "https://hb.afl.rakuten.co.jp/ichiba/xxx/",
    shopCode: "shop",
    shopName: "デモショップ",
    reviewAverage: 4.5,
    reviewCount: 200,
  });

  assert.equal(item.id, "rakuten:shop:abc-1");
  assert.equal(item.discountRate, 30);
  assert.equal(item.freeShipping, true);
  assert.equal(item.pointAmount, 700);
  assert.equal(item.imageUrl, "https://thumbnail.image.rakuten.co.jp/@0_mall/shop/a.jpg?_ex=600x600");
});

test("createRakutenAdapter は 1秒1リクエスト以下のレート制限を厳守し 429 を再試行する", async () => {
  const sleepCalls = [];
  let fakeNow = 10000;
  let callCount = 0;

  const config = loadConfig({
    DEAL_PROVIDER: "rakuten",
    RAKUTEN_APP_ID: "app-id",
    RAKUTEN_ACCESS_KEY: "acc-key",
    RAKUTEN_MIN_INTERVAL_MS: "500", // 下限1050ms未満を指定しても強制補正されること
    MAX_KEYWORDS_PER_RUN: "2",
  });

  const adapter = createRakutenAdapter(config, {
    now: () => fakeNow,
    sleep: async (ms) => {
      sleepCalls.push(ms);
      fakeNow += ms;
    },
    fetchImpl: async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: "too_many_requests" }), { status: 429 });
      }
      return new Response(JSON.stringify({ Items: [] }), { status: 200 });
    },
  });

  assert.equal(adapter.minIntervalMs, 1050);
  await adapter.searchDeals(["キーワード1", "キーワード2"]);
  assert.equal(callCount, 3); // 429 + retry OK + 2nd keyword OK
  assert.ok(sleepCalls.some((ms) => ms >= 1050));
});
