import path from "node:path";

export const DEFAULT_SEARCH_KEYWORDS = [
  "ワイヤレスイヤホン",
  "モバイルバッテリー",
  "プロテイン",
  "コーヒー",
  "キッチン家電",
  "日用品",
];

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseIntOr(value, fallback, { min = undefined, max = undefined } = {}) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  let result = parsed;
  if (min !== undefined) result = Math.max(min, result);
  if (max !== undefined) result = Math.min(max, result);
  return result;
}

function parseCsv(value, fallback) {
  if (!value || !String(value).trim()) return [...fallback];
  const list = String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return list.length > 0 ? list : [...fallback];
}

export function parseCliArgs(argv = []) {
  const args = {
    dryRun: false,
    mock: false,
    noAi: false,
    force: false,
    provider: null,
    maxPosts: null,
    updateGitHubSecret: false,
  };

  for (const raw of argv) {
    if (raw === "--dry-run") {
      args.dryRun = true;
    } else if (raw === "--mock") {
      args.mock = true;
    } else if (raw === "--no-ai") {
      args.noAi = true;
    } else if (raw === "--force") {
      args.force = true;
    } else if (raw === "--update-github-secret") {
      args.updateGitHubSecret = true;
    } else if (raw.startsWith("--provider=")) {
      args.provider = raw.slice("--provider=".length).trim().toLowerCase();
    } else if (raw.startsWith("--max-posts=")) {
      args.maxPosts = parseIntOr(raw.slice("--max-posts=".length), null, { min: 1, max: 20 });
    }
  }

  return args;
}

/**
 * 環境変数と CLI 引数を統合して設定オブジェクトを生成します。
 */
export function loadConfig(env = process.env, argv = [], rootDir = process.cwd()) {
  const cli = parseCliArgs(argv);
  const envProvider = (env.DEAL_PROVIDER || "yahoo").trim().toLowerCase();
  const provider = cli.provider || envProvider || "yahoo";

  const maxPostsPerRun =
    cli.maxPosts ?? parseIntOr(env.MAX_POSTS_PER_RUN, 2, { min: 1, max: 20 });
  const maxPostsPerDay = parseIntOr(env.MAX_POSTS_PER_DAY, 8, { min: 1, max: 50 });

  return {
    rootDir,
    dryRun: cli.dryRun,
    mock: cli.mock || provider === "mock",
    noAi: cli.noAi,
    force: cli.force,
    updateGitHubSecret: cli.updateGitHubSecret,
    provider: ["yahoo", "rakuten", "mock"].includes(provider) ? provider : "yahoo",
    searchKeywords: parseCsv(env.SEARCH_KEYWORDS, DEFAULT_SEARCH_KEYWORDS),
    maxKeywordsPerRun: parseIntOr(env.MAX_KEYWORDS_PER_RUN, 3, { min: 1, max: 10 }),
    paths: {
      historyFile: path.resolve(rootDir, env.HISTORY_FILE || "data/posted-history.json"),
      tokenMetaFile: path.resolve(rootDir, env.TOKEN_META_FILE || "data/token-meta.json"),
    },
    yahoo: {
      endpoint: "https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch",
      appId: (env.YAHOO_APP_ID || "").trim(),
      affiliateType: "vc",
      affiliateId: (env.YAHOO_AFFILIATE_ID || "").trim(),
      vcSid: (env.YAHOO_VC_SID || "").trim(),
      vcPid: (env.YAHOO_VC_PID || "").trim(),
      isDiscounted: parseBoolean(env.YAHOO_IS_DISCOUNTED, true),
      inStock: parseBoolean(env.YAHOO_IN_STOCK, true),
      shipping: env.YAHOO_SHIPPING === undefined ? "free" : String(env.YAHOO_SHIPPING).trim(),
      condition: env.YAHOO_CONDITION === undefined ? "new" : String(env.YAHOO_CONDITION).trim(),
      imageSize: parseIntOr(env.YAHOO_IMAGE_SIZE, 600, { min: 76, max: 600 }),
      sort: (env.YAHOO_SORT || "-score").trim(),
      resultsPerQuery: parseIntOr(env.YAHOO_RESULTS_PER_QUERY, 30, { min: 1, max: 50 }),
      genreCategoryId: (env.YAHOO_GENRE_CATEGORY_ID || "").trim(),
      minIntervalMs: parseIntOr(env.YAHOO_MIN_INTERVAL_MS, 1100, { min: 1050, max: 10000 }),
    },
    rakuten: {
      endpoint: "https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701",
      appId: (env.RAKUTEN_APP_ID || "").trim(),
      accessKey: (env.RAKUTEN_ACCESS_KEY || "").trim(),
      affiliateId: (env.RAKUTEN_AFFILIATE_ID || "").trim(),
      origin: (env.RAKUTEN_ORIGIN || "").trim(),
      referer: (env.RAKUTEN_REFERER || "").trim(),
      freeShippingOnly: parseBoolean(env.RAKUTEN_FREE_SHIPPING_ONLY, true),
      sort: (env.RAKUTEN_SORT || "-reviewCount").trim(),
      hitsPerQuery: parseIntOr(env.RAKUTEN_HITS_PER_QUERY, 30, { min: 1, max: 30 }),
      // 1秒1リクエスト以下の制限を厳守するため下限 1050ms を強制
      minIntervalMs: parseIntOr(env.RAKUTEN_MIN_INTERVAL_MS, 1200, { min: 1050, max: 10000 }),
    },
    gemini: {
      apiKey: (env.GEMINI_API_KEY || "").trim(),
      model: (env.GEMINI_MODEL || "gemini-4-hydrogen").trim(),
      maxOutputTokens: parseIntOr(env.GEMINI_MAX_OUTPUT_TOKENS, 350, { min: 120, max: 1024 }),
    },
    threads: {
      apiBaseUrl: "https://graph.threads.net/v1.0",
      refreshUrl: "https://graph.threads.net/refresh_access_token",
      accessToken: (env.THREADS_ACCESS_TOKEN || "").trim(),
      userId: (env.THREADS_USER_ID || "me").trim(),
      maxBytes: 500,
      containerWaitMs: parseIntOr(env.THREADS_CONTAINER_WAIT_MS, 5000, { min: 0, max: 60000 }),
      pollIntervalMs: parseIntOr(env.THREADS_POLL_INTERVAL_MS, 5000, { min: 0, max: 60000 }),
      maxPollAttempts: parseIntOr(env.THREADS_MAX_POLL_ATTEMPTS, 8, { min: 1, max: 30 }),
      replyDelayMs: parseIntOr(env.THREADS_REPLY_DELAY_MS, 3000, { min: 0, max: 30000 }),
      includePrInParent: parseBoolean(env.THREADS_INCLUDE_PR_IN_PARENT, true),
    },
    limits: {
      maxPostsPerRun,
      maxPostsPerDay,
      historyRetentionDays: parseIntOr(env.HISTORY_RETENTION_DAYS, 30, { min: 1, max: 365 }),
      minDiscountRate: parseIntOr(env.MIN_DISCOUNT_RATE, 15, { min: 0, max: 95 }),
      minPrice: parseIntOr(env.MIN_PRICE, 500, { min: 1, max: 1000000 }),
      maxPrice: parseIntOr(env.MAX_PRICE, 100000, { min: 1, max: 10000000 }),
    },
    github: {
      repository: (env.GITHUB_REPOSITORY || "").trim(),
      token: (env.GH_TOKEN || env.GITHUB_TOKEN || "").trim(),
    },
  };
}
