import type { NavSection } from './shell/nav-active'

export const ADMIN_SECTIONS: NavSection[] = [
  {
    title: '今天',
    items: [
      { key: 'overview', label: 'Overview', mark: 'OV', href: '/dashboard' },
      { key: 'today', label: '今日待办', mark: 'TD', href: '/dashboard/today' },
      { key: 'factory', label: '视频工厂', mark: 'VF', href: '/dashboard/factory' },
    ],
  },
  {
    title: '等你点头',
    items: [
      { key: 'ad-approval', label: '等你点头的广告', mark: 'OK', href: '/dashboard/ad-approval' },
      { key: 'kernel-approvals', label: '等你点头的动作', mark: 'KA', href: '/dashboard/kernel-approvals' },
      { key: 'launch-signoff', label: '上线签字', mark: 'SG', href: '/dashboard/launch-signoff' },
    ],
  },
  {
    title: '客户',
    items: [{ key: 'clients', label: 'Clients', mark: 'CL', href: '/dashboard/clients' }],
  },
  {
    title: '数据与报告',
    items: [
      { key: 'reports', label: 'Reports', mark: 'RP', href: '/dashboard/reports' },
      { key: 'conversions', label: '转化', mark: 'CV', href: '/dashboard/conversions' },
      { key: 'voice', label: '电话', mark: 'VO', href: '/dashboard/voice' },
      { key: 'flywheel', label: 'Flywheel', mark: 'FW', href: '/dashboard/admin/flywheel' },
    ],
  },
  {
    title: '系统',
    collapsed: true,
    items: [
      { key: 'workflows-health', label: '自动任务健康', mark: 'WH', href: '/dashboard/workflows-health' },
      { key: 'cron-health', label: 'Cron Health', mark: 'CH', href: '/dashboard/admin/cron-health' },
      { key: 'ai-gateway', label: 'AI Gateway', mark: 'AG', href: '/dashboard/admin/ai-gateway' },
      { key: 'mcp-keys', label: 'MCP Keys', mark: 'MK', href: '/dashboard/admin/mcp-keys' },
      { key: 'team-memory', label: '团队工作记忆', mark: 'TM', href: '/dashboard/team-memory' },
      { key: 'learning', label: 'Agent 学习库', mark: 'LB', href: '/dashboard/learning' },
      { key: 'ad-engine', label: '广告经验', mark: 'AE', href: '/dashboard/ad-engine' },
      { key: 'agents-docs', label: 'Agent 与手册', mark: 'AD', href: '/dashboard/admin/agents' },
      { key: 'industry-baselines', label: 'Industry Baselines', mark: 'IB', href: '/dashboard/industry-baselines' },
      { key: 'viral-references', label: 'Viral References', mark: 'VR', href: '/dashboard/admin/viral-references' },
    ],
  },
  {
    title: '其他业务',
    collapsed: true,
    items: [
      { key: 'mtc-overview', label: 'MTC Overview', mark: 'MC', href: '/dashboard/admin/mtc-overview' },
      { key: 'distributors', label: 'Magic Network', mark: 'MN', href: '/dashboard/admin/distributors' },
      { key: 'prospecting', label: 'Prospecting', mark: 'PS', href: '/dashboard/admin/prospecting' },
      { key: 'user-console', label: 'User Console', mark: 'UC', href: '/dashboard/admin/users' },
      { key: 'commerce', label: '选品工作台', mark: 'PI', href: '/dashboard/commerce' },
      { key: 'product-map', label: 'ME2 产品地图', mark: 'PM', href: '/dashboard/me2/product-map' },
    ],
  },
]