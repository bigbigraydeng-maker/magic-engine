# 「PR risk gate」关停记录（2026-12-10）

## 现象
- `.github/workflows/pr-risk-gate.yml`（触发方式 pull_request_target）自 2026-12-02 13:45Z 最后一次成功后，每次都是 startup_failure。
- 运行页报错：GitHub restricts `pull_request_target` on public repositories by default. To allow the event trigger, configure an Actions policy.
- 该文件 11-15 之后没改过，是 GitHub 平台默认策略变了。

## 为什么没漏判
- 必过检查「Risk gate」（规则集 Risk gate）仍由 `pr-risk-gate-refresh.yml` 写在改动单头提交上：它在「PR light checks」跑完后用同一脚本 `tools/ops-review-loop/src/check-risk-gate.mjs` 判级、开关自动合并、打 needs-ray-merge 标签。
- 抽查：4153、4148（12-08 自动合）的「Risk gate」成功来自 refresh；4151 是管理员亲手合。

## 少掉的两件事（接受）
- 改动单正文编辑（edited）不再立即重判，下次推送或签字评论时重判。
- 转草稿（converted_to_draft）不再由本检查关自动合并。
- 补回需要在仓库 Actions 设置里放开 pull_request_target，等于放开 GitHub 刚收紧的安全项，不做。

## 操作
- 2026-12-10 23:39 NZDT：`gh workflow disable pr-risk-gate.yml`（状态 disabled_manually）。文件保留未删。
- 恢复：`gh workflow enable pr-risk-gate.yml`（还需另放开 Actions 策略才真能跑）。
