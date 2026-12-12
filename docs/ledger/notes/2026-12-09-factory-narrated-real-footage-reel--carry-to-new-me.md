# 视频工厂「配音版实拍 Reel」：搬到新版要带走什么

来源：198 号窗口，2026-12-09。老版工厂为 CTS 补的 5 处能力，都写成了不含客户内容的共享规则 + 客户配置。

## 要带走的规则（纯函数，可直接搬）
- 配音版 props 校验：`scripts/factory-worker/engines/remotion/src/montage.ts` 的 `checkModeLimits` / `checkShots` / `isNarrated`（镜头拍数合计 = 总拍数、相邻镜头不重复、绑标签字幕覆盖的镜头必须是该标签、最长 45 秒、第一条字幕第 0 拍）。
- 音乐压低算法：`MontageReel.tsx` 的 `duckAt`（字幕时段压到设定倍数，前后 6 帧渐变）。
- logo 全程常驻且画在片尾淡出层之上。
- 配音稿检查与字幕时间轴：`scripts/factory-worker/tools/elevenlabs-voiceover.mjs` 的 `parsePolicy` / `checkScript` / `captionsFromAlignment` / `snapCaptionsToBeats`。
- 图库实拍来源登记：`scripts/factory-worker/tools/stage-licensed-stock.mjs` 的 `validateProvenance`（拒 BY-SA、非商用；固定 `price_endorsement: false`）。

## 要带走的客户配置
- CTS：`MagicLab_Studio/03_Enterprise/CTS/brandkit/factory_profile.json` 的 `narration` 段（英文、Sam 新西兰声音、禁 japan、不写价格、字幕至少 2.5 秒、logo 全程）。新版里应进该客户的配置表，不进共享代码。

## 新版需要补、老版没做的
- 渲染时核对图库素材旁的来源登记文件（老版只在入库时写，出片机没核；要核得改出片机主文件，属 A 级）。
- 配音生成目前是本机命令行，没进 Inngest；新版应做成「批准事件 → 生成 → 回执」。
