/**
 * 社媒自测测试用的事实样板。客户编号、名字都是假的，跟任何真实客户无关。
 */
import { META_PAGE_SCOPES } from '@/lib/meta-oauth/client'
import type { SocialConnectionFact } from '@/lib/platform-oauth/social-onboarding'
import type { LineFacts, OrderFact, PlanFact } from '../facts'

export const NOW = new Date('2026-12-05T18:25:00.000Z') // 新西兰 2026-12-06 07:25
export const PAGE_ID = '1234567890'
export const CHANNEL_ID = 'UC' + 'a'.repeat(22)

export function iso(daysBefore: number, hours = 0): string {
  return new Date(NOW.getTime() - daysBefore * 86_400_000 - hours * 3_600_000).toISOString()
}

export function plan(over: Partial<PlanFact> = {}): PlanFact {
  return {
    id: 'plan-1',
    created_at: iso(3),
    week_start: '2026-11-30',
    status: 'draft',
    item_count: 4,
    formats: { reel: 2, story: 2 },
    readback_read: null,
    readback_as_of: null,
    ...over,
  }
}

export function order(over: Partial<OrderFact> = {}): OrderFact {
  return {
    id: 'order-1',
    status: 'in_review',
    created_at: iso(5),
    source_kind: 'uploaded',
    has_video: true,
    maliang: 'pass',
    dual_review_passed: null,
    approved: false,
    published: null,
    ...over,
  }
}

export function publicOrder(id: string, publishedDaysBefore: number, over: Partial<OrderFact> = {}): OrderFact {
  return order({
    id,
    status: 'published',
    approved: true,
    published: { platform: 'facebook', video_state: 'PUBLISHED', ref: `v-${id}`, published_at: iso(publishedDaysBefore), estimated: false },
    ...over,
  })
}

export function conn(over: Partial<SocialConnectionFact> = {}): SocialConnectionFact {
  return {
    id: 'conn-meta',
    provider: 'meta',
    purpose: 'legacy',
    account_id: PAGE_ID,
    display_name: 'Demo Page',
    status: 'active',
    scopes: [...META_PAGE_SCOPES],
    token_expiry: iso(-30),
    last_synced_at: iso(60),
    ...over,
  }
}

export function facts(over: Partial<LineFacts> = {}): LineFacts {
  return {
    client_id: 'client-a',
    client_name: 'Demo Client A',
    plans: [plan()],
    orders: [order()],
    orders_truncated: false,
    public_orders: [],
    measurements: [],
    factory_auto_order: false,
    stories: { sent_in_window: 0, last_sent_at: null },
    daily_plan_posts: { last_published_at: null },
    youtube: { last_published_at: null, published_in_window: 0 },
    social_facts: {
      instagram_handle: null,
      facebook_page_url: 'https://www.facebook.com/demo',
      tiktok_handle: null,
      facebookPublishPageId: PAGE_ID,
      youtubeChannelId: CHANNEL_ID,
    },
    connections: [conn()],
    instagram_available: false,
    plan_cadence: { daily: false, draft_weekday: 4 },
    ...over,
  }
}
