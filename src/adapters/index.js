import { createYahooAdapter } from "./yahoo.js";
import { createRakutenAdapter } from "./rakuten.js";
import { createMockAdapter } from "./mock.js";

/**
 * 環境変数と実行オプションに応じて商品取得アダプターを切り替えます。
 * - --mock または DEAL_PROVIDER=mock: モックデータ
 * - --dry-run 時に API キー未設定: 自動でモックデータへフォールバック（検証を止めないため）
 * - 通常: yahoo（デフォルト） / rakuten（予備・20260701版）
 */
export function createDealAdapter(config, deps = {}) {
  const provider = config.provider === "rakuten" ? "rakuten" : config.provider === "mock" ? "mock" : "yahoo";

  if (config.mock || provider === "mock") {
    return createMockAdapter(provider === "rakuten" ? "rakuten" : "yahoo");
  }

  const realAdapter =
    provider === "rakuten"
      ? createRakutenAdapter(config, deps)
      : createYahooAdapter(config, deps);

  if (config.dryRun && !realAdapter.isConfigured()) {
    deps.logger?.info(
      `--dry-run モードで ${realAdapter.name} のAPIキーが未設定のため、モックデータを使用します。`
    );
    return createMockAdapter(provider);
  }

  return realAdapter;
}
