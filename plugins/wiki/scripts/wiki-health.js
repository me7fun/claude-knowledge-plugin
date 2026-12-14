/**
 * wiki-health.js — 开场两项健康检查（被 wiki-session-start.js 调用，也可单独跑）
 *
 *   1. knowledgeFreshness：本工作目录读到的知识库是不是最新
 *      - 本工作目录落后主线：主线上有知识库改动还没进来
 *      - 本分支／其他本机分支近 30 天有知识库改动还没进主线
 *      背景：工作都在 worktree／功能分支做时，知识页跟着功能分支走，主资料夹开的新对话
 *      读到的是旧索引——新写的决策页等于不存在。
 *      比的是「内容」：cherry-pick、rebase、squash 并回主线的，内容一样就不算没并。
 *      浅层 clone（历史不完整）不检查，免得误报。
 *
 *   2. stateReport：进度目录每个档的体积、几天没动、是不是写成了流水帐
 *      背景：进度档该是「现况」，整份覆写；一直往下追加时间戳小节，新对话就得读几十万字
 *      才知道现在做到哪，结论也埋在里面没人找得到。
 *
 * 全程 fail-soft：git 不存在、不是 repo、逾时、读档失败——一律回空结果，不抛错。
 * 时间预算：git 部分 4 秒、进度目录 2 秒（hook timeout 10 秒，超时整段开场注入都会丢）。
 *
 * 单独跑：node wiki-health.js [专案根]
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { projectRoot, loadConfig } = require("./wiki-lib");

const BRANCH_WINDOW_DAYS = 30; // 分支检查只看近 30 天有改动的，免得废弃旧分支永远在警告
const MAX_BRANCHES = 40;
const GIT_BUDGET_MS = 4000;
const STATE_BUDGET_MS = 2000;

function makeGit(root, deadline) {
  return function git(args) {
    const left = deadline - Date.now();
    if (left <= 200) {
      const e = new Error("deadline");
      e.deadline = true;
      throw e;
    }
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: Math.min(left, 2000),
      windowsHide: true,
    }).trim();
  };
}

function normKr(cfg) {
  return String(cfg.knowledgeRoot || "docs")
    .replace(/\\/g, "/")
    .replace(/^\.\/+|\/+$/g, "");
}

/** 主线 ref：origin/HEAD 指向的那个优先，再依序找 origin/main、origin/master、main、master；每个都要真的存在 */
function mainlineRefs(git) {
  const refs = [];
  const exists = (r) => {
    try {
      git(["rev-parse", "--verify", "--quiet", r + "^{commit}"]);
      return true;
    } catch (e) {
      if (e && e.deadline) throw e;
      return false;
    }
  };
  try {
    const h = git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).replace(/^refs\/remotes\//, "");
    if (h && exists(h)) refs.push(h); // 改过默认分支名、没清的 origin/HEAD 会指到不存在的 ref
  } catch (e) {
    if (e && e.deadline) throw e;
  }
  for (const r of ["origin/main", "origin/master", "main", "master"]) {
    if (!refs.includes(r) && exists(r)) refs.push(r);
  }
  return refs;
}

/**
 * from 上有、to 上还没有的知识库改动，算几个 commit（0＝没有）。
 *   1. from 相对两边分岔点改过的知识库档（三点 diff）——没有就是 0
 *   2. 这些档在 to 上的内容和 from 一样（cherry-pick、squash、rebase 并回去了）→ 0
 *   3. 其余：数 from 这边、补丁在 to 上找不到的 commit（--cherry-pick）；有内容差异至少算 1
 *      给了 sinceDays 时，窗口内没有这类 commit 就当旧分支不报。
 * git 出错一律当 0；时间预算用完往外抛（由呼叫端停止）。
 */
function pendingKnowledge(git, from, to, kr, sinceDays) {
  const run = (args) => {
    try {
      return { ok: true, out: git(args) };
    } catch (e) {
      if (e && e.deadline) throw e;
      return { ok: false, status: e && e.status };
    }
  };
  const changed = run(["diff", "--name-only", `${to}...${from}`, "--", kr]);
  if (!changed.ok) return 0;
  const files = changed.out
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!files.length) return 0;
  const same = run(["diff", "--quiet", to, from, "--", ...files]);
  if (same.ok) return 0; // exit 0＝内容一样
  if (same.status !== 1) return 0; // 不是「有差异」而是出错 → 不报
  const args = ["rev-list", "--count", "--cherry-pick", "--right-only"];
  if (sinceDays) args.push(`--since=${sinceDays}.days`);
  args.push(`${to}...${from}`, "--", kr);
  const counted = run(args);
  const n = counted.ok ? parseInt(counted.out, 10) || 0 : 0;
  if (sinceDays && n === 0) return 0;
  return Math.max(n, 1);
}

