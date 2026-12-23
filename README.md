# dealbot — Threads × Yahoo!ショッピング（＋楽天API切替対応）セール速報自動アフィリエイトBot

完全 **0円**（サーバー代・API代すべて無料枠）で動く、2026年最新仕様対応の Threads 自動アフィリエイトBot です。

- **実行基盤**: Node.js 22 (ESM) + GitHub Actions（cron 定期実行＋手動実行 `workflow_dispatch`）
- **商品取得（切替式アダプター）**:
  - デフォルト: **Yahoo!ショッピング 商品検索API v3**（`is_discounted=true` / `image_size=600` / `affiliate_type=vc`）
  - 予備: **楽天ウェブサービス 新API `20260701` 版**（`accessKey` ヘッダー認証 / 1秒1リクエスト以下厳守）
- **投稿文生成**: **Gemini Interactions API**（`@google/genai`, `gemini-4-hydrogen`, `store: false`）＋ 未設定/エラー時の安全テンプレートフォールバック
- **自動投稿先**: **Meta Threads API v1.0**（2段階コンテナ投稿 → ステータス確認 → 公開、ツリー形式、UTF-8 500 バイト検証、`#PR` 自動付与）
- **長期トークン自動延長**: `GET /refresh_access_token?grant_type=th_refresh_token` を週次実行し、最終更新日時を `data/token-meta.json` に記録（トークン本体は保存しません）
- **重複防止＆安全ペース**: `data/posted-history.json` で過去30日以内の商品IDを自動除外、デフォルト **1回最大2件 × 1日4回cron（最大8件/日）**

> [!IMPORTANT]
> 本番運用の初期設定手順は **[SETUP_GUIDE.md](./SETUP_GUIDE.md)** をご覧ください。Meta for Developers でのアプリ作成〜60日トークン取得〜Yahoo!/NAINS設定〜GitHub Secrets登録〜楽天API切替まで初心者向けに解説しています。

## コスト内訳（すべて0円）

| サービス | 料金 | 用途 |
|---|---|---|
| GitHub Actions (Public リポジトリ) | ¥0（無制限） | 定期実行・手動実行・CI検証 |
| Yahoo!ショッピング 商品検索API v3 | ¥0（1req/秒以下） | セール商品取得・600px HTTPS画像・アフィリエイトURL生成 |
| 楽天ウェブサービス 新API (`20260701`) | ¥0（1req/秒以下） | 予備商品ソース（管理画面再開後に環境変数で切替） |
| Gemini Interactions API (`gemini-4-hydrogen`) | ¥0（無料枠） | 自然な日本語セール紹介文生成（`store: false`） |
| Meta Threads API (`v1.0`) | ¥0（自分用はApp Review不要） | 親投稿（画像＋紹介文）＋返信投稿（リンク＋`#PR`） |

## クイックスタート（ローカル検証）

```bash
npm install
npm run verify
```

モックデータを使って投稿プレビューだけを確認する場合（APIキー不要）：

```bash
npm run dry-run
npm run dry-run:rakuten
npm run refresh-token:dry-run
```

## 主なnpmスクリプト

| コマンド | 内容 |
|---|---|
| `npm start` | 本番実行（環境変数・APIキーを使用して Threads へ投稿） |
| `npm run dry-run` | Yahoo!モードで全フローを確認（未設定時は自動モック、投稿・履歴保存なし） |
| `npm run dry-run:rakuten` | 楽天API `20260701` モードで `--dry-run` 確認 |
| `npm run refresh-token` | Threads 60日長期トークンを延長し `data/token-meta.json` を更新 |
| `npm run refresh-token:dry-run` | トークン延長のドライラン確認 |
| `npm test` | `node --test` で全ユニットテストを実行 |
| `npm run verify` | 環境・設定・ワークフロー・ユニットテスト・全dry-runを一括検証 |

## ディレクトリ構成

```text
dealbot/
├── .github/workflows/
│   ├── post-deals.yml             # 1日4回の定期投稿＆手動実行
│   ├── refresh-threads-token.yml  # 週次の60日トークン自動延長
│   └── ci.yml                     # push/PR時の自動検証
├── data/
│   ├── posted-history.json        # 過去30日分の投稿済み商品ID履歴
│   └── token-meta.json            # トークン最終更新日時・期限メタデータ（秘密情報なし）
├── scripts/
│   ├── refresh-threads-token.mjs  # 長期トークン更新CLI
│   └── verify.mjs                 # 一括検証スクリプト
├── src/
│   ├── adapters/                  # yahoo / rakuten (20260701) / mock 切替アダプター
│   ├── services/                  # history / selector / copywriter / threads / token-refresh
│   ├── utils/                     # env / logger / rate-limiter / threads-text (UTF-8 500byte)
│   ├── config.js                  # 環境変数・CLI設定ローダー
│   └── index.js                   # メインエントリポイント
├── test/                          # node:test ユニットテスト群
├── .env.example                   # 環境変数テンプレート
└── SETUP_GUIDE.md                 # 初心者向け完全セットアップ手順書
```

## 注意事項

- 本リポジトリを **Public** で運用する場合、APIキーやアクセストークンは絶対にコードや `.env` にコミットせず、必ず **GitHub Secrets** に登録してください。
- 日本の景品表示法（ステルスマーケティング規制）に対応するため、本Botは親投稿・返信投稿ともに `#PR` 表記を自動付与します。
- 各モール・ASPの利用規約（アフィリエイトリンクの掲載ルール、クレジット表示、レート制限）を守って運用してください。
