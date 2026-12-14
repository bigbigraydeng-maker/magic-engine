/**
 * Search profile: Chinese export SMEs, freight forwarders and overseas-warehouse
 * operators (ME's own outreach). All market-specific knowledge lives here, not in
 * the collector code: a different market means a different profile file.
 * No company names or contacts belong in this file (public repo).
 */

import type { PoolProfile } from '../types'

export const CN_EXPORT_PROFILE: PoolProfile = {
  poolKey: 'cn-export',
  // Search area: Google HK + Simplified Chinese. The live dry run must show >=5 company-owned
  // sites out of 3 queries, otherwise change the query styles or the source.
  search: { locationCode: 2344, languageCode: 'zh-CN', googleDomain: 'google.com.hk', depth: 10 },
  // Query styles picked 2026-12-05 by hand-comparing Google HK result pages. The first live trial
  // used broad phrases ("外贸出口 工厂 + city") and got mostly news, job and platform pages.
  // Asking for a legal-name fragment or an English factory self-description finds far more
  // company websites.
  categories: [
    {
      type: 'exporter',
      terms: ['small appliance', 'LED lighting', 'furniture', 'kitchenware', 'outdoor products', 'pet products', 'hardware tools', 'toys'],
      templates: ['OEM ODM {term} factory {place} about us Co., Ltd'],
      places: ['Foshan', 'Shenzhen', 'Zhongshan', 'Ningbo', 'Dongguan', 'Guangzhou', 'Yiwu', 'Hangzhou', 'Xiamen', 'Qingdao', 'Suzhou'],
    },
    {
      type: 'forwarder',
      terms: ['国际货运代理有限公司', '国际物流有限公司', '跨境物流有限公司'],
      templates: ['{place} {term} 联系我们'],
    },
    {
      type: 'overseas_warehouse',
      terms: ['美国海外仓 一件代发', '欧洲海外仓 一件代发', '海外仓 一件代发'],
      templates: ['{term} {place} 有限公司 联系我们'],
    },
  ],
  places: ['深圳', '广州', '东莞', '义乌', '宁波', '上海', '青岛', '厦门', '杭州', '苏州'],
  excludedHosts: [
    // marketplaces and B2B platforms
    'alibaba.com', '1688.com', 'made-in-china.com', 'aliexpress.com', 'taobao.com', 'tmall.com', 'jd.com',
    'amazon.com', 'ebay.com', 'globalsources.com', 'dhgate.com', 'indiamart.com', 'tradekey.com', 'ec21.com',
    'cantonfair.org.cn', 'hc360.com', 'china.cn', 'b2b168.com', 'toocle.com', 'goldsupplier.com',
    'fobshanghai.com', 'hktdc.com',
    // trade-data sellers, bidding sites, fairs, trade news and company lists seen in trial results
    'tradeatlas.com', 'volza.com', 'importinfo.com', 'importgenius.com', 'sourceready.com', 'zbqzw.cn',
    'ciff-gz.com', 'cifnews.com', 'cls.cn', 'nvoccs.cn', 'nbeport.com', 'forwardercenter.com', 'kuajing84.com',
    // search, social, encyclopaedias, news, Q&A
    'baidu.com', 'google.com', 'bing.com', 'zhihu.com', 'weibo.com', 'qq.com', 'sohu.com', 'sina.com.cn',
    '163.com', 'douban.com', 'bilibili.com', 'xiaohongshu.com', 'douyin.com', 'linkedin.com', 'facebook.com',
    'instagram.com', 'youtube.com', 'twitter.com', 'x.com', 'wikipedia.org', 'wikimedia.org', 'xinhuanet.com',
    'people.com.cn', 'cctv.com', 'toutiao.com', 'csdn.net', 'cnblogs.com', 'juejin.cn', 'github.com',
    // jobs, company registries, yellow pages
    '58.com', '51job.com', 'zhaopin.com', 'liepin.com', 'indeed.com', 'glassdoor.com', 'qcc.com',
    'tianyancha.com', 'aiqicha.com', '11467.com', '114so.com', 'yellowpages.com', 'dnb.com', 'zhipin.com',
    'izhanchi.com',
    // forwarding / logistics marketplaces and aggregators
    'freightos.com', 'flexport.com', 'cargowise.com', '17track.net', 'ship66.com',
  ],
  excludedSuffixes: ['.gov.cn', '.edu.cn', '.gov', '.edu', '.mil', '.ac.cn', '.org.cn'],
  excludedHostFragments: ['expo', 'exhibition', 'zhanhui', 'fair.', 'directory', 'yellowpage', 'baike'],
  chinaSignals: [
    /ICP\s*备/,
    /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼]ICP/,
    /\b(?:Shenzhen|Guangzhou|Foshan|Zhongshan|Dongguan|Yiwu|Ningbo|Shanghai|Qingdao|Xiamen|Hangzhou|Suzhou|China|PRC)\b/i,
    /深圳|广州|佛山|中山|东莞|义乌|宁波|上海|青岛|厦门|杭州|苏州|中国/,
  ],
  exportSignals: [
    /出口|外贸|跨境|海外|国际物流|货代|海运|空运|海外仓|报关|集装箱|FBA/,
    /\b(?:export|exporter|OEM|ODM|forwarder|freight|shipping|logistics|warehouse|fulfil?lment|customs)\b/i,
  ],
  largeCompanySignals: [
    /上市公司|股票代码|世界\s*500\s*强|A股|港交所|纳斯达克|纽交所/,
    /\b(?:NYSE|NASDAQ|Fortune\s*500|stock\s*code|listed\s+company|publicly\s+traded)\b/i,
  ],
  recordBusinessEmail: true,
  roleMailboxPrefixes: [
    'info', 'sales', 'sale', 'contact', 'contactus', 'service', 'support', 'hello', 'enquiry', 'inquiry',
    'export', 'business', 'biz', 'bd', 'marketing', 'office', 'mail', 'cs', 'order', 'orders', 'trade',
    'overseas', 'global', 'cargo', 'ops',
  ],
  // Phrases meaning "do not send us solicitations". The list cannot be complete, so the page
  // says "no refusal statement found", never "the company agreed".
  refusalPhrases: [
    '谢绝推销', '谢绝广告', '拒绝推销', '拒绝广告', '不接受推销', '不接受广告', '请勿推销', '请勿发送广告',
    '不接受未经请求', '拒收广告', '不欢迎推销', '谢绝销售',
    'no soliciting', 'no solicitation', 'no unsolicited', 'do not send unsolicited', 'no cold email',
    'no cold call', 'no sales calls', 'unsolicited commercial', 'unsolicited offers', 'no marketing emails',
  ],
  aboutHints: ['about', 'aboutus', 'about-us', 'company', 'profile', 'guanyu', '关于', '公司简介', '企业简介', '走进'],
  contactHints: ['contact', 'contactus', 'contact-us', 'lianxi', 'connect', '联系', '联络'],
}