/**
 * 回 { behind: {ref,n}|null, ahead: n, branches: [{name,n}], head }；
 * 不是 git repo、浅层 clone 回 null
 */
function knowledgeFreshness(root, cfg) {
  const git = makeGit(root, Date.now() + GIT_BUDGET_MS);
  const kr = normKr(cfg);
  const result = { behind: null, ahead: 0, branches: [], head: "HEAD" };
  try {
    if (git(["rev-parse", "--is-inside-work-tree"]) !== "true") return null;
    if (git(["rev-parse", "--is-shallow-repository"]) === "true") return null;
  } catch (_) {
    return null;
  }
  try {
    try {
      result.head = git(["rev-parse", "--abbrev-ref", "HEAD"]) || "HEAD";
    } catch (e) {
      if (e && e.deadline) throw e;
    }
    const refs = mainlineRefs(git);
    if (!refs.length) return result;
    const head = result.head;
    // 并进任一个主线 ref（远端或本机的 main）就算并回去了
    const notInMainline = (from) => {
      let first = 0;
      for (const r of refs) {
        const n = pendingKnowledge(git, from, r, kr, BRANCH_WINDOW_DAYS);
        if (n === 0) return 0;
        if (!first) first = n;
      }
      return first;
    };

    // 1. 本工作目录落后主线（只报第一个落后的主线 ref，origin/main 与 main 不重复报）
    for (const r of refs) {
      const n = pendingKnowledge(git, r, "HEAD", kr, 0);
      if (n > 0) {
        result.behind = { ref: r, n };
        break;
      }
    }

    // 2. 本分支有知识库改动还没进主线（HEAD 不是主线本身时）
    const isMainline = refs.some((r) => r === head || r.endsWith("/" + head));
    if (!isMainline) result.ahead = notInMainline("HEAD");

    // 3. 其他本机分支有知识库改动还没进主线
    let names = [];
    try {
      names = git([
        "for-each-ref",
        "--format=%(refname:short)",
        "--sort=-committerdate",
        `--count=${MAX_BRANCHES}`,
        "refs/heads",
      ])
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    } catch (e) {
      if (e && e.deadline) throw e;
    }
    for (const name of names) {
      if (name === head || refs.includes(name)) continue;
      const n = notInMainline(name);
      if (n > 0) result.branches.push({ name, n });
    }
  } catch (_) {
    // 时间预算用完：回到目前为止查到的
  }
  return result;
}

/** 组成开场警告文字；没问题回 "" */
function freshnessWarning(f, cfg) {
  if (!f) return "";
  const kr = normKr(cfg);
  const lines = [];
  if (f.behind) {
    lines.push(`- ${f.behind.ref} 上有 ${f.behind.n} 个知识库改动还没进本工作目录——上面的索引可能缺页`);
  }
  if (f.ahead > 0) {
    const who = f.head === "HEAD" ? "目前的 HEAD（detached）" : `本分支（${f.head}）`;
    lines.push(`- ${who}近 ${BRANCH_WINDOW_DAYS} 天有 ${f.ahead} 个知识库改动还没并回主线——别的对话看不到`);
  }
  const shown = f.branches.slice(0, 5).map((b) => `${b.name}（${b.n}）`);
  if (shown.length) {
    const more = f.branches.length > 5 ? ` 等 ${f.branches.length} 个` : "";
    lines.push(`- 分支 ${shown.join("、")}${more} 近 ${BRANCH_WINDOW_DAYS} 天有知识库改动还没并回主线——别的对话看不到`);
  }
  if (!lines.length) return "";
  return (
    "⚠ 知识库不是最新：\n" +
    lines.join("\n") +
    "\n处理：知识页一律并回主线、不跟功能分支走（cherry-pick、squash 并回去都算）；" +
    `只想读最新版可用 git show <ref>:${kr}/<页>.md。`
  );
}

// ---- 进度目录 ----

