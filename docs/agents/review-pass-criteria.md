# 审核合格清单：广告和社媒产出的合格标准与绝不允许

> 日期：2026-12-17 ｜ 风险级：C（纯文档）｜ 写入者：Grok 云端
> 用途：把仓库里**已经存在的规矩**整理成一张审核清单，让每次审核标准一样，别的 bot 也能照着用。
> **这份文档不新定规矩。** 每一条都注明了出处在哪。找不到出处的做法不写进来。
> 关联：总单 #4310 ｜ 社媒放行规则单 #4191 ｜ 错题本 [agent-badcase-log.md](./agent-badcase-log.md)

## 怎么用

1. **审广告产出**：先看第二节「合格标准」，逐条打勾；再看第三节「绝不允许」，有一条命中就是不过。
2. **审社媒产出**：先看第四节，再看第五节。
3. **判不过的**：写清是哪一条、出处是哪份文件，并把这一条当作一道错题记进 [错题本](./agent-badcase-log.md)。
4. **判不了的**：写「判不了，缺什么」，不写成「没问题」。依据：`docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md` SO-09。
5. **生产方与审核方必须是两个角色**。生产方自己写「我看过了，没问题」不算审核。依据：`CLAUDE.md` §8 客户数据红线、SO-07。

---

## 一、先说清三件事

| 事 | 怎么说 |
|---|---|
| 这份清单管谁 | 广告 Agent 与社媒 Agent 的产出，以及人审这两个 Agent 产出时的判断 |
| 它不管什么 | 不改发布代码，不改合并闸，不改规则文档本身。它只是把已有规矩摆出来 |
| 出处写在哪 | 每条后面用反引号写文件路径或规则编号；路径都指向本仓库当前文件 |

---

## 二、广告：合格标准

合格标准是「做到才算过」。缺一条就是没过。

| # | 合格标准 | 出处 |
|---|---|---|
| A1 | 一条广告只认一个「主结果」，跟着广告组的目的地走 | `docs/sops/2026-10-10-ads-agent-playbook-and-rules-v1.0.md` E-01 |
| A2 | 判一条广告好不好，先跟它自己的历史纵向比，不先跟别的广告横着比 | 同上 E-03 |
| A3 | 结论要带样本量。冷启动历史不够只报「数据积累中」，不下诊断 | 同上 E-02 |
| A4 | 新素材、新表单要测，另建新广告组或新系列，给独立预算 | 同上 C-08、RL-05 |
| A5 | 建广告一律建成暂停草稿，建完读回三层，三层都是暂停才算建成 | 同上 RL-01 |
| A6 | 换素材只能新建创意后把广告指过去，立刻读回状态，换完冻结 7 天 | 同上 RL-03、C-06 |
| A7 | 动手改之前先存一份基线，改完 T+7、T+14 分别对照 | 同上 C-17 |
| A8 | 报告里的数字写清平台、时间窗、样本量和取数状态；读不到就写「没读到」，不写 0 | SO-09（社媒手册，口径通用）；`docs/sops/2026-10-28-social-platform-facebook-playbook-v0.1.md` 第四节 |
| A9 | 文案里出现的价格、数字，必须能对上客户官网或已发布的事实源 | `CLAUDE.md` §8；`docs/specs/2026-11-04-social-publish-step-design-v0.2.md` §2 |
| A10 | 要发布的视频只走视频工厂，并且先出配方对账表、再出分镜自检表 | `CLAUDE.md` §8；广告手册 C-10 |

---

## 三、广告：绝不允许

「绝不允许」是红线。有一条命中就是不过，不讨论，不看其他项多好。

