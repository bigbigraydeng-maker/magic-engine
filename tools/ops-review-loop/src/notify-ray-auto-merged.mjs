/**
 * After GitHub merges a revertible pull request, tell Ray once.
 * This file only comments. It does not merge, push, or label.
 */
import { readFileSync } from 'node:fs'

import { decideRayAutoMergedNotice } from './claude-signoff-request.mjs'
import { createIssueComment, listAllIssueComments } from './github.mjs'

const readToken = process.env.GITHUB_TOKEN
const postToken = process.env.REVIEW_REQUEST_TOKEN
const [owner, repo] = process.env.GITHUB_REPOSITORY.split('/')
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
const pull = event.pull_request
const sha = pull.merge_commit_sha || pull.head.sha

const comments = await listAllIssueComments(readToken, owner, repo, pull.number)
const decision = decideRayAutoMergedNotice({
  merged: pull.merged,
  mergedBy: pull.merged_by?.login,
  labels: (pull.labels ?? []).map((label) => label.name),
  sha,
  bodies: comments.map((comment) => comment.body),
  number: pull.number,
  url: pull.html_url,
  title: pull.title,
})
console.log(`PR #${pull.number} ${sha}: ${decision.reason}`)
if (decision.action !== 'post') process.exit(0)

await createIssueComment(postToken, owner, repo, pull.number, decision.body)
console.log(`Told Ray that PR #${pull.number} auto-merged.`)
