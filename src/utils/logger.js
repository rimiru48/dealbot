const SECRET_QUERY_KEYS = [
  "access_token",
  "accessKey",
  "appid",
  "applicationId",
  "affiliate_id",
  "key",
];

/**
 * 文字列に含まれるアクセストークンやシークレット値を安全にマスクします。
 */
export function redactSecrets(input, secrets = []) {
  let output = typeof input === "string" ? input : String(input ?? "");

  for (const key of SECRET_QUERY_KEYS) {
    const pattern = new RegExp(`([?&]${key}=)[^&#\\s"']+`, "gi");
    output = output.replace(pattern, "$1[REDACTED]");
  }

  output = output.replace(/(Authorization:\s*Bearer\s+)[^\s"']+/gi, "$1[REDACTED]");
  output = output.replace(/(accessKey["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[REDACTED]");

  const validSecrets = secrets
    .filter((item) => typeof item === "string" && item.trim().length >= 6)
    .sort((a, b) => b.length - a.length);

  for (const secret of validSecrets) {
    output = output.split(secret).join("[REDACTED]");
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      output = output.split(encoded).join("[REDACTED]");
    }
  }

  return output;
}

/**
 * シークレット自動マスク付きの簡易構造化ロガー。
 */
export function createLogger(secrets = []) {
  const secretList = secrets.filter(Boolean);
  const format = (level, message, meta) => {
    const ts = new Date().toISOString();
    const safeMessage = redactSecrets(message, secretList);
    if (meta === undefined) {
      return `[${ts}] [${level}] ${safeMessage}`;
    }
    const serialized =
      meta instanceof Error
        ? meta.message
        : typeof meta === "string"
          ? meta
          : JSON.stringify(meta);
    return `[${ts}] [${level}] ${safeMessage} ${redactSecrets(serialized, secretList)}`;
  };

  return {
    info(message, meta) {
      console.log(format("INFO", message, meta));
    },
    warn(message, meta) {
      console.warn(format("WARN", message, meta));
    },
    error(message, meta) {
      console.error(format("ERROR", message, meta));
    },
    raw(line) {
      console.log(redactSecrets(line, secretList));
    },
  };
}
