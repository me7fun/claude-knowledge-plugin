/**
 * wiki-plan-gate.js — PreToolUse 提醒（matcher: Write）：新计划书要先查过知识库
 *
 * 背景：同一个问题换个时间再遇到，新计划书完全没引用上次的试验——上次的结论明明有，
 * 只是没人去查。所以新开计划书时，要求先搜知识库、把结果写进「既有知识」段。
 *
 * 判定（由便宜到贵）：
 *   0. 专案没建知识库 → 放行
 *   1. 不是 Write → 放行
 *   2. 写的不是 <专案根>/<planDir>/<名>.md 或 <专案根>/.claude/worktrees/<名>/<planDir>/<名>.md → 放行
 *   3. 档案已存在（改旧计划书）→ 放行
 *   4. 内容已有「既有知识」标题 → 放行
 *   5. 其余：additionalContext 提醒一次（只给模型看，不挡写入）
 *
 * 全程 fail-soft：任何例外都放行。
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { readStdinJson, projectRoot, loadConfig } = require("./wiki-lib");

const SECTION_RE = /^#{1,6}\s*(既有知识|既有知識|Prior knowledge)/im;

/**
 * 是不是本专案的新计划书：<专案根>/<planDir>/<名>.md，或 <专案根>/.claude/worktrees/<名>/<planDir>/<名>.md。
 * 只认这两处（node_modules、别的目录下同名的 plans 不算；plan mode 存在 ~/.claude/plans 的也不算）。
 * 比对不分大小写（Windows）。
 */
function isPlanPath(filePath, planDir, root) {
  const norm = (p) =>
    String(p || "")
      .replace(/\\/g, "/")
      .replace(/\/+/g, "/")
      .replace(/\/+$/, "")
      .toLowerCase();
  const file = norm(filePath);
  const dir = norm(planDir || "plans").replace(/^\.\//, "");
  const base = norm(root);
  if (!dir || !base || !file.endsWith(".md")) return false;
  if (!file.startsWith(base + "/")) return false;
  const rel = file.slice(base.length + 1);
  const parent = path.posix.dirname(rel);
  if (parent === dir) return true;
  const m = /^\.claude\/worktrees\/[^/]+\/(.+)$/.exec(parent);
  return !!m && m[1] === dir;
}

async function main() {
  const data = await readStdinJson();
  if (!data || data.tool_name !== "Write") return;
  const input = data.tool_input;
  if (!input || typeof input !== "object") return;
  const filePath = input.file_path;
  const content = typeof input.content === "string" ? input.content : "";
  if (typeof filePath !== "string" || !filePath) return;

  let cfg, root;
  try {
    root = projectRoot();
    cfg = loadConfig(root);
  } catch (_) {
    return;
  }
  // 专案没建知识库（plugin 装了但没接线）→ 不提醒，与开场注入一致
  if (!fs.existsSync(path.join(root, cfg.knowledgeRoot, "index.md"))) return;
  if (cfg.planDir === false || cfg.planDir === "") return;
  if (!isPlanPath(filePath, cfg.planDir, root)) return;
  if (fs.existsSync(filePath)) return;
  if (SECTION_RE.test(content)) return;

  const searchCmd = `node "${path.join(__dirname, "wiki-search.js")}" <关键字...>`;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext:
          "[wiki] 这是一份新计划书，还没有「既有知识」段。动工前先查这个问题以前有没有试过、定过：" +
          `跑 ${searchCmd}（同义词一起丢，含 Decision 页），读命中的小节；` +
          "然后在计划书加「## 既有知识」段：搜了哪些关键字 → 命中哪页哪节 → 对本计划的影响（沿用／避开／无关）。" +
          "没命中也要写搜了什么。这则提醒不挡写入，写完补上即可。",
      },
    })
  );
}

module.exports = { isPlanPath, SECTION_RE };

if (require.main === module) {
  main()
    .catch(() => {})
    .finally(() => process.exit(0));
}
