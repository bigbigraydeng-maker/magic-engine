/**
 * 电话后要发的信：电话聊上了、答应了客人下一步，AI 已经起草好的信在这里等员工看过放行。
 * 这一页只是个壳；名单、放行、「不发了」都在接口里做鉴权和复核（/api/clients/[id]/crm/post-call-letters）。
 */

import { PostCallLetterBoard } from '../_components/letters/PostCallLetterBoard'

export default function PostCallLettersPage({ params }: { params: { id: string } }): JSX.Element {
  return <PostCallLetterBoard clientId={params.id} />
}
