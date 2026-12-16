/**
 * The production flow of one collector run, with every outside effect injected. The Inngest function
 * is a thin wire around this; tests drive the very same code with a fake step runner.
 *
 *   disabled → one receipt, nothing touched
 *   search   → one step
 *   per site → one step each (a site that keeps throwing is counted, the run carries on)
 */

import {
  applyPlan, disabledReceipt, finalizeReceipt, maxSites, newReceipt, planSearch, processCandidate, runAllowed, tally,
} from './run'
import type { CandidateOutcome, PlanResult, PoolDeps, RunOptions } from './run'
import type { PoolReceipt } from './types'

/** The three kinds of durable step the flow uses (the Inngest function maps each to `step.run`). */
export interface StepRunner {
  plan(fn: () => Promise<PlanResult>): Promise<PlanResult>
  site(domain: string, fn: () => Promise<CandidateOutcome>): Promise<CandidateOutcome>
  mark(id: 'emit-receipt', fn: () => Promise<void>): Promise<void>
}

export interface ExecuteIo {
  step: StepRunner
  makeDeps(): PoolDeps
  /** Close the cron_run_logs row. `error` set = the run failed (shown as failed, never as "0 found"). */
  finish(receipt: PoolReceipt, error?: string): Promise<void>
  emit(receipt: PoolReceipt): Promise<void>
}

export async function executePoolRun(opts: RunOptions, io: ExecuteIo): Promise<PoolReceipt> {
  if (!runAllowed(opts)) {
    const receipt = disabledReceipt(opts)
    await io.finish(receipt)
    return receipt
  }

  const receipt = newReceipt(opts)
  const plan = await io.step.plan(async () => planSearch(io.makeDeps(), opts))
  applyPlan(receipt, plan)

  if (plan.status !== 'table_missing') {
    for (const cand of plan.candidates.slice(0, maxSites(opts))) {
      let out: CandidateOutcome
      try {
        out = await io.step.site(cand.domain, async () => processCandidate(io.makeDeps(), opts, cand))
      } catch {
        receipt.site_errors++
        continue
      }
      tally(receipt, out)
      if (out.capStopped) {
        receipt.status = 'cap_reached'
        receipt.stopped_by = 'daily spend cap'
        break
      }
    }
  }
  finalizeReceipt(receipt)

  await io.step.mark('emit-receipt', async () => io.emit(receipt))
  // Switch on but tables missing, or the whole run failed: a failed run record, not "0 found".
  const failed = receipt.status === 'failed' || (receipt.status === 'table_missing' && !opts.dryRun)
  await io.finish(receipt, failed ? `采集没跑成：${receipt.status}：${receipt.stopped_by ?? ''}` : undefined)
  return receipt
}