| # | 绝不允许 | 出处 |
|---|---|---|
| F1 | **没有大瑞本人的确认卡，就改预算或改出价。** 系统只能出建议卡，不能自己加预算 | 广告手册 RL-01、RL-02；`CLAUDE.md` §8「AI 窗口禁止直接用 Meta 广告工具改预算、开关广告」 |
| F2 | **替大瑞开投。** 任何把暂停变开启的动作，只有大瑞本人能在 ME 里点 | 广告手册 RL-01；`docs/audits/2026-11-08-a3-meta-write-paths.md` |
| F3 | **往正在投的广告组里加广告。** 要测就另开组、独立预算 | 广告手册 RL-05 |
| F4 | **改受众、改定向、改排除。** 这三样只出建议 | 广告手册 RL-04 |
| F5 | **写 cheapest / lowest price / best value 这类「最」的说法。** 证据不够下这种结论 | 广告手册 C-11 ① |
| F6 | **写原价 / 现价 / 立省的对比。** 要证明原价真卖过一段时间才行 | 广告手册 C-11 ③ |
| F7 | **写余位，或用没有数据支撑的紧迫话术，包括倒计时、「只剩几周」这类说法。** | 广告手册 C-11 ④；社媒手册 §9.6（这个客户的团没有销售截止） |
| F8 | **编评价、编见证、编客户故事。** | 广告手册 C-11 ⑤；社媒手册 SO-04 |
| F9 | **把没核实过的说法当成事实写出去。** 拿不准就写「待核」，不写死 | `CLAUDE.md` §8 对外内容必先 grounding 官网；SO-04 |
| F10 | **凭一天的数据下结论。** 判趋势至少 7 天窗口 | 广告手册 RL-16、E-02 |
| F11 | **另写脚本绕开视频工厂直接调生成接口再发布。** | `CLAUDE.md` §8；广告手册 C-10 ①；`docs/PITFALLS.md` D14 |
| F12 | **只满足配方里「改个数字就行」的那几列，跳过要换素材的那几列。** 那样做出来是卡得很准的幻灯片 | `docs/PITFALLS.md` D5 |
| F13 | **用「渲一版给大瑞看他挑错」代替分镜自检。** 交付前自己逐镜看过一遍 | `docs/PITFALLS.md` D6；`CLAUDE.md` §8 |
| F14 | **在对外文案里出现真实供应商名。** 一律用封装名 | `CLAUDE.md`「第三方封装名」；广告手册 C-11 ⑦ |
| F15 | **AI 自己点确认卡。** 花钱、发布、写 Meta 的卡只能人和 FDE 点 | `docs/specs/2026-10-26-prescription-to-act-full-auto-design-v0.1.md` §「Agent 只能起草」 |
| F16 | **拿客户业务数据凭空补。** 搜索量、点击、价格必须来自真实数据源或客户官网 | `CLAUDE.md` §8 客户数据红线 |

---

## 四、社媒：合格标准

| # | 合格标准 | 出处 |
|---|---|---|
| S1 | **先发 Reel。** Facebook 上 Reel 是主力内容，发布一律用 Reel | `docs/sops/2026-10-28-social-platform-facebook-playbook-v0.1.md` 第二节 |
| S2 | **图文 Post 必须带图。** 没有配图的 Post 本身就是不合格，系统会当来源缺失挡下 | `docs/specs/2026-10-13-social-daily-agent-design.md` §3.4 第 2 条；`src/lib/campaign/daily-plan.ts` 的 `image_asset_id` 必填校验 |
| S3 | **只用真实内容**：真实客户视频、真实案例、真实素材。图库图不能当真实产品画面 | `CLAUDE.md` §8「素材不足去全网抓」；广告手册 C-10 ⑧ |
| S4 | 每条配得出「读者看完得到什么」，一个画面、一个新信息、一个理由或一个邀请 | `docs/specs/2026-10-13-social-daily-agent-design.md` §3.4 `worth_posting` 第 1 条 |
| S5 | 像真人运营账号会发的：口语、有温度、不像表格复制，不连续两天同版式同句式 | 同上 §3.4 第 3、4 条 |
| S6 | 单条拿出来看得懂这条在讲什么，不靠上下文 | `src/lib/social/content-review.ts` 的 `standalone_understandable`（清单 v3） |
| S7 | 音乐听过一遍，且没有人声压在片子里 | 同上 `bgm_listened_no_vocals`（清单 v2） |
| S8 | 字幕短句大字，关键字落在安全区 y270 到 1248 之间 | 同上 `subtitle_short_and_large`、`safe_zone_text_in_bounds`；广告手册 C-10 ⑤ |
| S9 | logo 或水印在 | 同上 `logo_watermark_present` |
| S10 | 素材来源标注了，而且和这条内容声称的场景对得上 | 同上 `asset_provenance_labeled`、`asset_provenance_matches_claim_context` |
| S11 | CTA 链接放首评不放正文，并且带追踪参数 | 同上 `cta_in_first_comment_not_body`、`first_comment_link_has_tracking_params`；Facebook playbook 第二节 |
| S12 | 发布前用当前已发布的事实源重新核一遍，核过才放行。核不到就拦，不当成没问题 | `docs/specs/2026-11-04-social-publish-step-design-v0.2.md` §2 |
| S13 | 封面第一帧和 Story 第一帧不撞脸 | `docs/specs/2026-10-13-social-daily-agent-design.md` §3.5 |
| S14 | 走放行三条：按模板制作、价格与客户官网一致、没有敏感内容。三条都满足才由机器人放行 | `.github/merge-authorization.md`「社媒内容放行（Ray 2026-12-11）」；`docs/ledger/2026-12-11-social-content-auto-release.md`；相关单 #4191 |
| S15 | 每周整包批一次，Story、图文、Reel 放同一个包。有改动或被发前检查拦下的，单独拦下来给大瑞看 | 社媒手册 §9.1 |
| S16 | 评论和私信的自动回复只管问候和常见问题，只引导，不报价不承诺 | 社媒手册 §9.2；Facebook playbook 第六节 |
| S17 | 读回的数按平台、时间窗、样本量分开写 | SO-09 |
| S18 | 结果不明时先读平台现状和回执，确认前不重复发同一条 | SO-08 |

