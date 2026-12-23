import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const rootDir = process.cwd();
const errors = [];

function check(label, condition, detail = "") {
  if (condition) {
    console.log(`[PASS] ${label}`);
  } else {
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ""}`);
    errors.push(`${label}${detail ? `: ${detail}` : ""}`);
  }
}

function runStep(label, command, args, envOverrides = {}) {
  console.log(`\n--- ${label} ---`);
  const res = spawnSync(command, args, {
    cwd: rootDir,
    stdio: "inherit",
    env: { ...process.env, ...envOverrides },
  });
  check(label, res.status === 0, `exit code ${res.status}`);
}

// 1. Node.js 22+ チェック
const major = Number.parseInt(process.versions.node.split(".")[0], 10);
check(`Node.js >= 22 (現在: v${process.versions.node})`, major >= 22);

// 2. 必須ファイル・設定の健全性チェック
const requiredFiles = [
  "package.json",
  ".gitignore",
  ".env.example",
  "data/posted-history.json",
  "data/token-meta.json",
  ".github/workflows/post-deals.yml",
  ".github/workflows/refresh-threads-token.yml",
  ".github/workflows/ci.yml",
  "SETUP_GUIDE.md",
];
for (const file of requiredFiles) {
  check(`必須ファイル存在: ${file}`, fs.existsSync(path.join(rootDir, file)));
}

const gitignore = fs.readFileSync(path.join(rootDir, ".gitignore"), "utf8");
check(".gitignore に .env が含まれる", /^\.env$/m.test(gitignore));
check(".gitignore に node_modules/ が含まれる", /node_modules\/?/m.test(gitignore));

const envExample = fs.readFileSync(path.join(rootDir, ".env.example"), "utf8");
for (const key of [
  "DEAL_PROVIDER=",
  "YAHOO_APP_ID=",
  "YAHOO_AFFILIATE_ID=",
  "RAKUTEN_APP_ID=",
  "RAKUTEN_ACCESS_KEY=",
  "GEMINI_API_KEY=",
  "GEMINI_MODEL=gemini-4-hydrogen",
  "THREADS_ACCESS_TOKEN=",
]) {
  check(`.env.example に ${key} が定義されている`, envExample.includes(key));
}

// JSON 構文チェック
for (const jsonPath of ["package.json", "data/posted-history.json", "data/token-meta.json"]) {
  let valid = false;
  try {
    JSON.parse(fs.readFileSync(path.join(rootDir, jsonPath), "utf8"));
    valid = true;
  } catch {
    valid = false;
  }
  check(`JSON 構文チェック: ${jsonPath}`, valid);
}

// 3. GitHub Actions ワークフロー最小健全性チェック
const postWorkflow = fs.readFileSync(
  path.join(rootDir, ".github/workflows/post-deals.yml"),
  "utf8"
);
check("post-deals.yml に schedule と workflow_dispatch がある", postWorkflow.includes("schedule:") && postWorkflow.includes("workflow_dispatch:"));
const refreshWorkflow = fs.readFileSync(
  path.join(rootDir, ".github/workflows/refresh-threads-token.yml"),
  "utf8"
);
check("refresh-threads-token.yml に schedule と workflow_dispatch がある", refreshWorkflow.includes("schedule:") && refreshWorkflow.includes("workflow_dispatch:"));

// 4. ユニットテスト全実行
runStep("ユニットテスト (node --test)", process.execPath, ["--test", "test/*.test.js"]);

// 5. E2E dry-run 実行（外部キー未設定のクリーン環境で検証）
const cleanEnv = {
  YAHOO_APP_ID: "",
  RAKUTEN_APP_ID: "",
  RAKUTEN_ACCESS_KEY: "",
  GEMINI_API_KEY: "",
  THREADS_ACCESS_TOKEN: "",
};
runStep("E2E dry-run (Yahoo モック)", process.execPath, ["src/index.js", "--dry-run", "--provider=yahoo"], cleanEnv);
runStep("E2E dry-run (Rakuten モック)", process.execPath, ["src/index.js", "--dry-run", "--provider=rakuten"], cleanEnv);
runStep("E2E dry-run (Threads トークン更新)", process.execPath, ["scripts/refresh-threads-token.mjs", "--dry-run"], cleanEnv);

if (errors.length > 0) {
  console.error(`\n検証に失敗しました (${errors.length} 件):`);
  for (const err of errors) {
    console.error(` - ${err}`);
  }
  process.exit(1);
}

console.log("\nすべての検証（npm run verify）に合格しました！");