// 「时间戳小节」：标题行里带时刻（16:10）或完整日期（2026-12-11）；分数（1/3）不算。code fence 里的不算。
const STAMP_HEADING_RE = /^#{1,6}\s.*(\b\d{1,2}[:：]\d{2}\b|\d{4}-\d{2}-\d{2})/;
const FENCE_RE = /^\s*(```|~~~)/;
const TODO_MAX_KB = 15;
const DIR_WARN_MB = 1;
const DIR_WALK_LIMIT = 5000;
const HEAD_BYTES = 64 * 1024; // 标题与时间戳小节只看开头这么多

const isTodo = (name) => name.toLowerCase() === "todo.md";

function readHead(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    return buf.slice(0, n).toString("utf8");
  } catch (_) {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch (_) {}
    }
  }
}

function firstHeading(text) {
  for (const line of text.split("\n")) {
    const s = line.replace(/^﻿/, "").trim();
    if (!s || s.startsWith("---")) continue;
    return s.replace(/^#+\s*/, "").slice(0, 60);
  }
  return "";
}

function countStampHeadings(text) {
  let inFence = false;
  let n = 0;
  for (const line of text.split("\n")) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && STAMP_HEADING_RE.test(line)) n++;
  }
  return n;
}

/** 资料夹体积：到门槛、档数上限或时间预算就停（只需要知道有没有超过门槛） */
function dirStats(dir, deadline) {
  const limitBytes = DIR_WARN_MB * 1024 * 1024;
  let files = 0;
  let bytes = 0;
  let partial = false;
  const stack = [dir];
  outer: while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (_) {
      continue;
    }
    for (const e of entries) {
      if (files >= DIR_WALK_LIMIT || bytes >= limitBytes || Date.now() > deadline) {
        partial = true;
        break outer;
      }
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        files++;
        try {
          bytes += fs.statSync(full).size;
        } catch (_) {}
      }
    }
  }
  return { files, bytes, partial };
}

/**
 * 回 { lines: [...每档一行], warnings: [...], maxKB }；目录不存在回 null
 */
function stateReport(root, cfg, now) {
  const dir = path.join(root, String(cfg.stateDir || ".claude/state"));
  if (!fs.existsSync(dir)) return null;
  const t = now || Date.now();
  const deadline = Date.now() + STATE_BUDGET_MS;
  const maxKB = Number(cfg.stateMaxKB) > 0 ? Number(cfg.stateMaxKB) : 10;
  const staleDays = Number(cfg.stateStaleDays) > 0 ? Number(cfg.stateStaleDays) : 7;
  const lines = [];
  const warnings = [];

  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return null;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase().endsWith(".md")) {
      let st;
      try {
        st = fs.statSync(full);
      } catch (_) {
        continue;
      }
      const text = readHead(full);
      const kb = Math.round(st.size / 102.4) / 10;
      const days = Math.floor((t - st.mtimeMs) / 86400000);
      const head = firstHeading(text);
      lines.push(`- ${e.name}（${kb} KB，${days <= 0 ? "今天" : days + " 天前"}）${head ? "：" + head : ""}`);

      const todo = isTodo(e.name);
      const limit = todo ? TODO_MAX_KB : maxKB;
      const problems = [];
      if (kb > limit) problems.push(`${kb} KB，超过 ${limit} KB`);
      if (!todo) {
        const stamps = countStampHeadings(text);
        if (stamps >= 3) problems.push(`有 ${stamps} 个带时间的小节，像流水帐`);
      }
      if (days >= staleDays) problems.push(`${days} 天没动，任务可能已完结没收`);
      if (problems.length) warnings.push(`${e.name}：${problems.join("；")}`);
    } else if (e.isDirectory()) {
      if (Date.now() > deadline) continue;
      const s = dirStats(full, deadline);
      if (s.bytes >= DIR_WARN_MB * 1024 * 1024) {
        warnings.push(
          `${e.name}/ 资料夹超过 ${DIR_WARN_MB} MB——state 只放进度档，log、截图、暂存输出放别处或封存`
        );
      }
    }
  }
  return { lines, warnings, maxKB };
}

function stateSection(report, cfg) {
  if (!report || (!report.lines.length && !report.warnings.length)) return "";
  const parts = [];
  if (report.lines.length) {
    parts.push(`进行中任务（${cfg.stateDir}/，任务完结即删；接续某任务只读那一份）：\n` + report.lines.join("\n"));
  }
  if (report.warnings.length) {
    parts.push(
      "⚠ 进度目录要整理：\n" +
        report.warnings.map((w) => "- " + w).join("\n") +
        `\n进度档格式：一个任务一份，只写现况／下一步／待用户决定／相关路径，现况每次整份覆写不追加，${report.maxKB} KB 内；` +
        "不放长期规则（那是 CLAUDE.md 的事）、不叫人去读另一份进度档。结论与试验结果先提案进知识库，再删进度档。"
    );
  }
  return parts.join("\n\n");
}

module.exports = {
  knowledgeFreshness,
  freshnessWarning,
  stateReport,
  stateSection,
  countStampHeadings,
  STAMP_HEADING_RE,
};

if (require.main === module) {
  try {
    const root = process.argv[2] ? path.resolve(process.argv[2]) : projectRoot();
    const cfg = loadConfig(root);
    const fw = freshnessWarning(knowledgeFreshness(root, cfg), cfg);
    const ss = stateSection(stateReport(root, cfg), cfg);
    console.log([fw, ss].filter(Boolean).join("\n\n") || "知识库与进度目录都没问题");
  } catch (e) {
    console.error(String(e && e.message));
    process.exit(1);
  }
}
