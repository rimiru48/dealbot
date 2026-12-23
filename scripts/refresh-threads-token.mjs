import { loadDotEnv } from "../src/utils/env.js";
import { createLogger } from "../src/utils/logger.js";
import { loadConfig } from "../src/config.js";
import { runTokenRefresh } from "../src/services/token-refresh.js";

loadDotEnv();

const config = loadConfig(process.env, process.argv.slice(2));
const logger = createLogger([config.threads.accessToken, config.github.token]);

runTokenRefresh({ config, logger }).catch((error) => {
  logger.error("Threads トークン更新スクリプトでエラーが発生しました。", error);
  process.exitCode = 1;
});
