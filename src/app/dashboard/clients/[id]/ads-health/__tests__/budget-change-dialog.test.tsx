import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BudgetChangeDialog from '../budget-change-dialog'

const UNIT = { level: 'adset' as const, id: '123', adAccountId: 'act_1', name: '测试组' }
const PLAN = {
  currency: 'NZD', currentCents: 20000, capHeadroomCents: 0, hoursSinceMetaUpdate: 80, notChecked: [],
  up10: { allowed: false, afterCents: null, reasons: [] },
  up20: { allowed: false, afterCents: null, reasons: [] },
  reduce: { allowed: true, minAfterCents: 16000, reasons: [] },
}
const WHAT = '把广告组 测试组 的日预算从 200.00 调到 160.00（-20%）'

function stub(status: number, body: unknown, release?: Promise<void>) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') {
      return { ok: true, status: 200, json: async () => ({ plan: PLAN, target: {}, spendGateReady: false }) }
    }
    await release
    return { ok: status < 400, status, json: async () => body }
  }))
}

async function submit() {
  fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '160' } })
  fireEvent.click(screen.getByRole('button', { name: '减到这个数' }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('出卡 ≠ 已经改了', () => {
  it('出卡后写明还没改、改的是哪一条，按钮带人去那张卡', async () => {
    stub(202, { runId: 'run-1', card: { what: WHAT } })
    const onClose = vi.fn()
    const onGoConfirm = vi.fn()
    render(<BudgetChangeDialog clientId="c" unit={UNIT} onClose={onClose} onGoConfirm={onGoConfirm} />)
    expect(await screen.findByText(/再点一次「确认」才会改。/)).toBeInTheDocument()
    expect(screen.queryByText(/点了就会改/)).not.toBeInTheDocument()
    await submit()
    expect(await screen.findByText('还没改：要再点一次「确认」才会改')).toBeInTheDocument()
    expect(screen.getByText(WHAT)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '去点确认 ↑' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onGoConfirm).toHaveBeenCalledWith('run-1')
  })

  it('出卡请求还没回来：按钮写「正在出确认卡」，不能再点也不能关掉', async () => {
    let done: () => void = () => undefined
    stub(202, { runId: 'run-1', card: { what: WHAT } }, new Promise<void>((r) => { done = r }))
    render(<BudgetChangeDialog clientId="c" unit={UNIT} onClose={vi.fn()} onGoConfirm={vi.fn()} />)
    await submit()
    expect(await screen.findByRole('button', { name: '正在出确认卡…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    done()
    expect(await screen.findByText('还没改：要再点一次「确认」才会改')).toBeInTheDocument()
  })

  it('没出成卡：写出原因，不说已出卡', async () => {
    stub(409, { error: '预算事实读不到，没有出卡。' })
    render(<BudgetChangeDialog clientId="c" unit={UNIT} onClose={vi.fn()} onGoConfirm={vi.fn()} />)
    await submit()
    expect(await screen.findByText('预算事实读不到，没有出卡。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '去点确认 ↑' })).not.toBeInTheDocument()
  })
})
