# Magic Engine — 给所有编程 agent 的一页规矩

权威全文在 [CLAUDE.md](./CLAUDE.md)。这里只放最关键的 10 条。冲突时以 CLAUDE.md 为准。

1. 产品是 Magic Engine。对话和说明用中文。代码、变量、注释用英文。
2. 开工先读 [CLAUDE.md](./CLAUDE.md)。改合并闸、权限、`.github` 按 A 级做。
3. 每项任务只有一个写入者。PR 正文第一行写「写入者：xxx」，并写明用了哪个模型。
4. 分支前缀跟写入者一致：Mac Claude 用 `claude/`，Grok 云端用 `cursor/`。
5. 必须 Ray 亲手合的，看 SQL 和代码内容，不看文件名：撤不回的数据库改动（删表、删字段、改名、改类型、删数据）、Meta 密钥、会新建或改动广告系列/预算/出价的代码、花钱或对外发布或发邮件的新功能。只引用广告模块的测试文件不算。
6. 能撤回的代码和文档，包括 A 级和加表、加字段，要 `@claude` 签当前这次完整提交号，检查全绿后自动合，合完在 PR 上 @ Ray 一句。
7. 不要自己发 `@codex`。Codex 审查流程已停用，不挡合并。
8. 任何 bot 不得改合并闸、`CLAUDE.md`、`AGENTS.md`、`.github`、`.claude`，除非 PM 明确指定这次的写入者。
9. 做完留回执：PR 链接、验证结果、一句话结论。没有回执不算完成。
10. 规矩只在 `CLAUDE.md` 和 `docs/` 里改。其他地方只放链接。交接单格式见 [docs/agents/handoff-template.md](./docs/agents/handoff-template.md)。Raybot 的职责见 [docs/agents/raybot.md](./docs/agents/raybot.md)。
