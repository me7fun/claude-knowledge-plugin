# 知识体系入口段（wiki-setup.js 的复制来源；手动接线时并入 CLAUDE.md 或 CLAUDE.local.md 后删除本档）

templates 的示例/说明档读完会删，AI 的**常驻**规则必须住在专案 CLAUDE.md——把下方
分隔线后的段落**连同 `<!-- wiki-plugin:start/end -->` 两行标记**贴进专案 CLAUDE.md（团队共享）或 CLAUDE.local.md（只留本机）——正常情况由 `wiki-setup.js --mode shared|local` 代劳，不必手动——路径与专案实际设定不同时按实调整，然后删除本档。标记是给移除脚本（`wiki-uninstall.js`）定位用的，别拿掉。

---

<!-- wiki-plugin:start -->
## 知识体系入口（常驻；规则细节在手册，不在本档）

- **专案知识库**＝`docs/knowledge/`（markdown＋frontmatter，两层索引）。入口：
  `docs/knowledge/index.md`（主题表）；查某主题的页读 `docs/knowledge/index-<slug>.md`。
- **记录规则手册**＝wiki plugin 的 `plugins/wiki/skills/review/reference.md`——什么该记/
  不该记、frontmatter 规格、写入政策（预设 require_approval：先提案经用户同意才写）、
  索引维护 checklist。
- **提案门槛**：大多数工作不产出知识。三问任一答「是」就不提——①只对这一处／这一个对象成立、
  改完不会再遇到（位置／颜色／尺寸／间距／文案调整预设都算）②读单一档就知道，或只是 git log 的
  何时／谁／改了什么（从历史拼出的「为什么」照样是候选）③只是既有规则的又一个例子。每条提案带
  「通用性」行（为何不只对这一处成立）。页内每条规则最多一个例子，正文不写
  commit 编号、单号清单、日期、「哪几处已修」。
- **试验／路线结论一律记**：做完不论采用、放弃或带限制上线，删试验分支前先提案一页 Decision
  （问题／试了什么／结果／为何没采用或有什么限制／下次从哪接；分支与 commit 放 sources）。
- **知识库进 git 时，知识页一律并回主线**，不跟功能分支走——在分支上写的知识页，别的对话看不到。
- **提案前先查重**：过了门槛的候选 → 先跑 wiki plugin 的 `scripts/wiki-search.js <关键字...>`
  并读命中的小节（只看档名/索引不算查过）；已有页/小节涵盖 → 改提「扩写该页该节」（只收新规则，不收新例子）。
  每条「Wiki 建议」须带「查重」行（搜了什么 → 命中哪页哪节 → 结论）。
- **任务进度/待办**＝`.claude/state/`（不进 git、任务完结即删档）。一个任务一档，只写
  现况／下一步／待用户决定／相关路径，**整份覆写、不往下追加**，`stateMaxKB` 内（预设 10 KB）；不放长期规则
  （写进本档）、不叫人去读另一份进度档。接续某任务只读那一份。结论先提案进知识库再删档。
- **新计划书**先跑 `wiki-search.js` 查以前有没有试过、定过，结果写进计划书的「既有知识」段。
- **文件草稿**＝`docs/wip/`（不进 git、不受 lint 管）。定稿后走「Wiki 建议」提案进知识库，
  草稿即删。
- **memory 停用**：知识写 docs/knowledge/、进度写 .claude/state/，不写 memory（plugin
  闸门会挡）。
<!-- wiki-plugin:end -->
