'use strict';

/**
 * Job-level rules: validate job structure, needs graph, steps, and runner config.
 */

/**
 * @param {object} workflow - Parsed YAML object
 * @returns {Array<{type: 'error'|'warning', rule: string, message: string, job?: string}>}
 */
function validateJobs(workflow) {
  const findings = [];
  const jobs = workflow.jobs;

  if (!jobs || typeof jobs !== 'object') return findings;

  const jobIds = new Set(Object.keys(jobs));

  for (const [jobId, job] of Object.entries(jobs)) {
    if (!job || typeof job !== 'object') {
      findings.push({
        type: 'error',
        rule: 'jobs/invalid-job',
        message: `Job '${jobId}' must be a mapping, not a scalar.`,
        job: jobId
      });
      continue;
    }

    // Required: runs-on (unless it's a reusable workflow call)
    const isReusableCall = job.uses !== undefined;
    if (!isReusableCall && !job['runs-on']) {
      findings.push({
        type: 'error',
        rule: 'jobs/missing-runs-on',
        message: `Job '${jobId}' is missing required field 'runs-on'.`,
        job: jobId
      });
    }

    // Validate needs references
    if (job.needs) {
      const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
      for (const dep of needs) {
        if (!jobIds.has(dep)) {
          findings.push({
            type: 'error',
            rule: 'jobs/dangling-needs',
            message: `Job '${jobId}' needs '${dep}', but no job with that ID exists. Stale reference?`,
            job: jobId
          });
        }
        if (dep === jobId) {
          findings.push({
            type: 'error',
            rule: 'jobs/self-needs',
            message: `Job '${jobId}' lists itself in 'needs'. This is a circular dependency.`,
            job: jobId
          });
        }
      }
    }

    // Validate steps (not required for reusable workflow calls)
    if (!isReusableCall) {
      if (!job.steps) {
        findings.push({
          type: 'warning',
          rule: 'jobs/missing-steps',
          message: `Job '${jobId}' has no 'steps' defined.`,
          job: jobId
        });
      } else if (!Array.isArray(job.steps)) {
        findings.push({
          type: 'error',
          rule: 'jobs/invalid-steps',
          message: `Job '${jobId}' 'steps' must be an array.`,
          job: jobId
        });
      } else if (job.steps.length === 0) {
        findings.push({
          type: 'warning',
          rule: 'jobs/empty-steps',
          message: `Job '${jobId}' has an empty 'steps' array.`,
          job: jobId
        });
      } else {
        // Validate individual steps
        const stepFindings = validateSteps(jobId, job.steps);
        findings.push(...stepFindings);
      }
    }

    // Reusable workflow call: cannot have 'steps' or 'runs-on'
    if (isReusableCall) {
      if (job.steps) {
        findings.push({
          type: 'error',
          rule: 'jobs/reusable-with-steps',
          message: `Job '${jobId}' uses a reusable workflow ('uses:') but also defines 'steps'. These are mutually exclusive.`,
          job: jobId
        });
      }
      if (job['runs-on']) {
        findings.push({
          type: 'error',
          rule: 'jobs/reusable-with-runs-on',
          message: `Job '${jobId}' uses a reusable workflow ('uses:') but also defines 'runs-on'. These are mutually exclusive.`,
          job: jobId
        });
      }
    }
  }

  // Detect circular needs dependencies (topological sort)
  const cycles = detectNeedsCycles(jobs);
  for (const cycle of cycles) {
    findings.push({
      type: 'error',
      rule: 'jobs/circular-needs',
      message: `Circular dependency detected in 'needs': ${cycle.join(' → ')}`
    });
  }

  return findings;
}

/**
 * @param {string} jobId
 * @param {Array} steps
 */
function validateSteps(jobId, steps) {
  const findings = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const label = step.name ? `'${step.name}'` : `step[${i + 1}]`;

    if (!step || typeof step !== 'object') {
      findings.push({
        type: 'error',
        rule: 'steps/invalid-step',
        message: `Job '${jobId}' ${label} is not a valid step object.`,
        job: jobId
      });
      continue;
    }

    // Step must have 'uses' or 'run', not both, not neither
    const hasUses = step.uses !== undefined;
    const hasRun = step.run !== undefined;

    if (!hasUses && !hasRun) {
      findings.push({
        type: 'error',
        rule: 'steps/missing-uses-or-run',
        message: `Job '${jobId}' ${label} must have either 'uses' or 'run'.`,
        job: jobId
      });
    }

    if (hasUses && hasRun) {
      findings.push({
        type: 'error',
        rule: 'steps/uses-and-run',
        message: `Job '${jobId}' ${label} has both 'uses' and 'run'. Only one is allowed.`,
        job: jobId
      });
    }

    // Uses: check for pinned version (not 'latest' or branch reference)
    if (hasUses && typeof step.uses === 'string') {
      if (step.uses.endsWith('@main') || step.uses.endsWith('@master') || step.uses.endsWith('@HEAD')) {
        findings.push({
          type: 'warning',
          rule: 'steps/unpinned-action',
          message: `Job '${jobId}' ${label} uses '${step.uses}' — pinning to a branch is not reproducible. Use a specific tag or commit SHA.`,
          job: jobId
        });
      }
      if (step.uses.endsWith('@latest')) {
        findings.push({
          type: 'warning',
          rule: 'steps/unpinned-action',
          message: `Job '${jobId}' ${label} uses '@latest' tag. This can break unexpectedly when the action updates.`,
          job: jobId
        });
      }
    }

    // 'with' requires 'uses'
    if (step.with && !hasUses) {
      findings.push({
        type: 'error',
        rule: 'steps/with-without-uses',
        message: `Job '${jobId}' ${label} has 'with' but no 'uses'. 'with' only applies to action steps.`,
        job: jobId
      });
    }
  }

  return findings;
}

/**
 * Detect circular dependencies in job needs using DFS.
 * @param {object} jobs
 * @returns {Array<Array<string>>} - Array of cycle paths
 */
function detectNeedsCycles(jobs) {
  const cycles = [];
  const visited = new Set();
  const inStack = new Set();

  function dfs(jobId, path) {
    if (inStack.has(jobId)) {
      const cycleStart = path.indexOf(jobId);
      cycles.push([...path.slice(cycleStart), jobId]);
      return;
    }
    if (visited.has(jobId)) return;

    visited.add(jobId);
    inStack.add(jobId);
    path.push(jobId);

    const job = jobs[jobId];
    if (job && job.needs) {
      const needs = Array.isArray(job.needs) ? job.needs : [job.needs];
      for (const dep of needs) {
        if (jobs[dep]) {
          dfs(dep, path);
        }
      }
    }

    path.pop();
    inStack.delete(jobId);
  }

  for (const jobId of Object.keys(jobs)) {
    if (!visited.has(jobId)) {
      dfs(jobId, []);
    }
  }

  return cycles;
}

module.exports = { validateJobs };
