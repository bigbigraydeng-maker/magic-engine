import type { ReactNode } from 'react'
import { CrmWorkspaceShell } from '../crm/_components/CrmWorkspaceShell'

/**
 * 客户消息是 CRM 顶部导航里的「消息」。内部管理员看到新版 CRM 外壳（同一条顶栏、同一个页头）；
 * 其他人（客户员工）`v2Only` 下原样渲染页面本身，什么都不加，和以前一模一样。
 */
export default function MessengerLayout({
  children,
  params,
}: {
  children: ReactNode
  params: { id: string }
}) {
  return (
    <CrmWorkspaceShell clientId={params.id} v2Only>
      {children}
    </CrmWorkspaceShell>
  )
}
