---
id: 2026-10-12-magiclab-studio-media-organization
title: MagicLab_Studio 作为主素材库的兼容整理
status: done
owner: agent
decided_on: 2026-10-12
source: session:01a12b1c-fbd6-7070-9283-0ad7952b18a6
verify_by: 2026-10-13
verify_how: 新素材入库后更新索引，并在共享 Dropbox 页核对目录和文件；既有媒体路径及大小对比 inventory-before，实际 CLI 从配置后的目录读取，不靠散落脚本自行调用付费模型。
---

用户指定的共享文件夹实际为 MagicLab_Studio。盘点 2448 个媒体文件（视频 791、图片 1587、音频 70），约 19.5 GB，包含项目资产、成片及归档，不是独立可用镜头数量。

保留既有工厂依赖的 CTS、Music、_shared 等路径；建立 00_Inbox、_industry、_catalog、横竖衍生与预览目录。临时 Magic Engine/Media Library 的登记配置和空目录已并入。素材库运行目录通过外部配置读取，客户与行业事实未写入共享代码。

根说明、分类映射、CSV 与 JSON 索引位于用户 Dropbox。20 条 CTS 视频经过真实 ffprobe 技术检测，地点和授权依然待核实。137 组同大小文件只标疑似重复，没有逐文件哈希证明，不删除。保留并核对全部 2448 个既有媒体路径及大小。

Dropbox 共享页面独立确认新增根目录以及 inventory.csv、inventory.json、duplicate-candidates.json 已出现。无需改变分享权限。未自动上传现有 19.5 GB 到 Supabase，未调用 AI 或发布；新索引不替代现有工厂审批记录，自动持续扫描和线上 ME 管理界面未实现。

用户再次明确要求实际归类后，已读取并对 2835 个文件生成 SHA-256；343 个文本/配置文件读取，PDF/表格/演示提取内容，媒体检查规格并生成代表帧。执行 108 项实际移动，根目录成为 00_Inbox、01_Platform、02_Industry、03_Enterprise、04_Published、05_Production、90_Archive、99_Catalog。Hbay 的散落文件按视觉和文档内容拆类，手机录像归入 MagicLab_Academy。139 组相同内容副本已确认；其中 10 份重复手机副本归档，未删除原片。

移动后 2827 个文件哈希一致，8 个调整过的指南、配置、索引或剪辑引用均保存原文备份。三个剪辑记录的旧原片绝对路径已更新。八条关键工厂路径通过本地兼容快捷入口验证；14 个快捷入口隐藏且只在本机保留，使用符号链接自身的 File Provider 忽略属性，逐项确认真实媒体目标的忽略属性未改变。其他 Mac 可执行同步目录内 restore_legacy_paths.mjs 恢复本地入口；不声称其他设备已经验证。

Dropbox 网页独立确认根目录只显示八类主目录及入口说明。四个空文件或无法解析的视频标记待检查，原文件保留。全部视频不是逐秒观看；媒体许可、地点和事实仍待核实。
