# dealbot 完全セットアップガイド（初心者向け・2026年最新版）

このガイドでは、サーバー代・API代 **完全0円** で「Threads × Yahoo!ショッピング（＋楽天API切替対応）セール速報自動アフィリエイトBot」を動かし始めるまでの全手順を、画面の流れに沿ってわかりやすく解説します。

---

## 全体の流れ（所要時間: 約20〜30分）

1. **Meta for Developers** で Threads アプリを作成し、テスター招待・承認を完了する
2. **60日長期アクセストークン** を取得する
3. **Yahoo!デベロッパーネットワーク** でアプリケーションID（Client ID）を取得する
4. **NAINS AFFILIATE（旧バリューコマース）** で Yahoo!ショッピング用アフィリエイトIDを作成する
5. （任意・推奨）**Google AI Studio** で無料の Gemini API キーを取得する
6. **GitHub Secrets / Variables** にキーを登録する（トークン自動更新用の PAT も含む）
7. **GitHub Actions の手動実行（`dry_run=true` → `false`）** で動作確認する
8. （将来・任意）楽天ウェブサービス管理画面の再開後、**楽天新API（`20260701`版）** へ切り替える

---

## 1. Meta for Developers で Threads アプリ作成 → テスター承認

自分自身の Threads アカウントだけで使う場合、**App Review（アプリ審査）は不要** です。

> 2026年現在、Threads API は Instagram アカウントの紐付けなしでも利用できます。

