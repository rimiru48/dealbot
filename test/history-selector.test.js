import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import {
  countPostedTodayJst,
  createEmptyHistory,
  isRecentlyPosted,
  pruneHistory,
  recordPostedItem,
} from "../src/services/history.js";
import { selectDeals } from "../src/services/selector.js";

function makeProduct(overrides = {}) {
  return {
    id: "yahoo:p1",
    rawId: "p1",
    provider: "yahoo",
    name: "テスト商品",
    salePrice: 3000,
    originalPrice: 5000,
    discountAmount: 2000,
    discountRate: 40,
    pointAmount: 300,
    inStock: true,
    freeShipping: true,
    imageUrl: "https://example.com/item.jpg",
    affiliateUrl: "https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1&pid=2&vc_url=https%3A%2F%2Fexample.com",
    shopId: "shop1",
    shopName: "ストア1",
    reviewRate: 4.5,
    reviewCount: 100,
    ...overrides,
  };
}

test("30日以内の重複商品のみ除外し、31日以上前の履歴は自動削除する", () => {
  const now = new Date("2026-12-23T05:00:00.000Z");
  let history = createEmptyHistory(30);
  history = recordPostedItem(
    history,
    makeProduct({ id: "yahoo:recent", rawId: "recent" }),
    { parentPostId: "1" },
    new Date("2026-12-10T05:00:00.000Z")
  );
  history.items.push({
    id: "yahoo:old",
    rawId: "old",
    provider: "yahoo",
    postedAt: "2026-11-20T05:00:00.000Z", // 33日前
  });

  const pruned = pruneHistory(history, now, 30);
  assert.equal(pruned.items.length, 1);
  assert.equal(pruned.items[0].id, "yahoo:recent");
  assert.equal(isRecentlyPosted(pruned, makeProduct({ id: "yahoo:recent", rawId: "recent" }), now, 30), true);
  assert.equal(isRecentlyPosted(pruned, makeProduct({ id: "yahoo:old", rawId: "old" }), now, 30), false);
});

test("selectDeals は在庫切れ・非HTTPS画像・重複・JST日次上限を正しく制御する", () => {
  const now = new Date("2026-12-23T03:00:00.000Z"); // JST 12:00
  const config = loadConfig({
    MAX_POSTS_PER_RUN: "2",
    MAX_POSTS_PER_DAY: "3",
    MIN_DISCOUNT_RATE: "20",
  });

  let history = createEmptyHistory(30);
  history = recordPostedItem(
    history,
    makeProduct({ id: "yahoo:already-today-1", rawId: "already-today-1" }),
    {},
    new Date("2026-12-23T01:00:00.000Z") // JST 10:00
  );
  history = recordPostedItem(
    history,
    makeProduct({ id: "yahoo:already-today-2", rawId: "already-today-2" }),
    {},
    new Date("2026-12-22T22:00:00.000Z") // JST 2026-12-23 07:00
  );

  assert.equal(countPostedTodayJst(history, now), 2);

  const products = [
    makeProduct({ id: "yahoo:out", rawId: "out", inStock: false, discountRate: 60 }),
    makeProduct({ id: "yahoo:http-img", rawId: "http-img", imageUrl: "http://example.com/a.jpg" }),
    makeProduct({ id: "yahoo:low-disc", rawId: "low-disc", discountRate: 5 }),
    makeProduct({ id: "yahoo:already-today-1", rawId: "already-today-1" }),
    makeProduct({ id: "yahoo:winner", rawId: "winner", discountRate: 45, shopId: "shop-a" }),
    makeProduct({ id: "yahoo:runner-up", rawId: "runner-up", discountRate: 30, shopId: "shop-b" }),
  ];

  const selection = selectDeals(products, { history, config, now });
  assert.equal(selection.remainingToday, 1);
  assert.equal(selection.selected.length, 1);
  assert.equal(selection.selected[0].id, "yahoo:winner");
});
