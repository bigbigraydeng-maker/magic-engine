# Magic Engine — 给所有编程 agent 的一页规矩

权威全文在 [CLAUDE.md](./CLAUDE.md)。这里只放最关键的 10 条。冲突时以 CLAUDE.md 为准。

1. 产品是 Magic Engine。对话和说明用中文。代码、变量、注释用英文。
2. 开工先读 [CLAUDE.md](./CLAUDE.md)。改合并闸、权限、`.github` 按 A 级做。
3. 每项任务只有一个写入者。PR 正文第一行写「写入者：xxx」，并写明用了哪个模型。
4. 分支前缀跟写入者一致：Mac Claude 用 `claude/`，Grok 云端用 `cursor/`。
5. 只有三类由 Ray 亲手合：动广告预算和出价的、动 Meta 凭证的、会删数据库数据的（删表、删字段、删数据；回滚脚本里的删字段也算）。看 SQL 和代码内容，不看文件名。
6. 新增表、新增字段不留给 Ray。A 级要 `@claude` 签当前这次完整提交号，然后自动合。B/C 级检查全绿就自动合，不等人签字。
7. 不要自己发 `@codex`。Codex 审查流程已停用，不挡合并。
8. 任何 bot 不得改合并闸、`CLAUDE.md`、`AGENTS.md`、`.github`、`.claude`，除非 PM 明确指定这次的写入者。
9. 做完留回执：PR 链接、验证结果、一句话结论。没有回执不算完成。
10. 规矩只在 `CLAUDE.md` 和 `docs/` 里改。其他地方只放链接。交接单格式见 [docs/agents/handoff-template.md](./docs/agents/handoff-template.md)。Raybot 的职责见 [docs/agents/raybot.md](./docs/agents/raybot.md)。
