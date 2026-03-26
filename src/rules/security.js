'use strict';

/**
 * Security rules: detect dangerous patterns in GitHub Actions workflows.
 * Focuses on script injection, privilege escalation, and unsafe triggers.
 */

// Contexts that contain attacker-controllable data (untrusted input)
const UNTRUSTED_CONTEXTS = [
  'github.event.issue.title',
  'github.event.issue.body',
  'github.event.pull_request.title',
  'github.event.pull_request.body',
  'github.event.pull_request.head.ref',
  'github.event.pull_request.head.label',
  'github.event.pull_request.head.repo.default_branch',
  'github.event.comment.body',
  'github.event.review.body',
  'github.event.pages.*.page_name',
  'github.event.commits.*.message',
  'github.event.head_commit.message',
  'github.event.head_commit.author.email',
  'github.event.head_commit.author.name',
  'github.event.pusher.email',
  'github.event.pusher.name',
  'github.event.workflow_run.head_commit.message',
  'github.event.workflow_run.head_repository.description',
  'github.event.workflow_run.head_branch',
  'github.event.discussion.title',
  'github.event.discussion.body',
  'github.ref_name',
  'github.head_ref',
  'github.event.label.name'
];

/**
 * @param {object} workflow - Parsed YAML object
 * @returns {Array<{type: 'error'|'warning', rule: string, message: string, job?: string}>}
 */
function validateSecurity(workflow) {
  const findings = [];
  const jobs = workflow.jobs;

  if (!jobs || typeof jobs !== 'object') return findings;

  // Check pull_request_target with checkout of PR code
  const hasPullRequestTarget = hasTrigger(workflow, 'pull_request_target');

  for (const [jobId, job] of Object.entries(jobs)) {
    if (!job || !job.steps || !Array.isArray(job.steps)) continue;

    const checksOutPrCode = jobCheckoutsUntrustedCode(job.steps);

    // pull_request_target + checkout of PR head = critical risk
    if (hasPullRequestTarget && checksOutPrCode.detected) {
      findings.push({
        type: 'error',
        rule: 'security/pull-request-target-checkout',
        message: `CRITICAL: Job '${jobId}' uses 'pull_request_target' trigger AND checks out PR code (${checksOutPrCode.evidence}). This allows attackers to run arbitrary code with repository write permissions. See: https://securitylab.github.com/research/github-actions-untrusted-input/`,
        job: jobId
      });
    }

    // Scan run steps for script injection patterns
    for (let i = 0; i < job.steps.length; i++) {
      const step = job.steps[i];
      if (!step || !step.run || typeof step.run !== 'string') continue;

      const label = step.name ? `'${step.name}'` : `step[${i + 1}]`;
      const injectionFindings = checkScriptInjection(step.run, jobId, label);
      findings.push(...injectionFindings);
    }

    // Check for overly broad permissions at job level
    if (job.permissions && job.permissions === 'write-all') {
      findings.push({
        type: 'warning',
        rule: 'security/write-all-permissions',
        message: `Job '${jobId}' uses 'permissions: write-all'. Prefer explicit, minimal permissions (e.g., 'contents: read').`,
        job: jobId
      });
    }
  }

  // Check for write-all at workflow level
  if (workflow.permissions === 'write-all') {
    findings.push({
      type: 'warning',
      rule: 'security/write-all-permissions',
      message: `Workflow uses 'permissions: write-all'. Prefer explicit, minimal permissions.`
    });
  }

  return findings;
}

/**
 * Check if a run step contains expressions that embed untrusted input directly.
 */
function checkScriptInjection(runScript, jobId, stepLabel) {
  const findings = [];

  for (const untrustedCtx of UNTRUSTED_CONTEXTS) {
    // Look for ${{ github.event.issue.title }} style patterns inside run: steps
    const escapedCtx = untrustedCtx.replace(/\./g, '\\.').replace(/\*/g, '[^.]+');
    const pattern = new RegExp(`\\$\\{\\{\\s*${escapedCtx}\\s*\\}\\}`, 'i');

    if (pattern.test(runScript)) {
      findings.push({
        type: 'error',
        rule: 'security/script-injection',
        message: `Job '${jobId}' ${stepLabel}: Potential script injection — '${{ ${untrustedCtx} }}' is embedded directly in a run step. An attacker can inject arbitrary shell commands. Use an environment variable instead: set 'env: VALUE: ${{ ${untrustedCtx} }}' and reference '$VALUE' in the script.`,
        job: jobId
      });
    }
  }

  return findings;
}

/**
 * Detect if a job's steps check out untrusted (PR head) code.
 */
function jobCheckoutsUntrustedCode(steps) {
  for (const step of steps) {
    if (!step || !step.uses || typeof step.uses !== 'string') continue;
    if (!step.uses.startsWith('actions/checkout')) continue;

    const withBlock = step.with || {};
    const ref = withBlock.ref;
    if (!ref) continue;

    const refStr = typeof ref === 'string' ? ref : String(ref);

    if (
      refStr.includes('github.event.pull_request.head.sha') ||
      refStr.includes('github.event.pull_request.head.ref') ||
      refStr.includes('github.head_ref')
    ) {
      return {
        detected: true,
        evidence: `actions/checkout with ref: ${refStr}`
      };
    }
  }
  return { detected: false };
}

/**
 * Check if a workflow has a specific trigger event.
 */
function hasTrigger(workflow, eventName) {
  const on = workflow.on;
  if (!on) return false;
  if (typeof on === 'string') return on === eventName;
  if (Array.isArray(on)) return on.includes(eventName);
  if (typeof on === 'object') return eventName in on;
  return false;
}

module.exports = { validateSecurity };