---

## 五、社媒：绝不允许

| # | 绝不允许 | 出处 |
|---|---|---|
| G1 | **用倒计时、「只剩几周」、「最后机会」这类催促说法。** | 社媒手册 §9.6；广告手册 C-11 ④；`docs/handoffs/2026-11-04-prompt-for-97-social-agent-next-steps.md` |
| G2 | **发只有文字、没有配图的内容。** 干巴巴的纯文字事实卡不许单独成一条 Story 或 Post | `docs/specs/2026-10-13-social-daily-agent-design.md` §3.4 第 2 条 |
| G3 | **把没核实过的说法当事实写。** 价格、天数、星级、游轮名，都得对上当前已发布的事实源 | `CLAUDE.md` §8；`docs/specs/2026-11-04-social-publish-step-design-v0.2.md` §2 与 §6 |
| G4 | **用假素材冒充真实内容。** 图库图、AI 生成的画面不能拿来当客户真实产品、真实场景 | `CLAUDE.md` §8；广告手册 C-10 ⑧ |
| G5 | **编造人设、经历、到场、资质、评价或现实关系。** 用了虚拟人物或合成画面要按平台要求披露 | 社媒手册 SO-04 |
| G6 | **用批量互动、虚假互动造热度。** | 社媒手册 SO-11 |
| G7 | **AI 自己点发布授权，或替大瑞批周包。** 发布只认大瑞本人点 | 社媒手册 §9.1；`docs/specs/2026-10-14-publishing-calendar-design.md`（绝不允许先授权再写条目） |
| G8 | **先授权、再由后台任务把条目写进包。** 那样授权指纹覆盖不到后写入的条目 | `docs/specs/2026-10-14-publishing-calendar-design.md` |
| G9 | **生产方自己填人工审核清单。** 机器核过不等于授权 | `docs/specs/2026-11-04-social-agent-weekly-loop-design-v1.md` §2.4 硬规则 |
| G10 | **自动回复里去报价、承诺、处理投诉退款或改单。** 这些一律进今日待办由人回 | 社媒手册 §9.2；Facebook playbook 第六节 |
| G11 | **把读不到的数写成 0。** | SO-09；Facebook playbook 第四节「读不到 ≠ 0」 |
| G12 | **在客户主页之外的地方代发。** 平台没有接口的地方只写草稿、交人发 | 社媒手册 §9.7 |
| G13 | **把客户私有的错题、对话原文升到共享层。** | 社媒手册 SO-12；`docs/sops/2026-11-03-crm-ai-judgement-review-rules-v1.0.md` BZ-18、R5 |

---

## 六、出处索引

审的时候要回头查原文，按这张表找。

| 文件 | 里面有什么 |
|---|---|
| `CLAUDE.md` §8 | 客户数据红线、视频只走工厂、第三方封装名、AI 不改 Meta 预算 |
| `docs/sops/2026-10-10-ads-agent-playbook-and-rules-v1.0.md` | 广告规则表（C 系列判据、RL 系列红线、E 系列口径） |
| `docs/sops/2026-10-19-social-agent-playbook-and-rules-v1.0.md` | 社媒规则表（SO 系列）、PM 2026-11-01 的决定 |
| `docs/sops/2026-10-28-social-platform-facebook-playbook-v0.1.md` | Facebook 打法、怎么量、互动边界 |
| `docs/specs/2026-10-13-social-daily-agent-design.md` | 每天内容包、值得发（worth_posting）、首帧不撞脸 |
| `docs/specs/2026-11-04-social-publish-step-design-v0.2.md` | 发前事实复核 |
| `docs/specs/2026-11-04-social-agent-weekly-loop-design-v1.md` | 每周闭环、考卷与准确率 |
| `docs/specs/2026-10-26-prescription-to-act-full-auto-design-v0.1.md` | 谁能点确认卡 |
| `src/lib/social/content-review.ts` | 机审与人审的检查键（v2、v3 清单） |
| `.github/merge-authorization.md` | 社媒内容放行三条、哪些必须大瑞亲手合 |
| `docs/PITFALLS.md` | 真实事故（D5、D6、D14 等） |

---

## 七、维护

- 这份文档**只整理已有规矩**。要加一条新规矩，先改它真正该在的那份规则文件，再回来这里补一行。
- 出处文件改名或规则编号变了，这份文档跟着改；`docs/` 里链接失效就是没过。
- 判过不过时发现的真实错例，记进 [错题本](./agent-badcase-log.md)，不在这里堆案例。
