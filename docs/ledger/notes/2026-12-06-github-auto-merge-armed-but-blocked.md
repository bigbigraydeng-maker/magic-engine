# 合并闸写了「自动合并」，GitHub 却一直挡着不合（2026-12-06 记）

台账卡：`docs/ledger/2026-12-06-github-auto-merge-armed-but-blocked.md`。根因**没查出来**，这里只记现状。

## 4098 的时间线（UTC，2026-12-05）

- 20:28 把主干 `c58e255c2` 并入、推送、转成正式单，贴 A 级审查请求。
- 20:29 审查机器人签字（`SIGNED-OFF: 5d632731…`，不加粗的单独一行）。签字那几秒里，合并闸先后留了三条红记录（20:29:24 / 20:29:38 / 20:30:17），原因分别是「还没签」「必过检查还没全绿」。
- 20:35:48 必过检查 `Run PR checks` 通过。
- 20:36:37 合并闸判「已签过、必过检查已全绿、审查对话都已解决，自动合并」，写了一条绿记录；20:36:41 由 github-actions 开启自动合并。
- 之后 GitHub 一直显示 BLOCKED（REST `mergeable_state: blocked`，`mergeable: true`）。
- 20:40 重跑一次合并闸（同一版本、不改代码），又写一条绿记录，仍 BLOCKED。
- 20:45:21 PM 本人在网页上合并，合并提交 `9caebe9e3`。

## 同样状态的单

- 4069：两项必过检查都绿，2026-12-04 00:00:20 起开着自动合并，一直挡着。
- 4080、4032 也开着自动合并、挡着，但它们的 `Run PR checks` 是「已取消」，挡着有正常原因，不算同一类。

## 已排除的方向

- 签字前留下的红色合并闸记录：4089、4084、4076 也留着红记录，照样被机器合进去了。
- 提交署名：4098 的四个提交都关联到同一个 GitHub 账号，跟被机器合进去的单一样；带「Co-Authored-By: Claude」的单（如 4095）也被机器合过。
- 审查对话：0 条没解决。
- 分支同步：base 就是当时的主干，没有冲突。
- 老式分支保护：统筹窗口查的，本窗口没另核。
- 规则集里的 `require_extra_approval_for_unattributed_changes`：统筹窗口按 GitHub 官方说明判断，要求 0 个批准时它不起作用；本窗口没另核。
- 并入主干的那个合并提交：4085、4079、4075 等带合并提交的单都被机器合过。

## 观察到的规律

合并闸开自动合并用的是 `gh pr merge --auto --merge --match-head-commit`（`tools/ops-review-loop/src/enable-auto-merge.mjs`）。

- 那一刻 GitHub 判可以合：直接合，时间线上只有「github-actions merged」。例：4097、4093、4090、4089、4084、4076。4095 是先开了自动合并、又被关掉，最后由 github-actions 直接合。
- 那一刻 GitHub 判挡着：只开自动合并，之后 GitHub 再也没有自己合。例：4069；4098 最后是 PM 手动合的。
- 两项必过检查都绿时 GitHub 为什么还判挡着：**不知道**。

## 下一步可以从这里查（没做）

- 卡住时请 PM 在网页上看一眼合并框，那里会写挡住的具体原因；命令行和 API 只给出 BLOCKED。
- 对比合并闸写绿记录的那一刻和 GitHub 重新计算可合并状态的时间先后。

## 2026-12-11 根因

草稿时 `Run PR checks` 被 `if: github.event.pull_request.draft == false` 跳过，记成 SKIPPED；转正式后又有一条 SUCCESS。GitHub 两条都算必过（GraphQL `isRequired(pullRequestNumber:)` 都是 true），SKIPPED 永远挡着。
近 40 张已合的单：有「SKIPPED + SUCCESS」两条的 8 张（4098、4101、4111、4117、4125、4133、4147、4163）全是 PM 网页手动合；其余都是 github-actions 自己合。
绕过：转正式后 `gh pr update-branch <单号>`，新提交上没有那条 SKIPPED，机器人重签，合并闸约 10 分钟后自己合（#4164、#4199 12-11 实测）。别 `gh run rerun` 草稿那次运行：仍是草稿、又记 SKIPPED，合并闸还会把自动合并关掉（#4199 实测）。
