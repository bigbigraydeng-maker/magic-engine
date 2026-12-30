/** 本应用注册到 Inngest 的全部云端函数登记处（#1346）。新增函数在此追加。 */
import { webIntelligenceCapture, webIntelligenceDue, webIntelligenceTrafficDue } from './web-intelligence'
import { CLOUD_FN_PREFIX } from '../client'
import { probePing } from './probe'
import { geoRemeasureOne } from './geo-remeasure'
import { dailyPlanPostFanOut, dailyPlanPostMeasure } from './daily-plan-post-measurement'
import { dailyPlanPostStoryResolve } from './daily-plan-post-story-resolve'
import { factoryReelMeasurementAdapter } from './factory-reel-measurement-adapter'
import { flywheelSeoWeeklyFanOut, flywheelSeoSnapshotOne } from './flywheel-seo-weekly'
import { messengerBriefAfterSync } from './messenger-brief-after-sync'
import { factoryCreatomateRender } from './factory-creatomate-render'
import { knowledgeMiningRequested } from './knowledge-mining'
import { conversationInboundAutoAck } from './conversation-inbound-autoack'
import { conversionDailyPipeline } from './conversion-daily-pipeline'
import { conversationInboundDraft } from './conversation-inbound-draft'
import { conversationReplyRecontact } from './conversation-reply-recontact'
import { conversationHealthHeartbeat } from './conversation-health-heartbeat'
import { postPublishFanOut, postPublishCheck } from './seo-post-publish-monitor'
import { seoMetaCycleFanOut, seoMetaCycleRunOne } from './seo-meta-cycle'
import { seoMetaRankSamplerFanOut, seoMetaRankSamplerOne } from './seo-meta-rank-sampler'
import { competitorWatchWeeklyFanOut, competitorWatchRunOne } from './competitor-watch-weekly'
import { aiVisibilityWeeklyFanOut, aiVisibilityTrackerRunOne } from './ai-visibility-weekly'
import { reelBatchRender } from './reel-batch-render'
import { adsD3AutoPause } from './ads-d3-auto-pause'
import { leadSheetSyncFanOut, leadSheetSyncOne } from './lead-sheet-sync'
import { calendarClosureAudit } from './calendar-closure-audit'
import { prospectPoolCollect } from './prospect-pool-collect'
import { promoPlanDailyWatch } from './promo-plan-daily-watch'
import { crmFollowupStopline } from './crm-followup-stopline'
import { adBreakdownCapture } from './ad-breakdown-capture'
import { adsTrackingPreflight } from './ads-tracking-preflight'
import { adsLineSelftest } from './ads-line-selftest'
import { adsWeiqingHead } from './ads-weiqing-head'
import { adsTrackingLaunchWatch } from './ads-tracking-launch-watch'
import { adsServicePauseNotify } from './ads-service-pause-notify'
import { crmLeadFollowupDigest } from './crm-lead-followup-digest'
import { crmEnquiryDailyDigest } from './crm-enquiry-daily-digest'
import { crmFollowupProgressDaily } from './crm-followup-progress-daily'
import { crmFollowupWeeklyReport } from './crm-followup-weekly-report'
import { adsAutonomySyncFunction } from './ads-autonomy-sync'
import { adsCampaignBudgetDecrease } from './ads-campaign-budget'
import { adsO1BudgetScale } from './ads-o1-budget-scale'
import { maliangRenderCheck } from './maliang-render-check'
import { assetDualReview } from './asset-dual-review'
import { libaiCopyProvenance } from './libai-copy-provenance'
import { libaiPromptLibraryMonthly } from './libai-prompt-library-monthly'
import { simaqianReputationWeekly } from './simaqian-reputation-weekly'
import { reviewReplyDaily } from './review-reply-daily'
import { gscPageDailyFanOut, gscPageDailyPull } from './gsc-page-daily'
import { baozhengWeekly } from './baozheng-weekly'
import { distributorMonthlyStatement } from './distributor-monthly-statement'
import { gscQueryPageDailyFanOut, gscQueryPageDailyPull } from './gsc-query-page-daily'
import { toolsLabLeadFollowUp, toolsLabReportEmailReceipt } from './tools-lab-lead-followup'
import { dailyPlanAutoPublish } from './daily-plan-auto-publish'
import { youtubeStaging, youtubePublicStep } from './youtube-publish'
import { youtubeAutoStage } from './youtube-auto-stage'
import { storyLitePublish } from './story-lite-publish'
import { storyPublishActionRecorder } from './story-publish-action-recorder'
import { storyPublishActionReconcile } from './story-publish-action-reconcile'
import { storyDmWindow } from './story-dm-window'
import { telephonyVoiplineProcess, telephonyVoiplineSweep } from './telephony-voipline'
import { telephonyCallAnalysis, telephonyCallAnalysisSweep } from './telephony-analysis'
import { crmPostCallDraft } from './crm-post-call-draft'
import { planDraftFromPrescription } from './plan-draft-from-prescription'
import { crmEmailSendReceipt } from './crm-email-send-receipt'
import { zhangqianDiscovery } from './zhangqian-discovery'
import { triggeredSendWelcomeDispatch, triggeredSendWelcomeSweep } from './triggered-send-welcome-sweep'
import { triggeredSendProviderEvent } from './triggered-send-provider-event'
import { triggeredSendReconcile } from './triggered-send-reconcile'
import { crmDncReengageSweep } from './crm-dnc-reengage-sweep'
import { crmAutoCatalogue } from './crm-auto-catalogue'
import { crmLetterAutodraft } from './crm-letter-autodraft'
import { socialWeeklyDraft } from './cloud-social-weekly-draft'
import { reelScheduledGoPublic } from './cloud-reel-scheduled-go-public'
import { socialAccountAudit } from './cloud-social-account-audit'
import { socialReadbackWeekly } from './cloud-social-readback-weekly'
import { adsAudienceWeeklyProposal } from './cloud-ads-audience-weekly-proposal'
import { socialLineSelftest } from './social-line-selftest'
import { adsFrameReviewLaunch, adsFrameLaunchReadout } from './ads-frame-launch'

