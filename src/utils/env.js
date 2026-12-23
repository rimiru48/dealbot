import fs from "node:fs";
import path from "node:path";

/**
 * 依存ゼロの軽量 .env ローダー。
 * 既存の process.env は上書きせず、ファイルが存在しない場合は静かにスキップします。
 */
export function loadDotEnv(filePath = path.resolve(process.cwd(), ".env"), targetEnv = process.env) {
  if (!fs.existsSync(filePath)) {
    return { loaded: false, path: filePath, count: 0 };
  }

  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  let count = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = normalized.slice(0, eqIndex).trim();
    if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = normalized.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\"/g, '"')
          .replace(/\\\\/g, "\\");
      }
    } else {
      const commentIndex = value.indexOf(" #");
      if (commentIndex !== -1) {
        value = value.slice(0, commentIndex).trim();
      }
    }

    if (!(key in targetEnv)) {
      targetEnv[key] = value;
      count += 1;
    }
  }

  return { loaded: true, path: filePath, count };
}