### 1-1. アプリを作成する
1. [Meta for Developers](https://developers.facebook.com/) にログインし、**「マイアプリ」→「アプリを作成」** をクリックします。
2. ユースケース（Use Case）選択画面で **「Threads API にアクセス（Access the Threads API）」** を選択します。
3. アプリ名（例: `my-dealbot`）や連絡先メールアドレスを入力して作成します。

### 1-2. 権限（Permissions）とリダイレクトURIを設定する
1. 左メニューの **「ユースケース」→「Threads API にアクセス」→「カスタマイズ」** を開きます。
2. 以下の権限を追加します（`threads_basic` は必須、投稿には `threads_content_publish` が必須です）：
   - `threads_basic`
   - `threads_content_publish`
3. 「設定」タブで以下を確認・入力します：
   - **Threads アプリID** と **Threads app secret** をメモしておきます（※通常の Meta アプリID とは別表示のことがあります）。
   - **有効なOAuthリダイレクトURI** に、`https://oauth.pstmn.io/v1/callback` またはご自身の管理する HTTPS URL（例: `https://example.com/callback`）を追加して保存します。

### 1-3. Threads テスターを招待・承認する（超重要）
1. 左メニューの **「アプリ役割」→「役割」** を開きます。
2. **「Threadsテスター」** の欄で **「ユーザーを追加」** を押し、Botで投稿したい自分の **Threads ユーザー名** を入力して招待します。
3. 招待された Threads アカウントで **Threads アプリ（または Web 版）** にログインします。
4. **「設定」→「アカウント」→「ウェブサイトのアクセス許可」→「招待」** を開き、先ほどのアプリからの招待を **承認（Accept）** します。

> これを忘れるとトークン発行時にエラーになります。

---

## 2. Threads の60日長期アクセストークンを取得する

Meta が最初に発行するのは **1時間だけ有効な短期トークン** です。必ず **60日間有効な長期トークン** へ交換してください。

### 方法A（かんたん）: Graph API Explorer を使う場合
1. Meta for Developers の「カスタマイズ」画面や「User Token Generator」にある **「トークンを生成」** ボタンから、承認済みの Threads アカウントを選択して短期トークンを取得します。
   - Graph API Explorer を使う場合は、ホストを `graph.threads.net` に切り替えてください。
2. 下記のコマンド（またはブラウザ）で、短期トークンを **60日長期トークン** に交換します：

```bash
curl -sG "https://graph.threads.net/access_token" \
  --data-urlencode "grant_type=th_exchange_token" \
  --data-urlencode "client_secret=YOUR_THREADS_APP_SECRET" \
  --data-urlencode "access_token=YOUR_SHORT_LIVED_TOKEN"
```

### 方法B: OAuth 認可コードから取得する場合
1. ブラウザで下記 URL を開いて許可します（`CLIENT_ID` と `REDIRECT_URI` を置換）：
   ```text
   https://threads.net/oauth/authorize?client_id=YOUR_THREADS_APP_ID&redirect_uri=YOUR_REDIRECT_URI&scope=threads_basic,threads_content_publish&response_type=code
   ```
2. リダイレクト先 URL の `?code=...` の値を取り出します（末尾に `#_` が付いていたら削ります）。
3. 短期トークンへ交換します：
   ```bash
   curl -sX POST "https://graph.threads.net/oauth/access_token" \
     -d "client_id=YOUR_THREADS_APP_ID" \
     -d "client_secret=YOUR_THREADS_APP_SECRET" \
     -d "grant_type=authorization_code" \
     -d "redirect_uri=YOUR_REDIRECT_URI" \
     -d "code=YOUR_AUTH_CODE"
   ```
4. 取得した短期 `access_token` を使って、方法Aの `grant_type=th_exchange_token` を叩きます。

返ってきた JSON の `access_token` が **60日長期トークン** です（`expires_in` が約 `5184000` 秒＝60日になっていればOK）。

> ⚠️ このトークンはパスワードと同等です。チャットやリポジトリに絶対に貼らないでください。

---

## 3. Yahoo!ショッピング アプリID（Client ID）を取得する

1. [Yahoo!デベロッパーネットワーク](https://developer.yahoo.co.jp/) に Yahoo! JAPAN ID でログインします。
2. **「アプリケーションの管理」→「新しいアプリケーションを開発」** をクリックします。
3. 以下の内容で登録します：
   - **アプリケーションの種類**: サーバーサイド（Web API）
   - **利用目的**: 自分のサイト・SNSでの商品情報紹介 など
   - **コールバックURL**: 自分の GitHub ページやサイトURL（任意）
4. 発行された **Client ID（アプリケーションID）** をコピーします。これが `YAHOO_APP_ID` です。

---

## 4. NAINS AFFILIATE（旧バリューコマース）を設定する

Yahoo!ショッピング API v3 では、`affiliate_type=vc` と `affiliate_id` を指定すると返ってくる商品URLが自動でアフィリエイトURLに変換されます。

1. [バリューコマース / NAINS AFFILIATE](https://www.valuecommerce.ne.jp/) に登録し、ご自身のメディア（Threads アカウントURLや紹介ブログ等）の審査を通過させます。
2. 広告主 **「Yahoo!ショッピング」** と提携します。
3. 管理画面の広告作成（自由テキストリンク / MyLink 等）からリンクHTMLを作成し、その中の `sid` と `pid` の数字を確認します：
   ```html
   <a href="http://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1234567&pid=890123456">...</a>
   ```
4. GitHub Secrets への設定は次の **どちらか一方** でOKです：
   - **方法1（おすすめ・ミスしにくい）**: `YAHOO_VC_SID` に `1234567`、`YAHOO_VC_PID` に `890123456` を登録する（プログラム側で自動的に `&vc_url=` 付き URL を生成します）。
   - **方法2**: `YAHOO_AFFILIATE_ID` に以下を登録する（URLエンコード済みでも未エンコードでも二重エンコードせず正しく扱えます）：
     ```text
     https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1234567&pid=890123456&vc_url=
     ```

> ※ まだバリューコマース提携前でも、`YAHOO_APP_ID` だけで商品取得と投稿動作のテストは可能です（ただし報酬は発生しません）。

---

## 5. Gemini API キーを取得する（無料枠・任意）

未設定でも安全テンプレートで問題なく動きますが、設定すると `gemini-4-hydrogen`（Interactions API, `store: false`）がより自然な日本語の紹介文を作成します。

1. [Google AI Studio](https://aistudio.google.com/) にログインします。
2. **「Get API key」→「Create API key」** でキーを発行します。
3. 発行されたキーを `GEMINI_API_KEY` として控えます。

---

## 6. GitHub Secrets / Variables に登録する

1. GitHub でこのリポジトリ（`rimiru48/dealbot`）を開きます。
2. **Settings → Secrets and variables → Actions** を開きます。

### 6-1. 「Secrets」タブ → 「New repository secret」で登録するもの

| Secret 名 | 必須 | 内容 |
|---|---|---|
| `THREADS_ACCESS_TOKEN` | **必須** | 手順2で取得した60日長期トークン |
| `YAHOO_APP_ID` | **必須**（Yahoo利用時） | 手順3で取得した Client ID |
| `YAHOO_VC_SID` | 推奨（または `YAHOO_AFFILIATE_ID`） | NAINS/VC の `sid`（数字） |
| `YAHOO_VC_PID` | 推奨（または `YAHOO_AFFILIATE_ID`） | NAINS/VC の `pid`（数字） |
| `YAHOO_AFFILIATE_ID` | 任意（SID/PID未指定時） | `&vc_url=` 付きの参照URL |
| `GEMINI_API_KEY` | 任意（推奨） | 手順5で取得した Gemini API キー |
| `GH_PAT_SECRETS` | 週次トークン自動延長に必要 | 下記「6-3」参照 |
| `RAKUTEN_APP_ID` | 楽天切替時のみ | UUID形式の Application ID |
| `RAKUTEN_ACCESS_KEY` | 楽天切替時のみ | Access Key（ヘッダー送信） |
| `RAKUTEN_AFFILIATE_ID` | 楽天切替時・任意 | 楽天アフィリエイトID |
| `RAKUTEN_ORIGIN` | 楽天切替時・任意 | 許可Webサイト登録ドメイン（例: `https://example.github.io`） |
| `RAKUTEN_REFERER` | 楽天切替時・任意 | Referer ヘッダー（例: `https://example.github.io/`） |

### 6-2. 「Variables」タブで調整できる任意設定（デフォルトのままでOK）

| Variable 名 | デフォルト値 | 説明 |
|---|---|---|
| `DEAL_PROVIDER` | `yahoo` | `yahoo` または `rakuten` |
| `SEARCH_KEYWORDS` | ワイヤレスイヤホン等6語 | カンマ区切りの検索キーワード |
| `MAX_POSTS_PER_RUN` | `2` | 1回の実行あたりの最大投稿件数 |
| `MAX_POSTS_PER_DAY` | `8` | 1日（日本時間）あたりの最大投稿件数 |
| `MIN_DISCOUNT_RATE` | `15` | 最低割引率（%） |
| `MIN_PRICE` / `MAX_PRICE` | `500` / `100000` | 価格フィルタ（円） |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | 使用する Gemini モデル |

### 6-3. 60日トークンの「完全自動延長」用 `GH_PAT_SECRETS` を作る

GitHub Actions 標準の `GITHUB_TOKEN` は **自分自身の Secrets を書き換える権限がありません**。週次ワークフローで `THREADS_ACCESS_TOKEN` を完全自動更新するには、最小権限の Fine-grained PAT を1つ登録します。

1. GitHub 右上のアイコン → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**。
2. **Repository access** で **Only select repositories** を選び、`rimiru48/dealbot` のみ指定。
3. **Repository permissions** で **Secrets: Read and write** のみ付与（必要に応じて期限を最長に設定）。
4. 発行されたトークンをリポジトリの Secret **`GH_PAT_SECRETS`** に登録します。

> 長期トークンは「発行・前回更新から24時間経過後」から更新可能です。`refresh-threads-token.yml` は毎週日曜 JST 04:00 に実行し、期限切れ前に60日へ延長しつつ、最終更新日時と期限を `data/token-meta.json` に記録します（トークン文字列は一切ファイルに保存されません）。

---

## 7. 動作確認（dry-run → 本番）

1. リポジトリの **Actions** タブを開きます。
2. 左側で **「Post Deals to Threads」** を選択し、**「Run workflow」** をクリックします。
3. まずは **`dry_run: true`** のまま実行し、ログに以下が出ていることを確認します：
   - 割引商品（`is_discounted=true`）が取得できている
   - 親投稿に URL が含まれず、`#PR` が付いている
   - 返信投稿にアフィリエイトリンク・価格/割引情報・`#PR` が入っている
   - 親・返信ともに `withinLimit=true`（UTF-8 500バイト以内）になっている
4. 問題なければ **`dry_run: false`**・**`max_posts: 1`** で1件だけ本番投稿し、ご自身の Threads で「親（画像＋紹介文）＋返信（リンク＋`#PR`）」のツリーが正しく表示されることを確認します。
5. 以後は cron スケジュール（JST 07:30 / 12:15 / 18:30 / 21:15）で1日5〜8件程度の安全なペースで自動投稿されます。

### テスト用リポジトリをローカルで試す場合

```bash
cp .env.example .env
# .env に各キーを記入（.env は .gitignore で自動除外されます）
npm run verify
npm run dry-run
```

---

## 8. 予備：楽天ウェブサービス新API（`20260701`版）への切替手順

楽天ウェブサービスの管理画面（ポータル）再開後、コード変更なしで環境変数/Secrets だけで切り替えられます。

1. 楽天ウェブサービスでアプリを登録し、以下を取得します：
   - `applicationId`（UUID形式）
   - `accessKey`（必須）
   - `affiliateId`（任意・成果反映に推奨）
   - ※ アプリ登録の「許可するWebサイト」設定も確認してください。
2. GitHub Secrets に `RAKUTEN_APP_ID`・`RAKUTEN_ACCESS_KEY`・`RAKUTEN_AFFILIATE_ID` を登録します（`403 REFERRER_MISSING` が出る場合は `RAKUTEN_ORIGIN` と `RAKUTEN_REFERER` も設定）。
3. GitHub Variables（または Secrets）の `DEAL_PROVIDER` を **`rakuten`** に変更します。
4. 先に Actions から `provider: rakuten`, `dry_run: true` で動作確認してから通常運用へ切り替えてください。

> このBotは `https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701` に対し、`accessKey` を HTTP ヘッダー（`Authorization: Bearer` ではなく `accessKey`）で送信し、リクエスト間隔 **1.2秒以上（最低1.05秒）** を厳守します。

---

## 9. よくあるトラブルと対処法

| 症状 | 原因と対処 |
|---|---|
| Threads 投稿時に `OAuthException` / 401 | トークン期限切れ、またはテスター招待が未承認。手順1-3・手順2を再確認してください。 |
| `threads_publish` で画像取得エラー | `image_url` が `http://` または非公開画像の可能性があります。Yahoo!は `image_size=600` を指定済みですが、特殊なストア画像では別商品へ切り替わります。 |
| `400` でテキストが拒否される | 絵文字は UTF-8 バイト長でカウントされるため上限500を超えている可能性があります。本Botは送信前にグラフェム単位で500バイト検証を行います。 |
| 楽天APIで `403 REQUEST_CONTEXT_BODY_HTTP_REFERRER_MISSING` | `RAKUTEN_ORIGIN` と `RAKUTEN_REFERER` に、楽天管理画面で許可したドメインURLを設定してください。 |
| `refresh-threads-token` がスキップされる | Meta の仕様で前回更新から24時間未満は延長されません。毎週1回の自動実行では問題なく延長されます。 |
| `data/posted-history.json` が push できない | リポジトリの **Settings → Actions → General → Workflow permissions** を **Read and write permissions** に変更してください（ワークフローにも `contents: write` を記述済みです）。 |
| Gemini API キー未設定でも動く？ | はい。未設定時や無料枠制限（429）発生時は自動で安全な日本語テンプレートへフォールバックし、投稿自体は継続します。 |