export const cloudFunctions = [
  promoPlanDailyWatch,
  crmFollowupStopline,
  adBreakdownCapture,
  adsTrackingPreflight,
  adsLineSelftest,
  adsWeiqingHead,
  adsTrackingLaunchWatch,
  adsServicePauseNotify,
  webIntelligenceCapture,
  webIntelligenceDue,
  webIntelligenceTrafficDue,
  probePing,
  geoRemeasureOne,
  dailyPlanPostFanOut,
  dailyPlanPostMeasure,
  dailyPlanPostStoryResolve,
  factoryReelMeasurementAdapter,
  flywheelSeoWeeklyFanOut,
  flywheelSeoSnapshotOne,
  messengerBriefAfterSync,
  factoryCreatomateRender,
  knowledgeMiningRequested,
  conversationInboundAutoAck,
  conversionDailyPipeline,
  conversationInboundDraft,
  conversationReplyRecontact,
  conversationHealthHeartbeat,
  postPublishFanOut,
  postPublishCheck,
  seoMetaCycleFanOut,
  seoMetaCycleRunOne,
  seoMetaRankSamplerFanOut,
  seoMetaRankSamplerOne,
  competitorWatchWeeklyFanOut,
  competitorWatchRunOne,
  aiVisibilityWeeklyFanOut,
  aiVisibilityTrackerRunOne,
  reelBatchRender,
  adsD3AutoPause,
  leadSheetSyncFanOut,
  leadSheetSyncOne,
  calendarClosureAudit,
  // 出海客户池后台采集：开关 PROSPECT_POOL_ENABLED 默认关；不发邮件、不填表单
  prospectPoolCollect,
  crmLeadFollowupDigest,
  crmEnquiryDailyDigest,
  crmFollowupProgressDaily,
  crmFollowupWeeklyReport,
  adsAutonomySyncFunction,
  adsCampaignBudgetDecrease,
  adsO1BudgetScale,
  adsFrameReviewLaunch,
  adsFrameLaunchReadout,
  maliangRenderCheck,
  assetDualReview,
  libaiCopyProvenance,
  libaiPromptLibraryMonthly,
  simaqianReputationWeekly,
  // 谷歌评价自动回复：每天 10:20 新西兰，只跑设置里开了的客户
  reviewReplyDaily,
  // 包拯：每周复核 AI 判客人阶段准不准（只读；总开关 BAOZHENG_ENABLED 默认关）
  baozhengWeekly,
  distributorMonthlyStatement,
  gscPageDailyFanOut,
  gscPageDailyPull,
  gscQueryPageDailyFanOut,
  gscQueryPageDailyPull,
  toolsLabLeadFollowUp,
  toolsLabReportEmailReceipt,
  dailyPlanAutoPublish,
  youtubeStaging,
  youtubePublicStep,
  youtubeAutoStage,
  storyLitePublish,
  storyPublishActionRecorder,
  storyPublishActionReconcile,
  storyDmWindow,
  telephonyVoiplineProcess,
  telephonyVoiplineSweep,
  telephonyCallAnalysis,
  crmPostCallDraft,
  telephonyCallAnalysisSweep,
  planDraftFromPrescription,
  crmEmailSendReceipt,
  zhangqianDiscovery,
  triggeredSendWelcomeDispatch,
  triggeredSendWelcomeSweep,
  // ME 自动信的回执：送达 / 退信 / 投诉写回发信账本（只认 ME 自己发的信；系统邮件的回执对不上就结束）
  triggeredSendProviderEvent,
  triggeredSendReconcile,
  // 客人自己回来找我们 → 自动解除「别再联系」（每 15 分钟；默认只演练，名单里的客户才真写）
  crmDncReengageSweep,
  crmAutoCatalogue,
  crmLetterAutodraft,
  // 社媒每周出稿编排（两个开关默认关；关着也每天写一行 disabled 回执）
  socialWeeklyDraft,
  reelScheduledGoPublic,
  socialAccountAudit,
  socialReadbackWeekly,
  // 广告「找人」每周一提议：只读台账 + 断点 + 0–2 群想试的人群，推 ME 自己人；不动任何名单和广告
  adsAudienceWeeklyProposal,
  // 社媒线六站自测 + 四平台体检（每天新西兰 07:25，只读库、推一行给 ME 自己人）
  socialLineSelftest,
]

/** 命名空间自检：所有注册函数 id 必须以 cloud- 开头（契约测试 + 运行期双保险）。 */
for (const fn of cloudFunctions) {
  if (!fn.id().startsWith(CLOUD_FN_PREFIX)) {
    throw new Error(`云端函数 id 必须以 ${CLOUD_FN_PREFIX} 开头，实际：${fn.id()}`)
  }
}
