/**
 * When the risk gate leaves a pull request for Ray, mention him once per head.
 * The evidence is the gate comment. This file only comments.
 */
import { readFileSync } from 'node:fs'

import { decideRayMergeNotice, findGateComment, rayHoldEvidence } from './claude-signoff-request.mjs'
import { createIssueComment, listAllIssueComments } from './github.mjs'

const readToken = process.env.GITHUB_TOKEN
const postToken = process.env.REVIEW_REQUEST_TOKEN
const [owner, repo] = process.env.GITHUB_REPOSITORY.split('/')
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
const pull = event.pull_request
const pr = pull.number
const sha = pull.head.sha
const waitMs = Number(process.env.GATE_WAIT_MS ?? 6 * 60 * 1000)
const pauseMs = Number(process.env.GATE_POLL_MS ?? 15000)

async function loadComments() {
  return listAllIssueComments(readToken, owner, repo, pr)
}

const deadline = Date.now() + waitMs
let comments = await loadComments()
let gate = findGateComment(comments, sha)
while (!gate && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, pauseMs))
  comments = await loadComments()
  gate = findGateComment(comments, sha)
}

if (!gate) {
  console.log(`No risk-gate marker for PR #${pr} at ${sha}. Not mentioning Ray.`)
  process.exit(0)
}

const decision = decideRayMergeNotice({
  draft: pull.draft,
  sha,
  evidence: rayHoldEvidence(gate.body),
  bodies: comments.map((comment) => comment.body),
  number: pr,
  url: pull.html_url,
  title: pull.title,
})
console.log(`PR #${pr} ${sha}: ${decision.reason}`)
if (decision.action !== 'post') process.exit(0)

await createIssueComment(postToken, owner, repo, pr, decision.body)
console.log(`Mentioned Ray on PR #${pr} at ${sha}.`)
