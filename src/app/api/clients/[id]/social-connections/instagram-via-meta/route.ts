import { NextRequest, NextResponse } from 'next/server'
import { requireOnboardingClientAccess } from '@/lib/auth/client-access'
import { projectFactoryConfig } from '@/lib/factory/client-config'
import { instagramViaMetaState, readPageInstagramAccount, type PageInstagramRead } from '@/lib/meta/instagram-link'
import { getStoredPageToken } from '@/lib/meta/token-manager'
import { META_INSTAGRAM_SCOPES } from '@/lib/meta-oauth/client'
import { listSocialConnectionFacts } from '@/lib/platform-oauth/connection-store'
import { missingScopes } from '@/lib/platform-oauth/scope-drop'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

/**
 * Facebook 卡上那行「Instagram 能不能经这个主页发」。跟 /social-connections 不同，这里会实时问一次 Meta
 * （主页绑没绑专业号只有 Meta 知道）；只读，不发布、不续期、不改任何记录，回给页面的不含任何凭据。
 */
export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const access = await requireOnboardingClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const { data, error } = await supabaseAdmin.from('clients').select('factory_config').eq('id', params.id).maybeSingle()
    if (error) throw new Error('Client facts unavailable')
    if (!data) return NextResponse.json({ error: 'Client not found' }, { status: 404 })
    const target = projectFactoryConfig(data.factory_config).publish_target
    const pageId = target?.platform === 'facebook' ? target.page_id : null
    const readAt = new Date().toISOString()
    if (!pageId) return NextResponse.json({ ...instagramViaMetaState({ scopes: undefined, read: null }), readAt }, { headers: NO_STORE })
    const row = (await listSocialConnectionFacts(params.id))
      .find(fact => fact.provider === 'meta' && fact.status !== 'revoked' && fact.account_id === pageId)
    const scopes: unknown = row ? row.scopes : undefined
    const read = await readIfGranted(params.id, pageId, scopes)
    return NextResponse.json({ ...instagramViaMetaState({ scopes, read }), readAt }, { headers: NO_STORE })
  } catch {
    return NextResponse.json({ error: '暂时读不到 Instagram 状态，请稍后重试。' }, { status: 503, headers: NO_STORE })
  }
}

/** 权限齐了才去问 Meta；缺权限时不用问，拿不到凭据时问不了（结论都不会是「可以发布」）。 */
async function readIfGranted(clientId: string, pageId: string, scopes: unknown): Promise<PageInstagramRead | null> {
  if (scopes === undefined) return null
  const missing = missingScopes(scopes, META_INSTAGRAM_SCOPES)
  if (missing === null || missing.length > 0) return null
  const token = await getStoredPageToken(clientId, pageId)
  if (!token) return { kind: 'unreadable', reason: 'no_page_token' }
  const read = await readPageInstagramAccount({ pageId, accessToken: token })
  if (read.kind === 'unreadable') console.warn('[instagram-via-meta] page read unreadable', { reason: read.reason })
  return read
}
