'use strict';

/**
 * Schema rules: validate required fields and structural correctness
 * of a GitHub Actions workflow file.
 */

const VALID_TOP_LEVEL_KEYS = new Set([
  'name', 'on', 'run-name', 'env', 'defaults', 'concurrency',
  'jobs', 'permissions'
]);

const VALID_TRIGGER_EVENTS = new Set([
  'push', 'pull_request', 'pull_request_target', 'workflow_dispatch',
  'workflow_call', 'workflow_run', 'schedule', 'release', 'issues',
  'issue_comment', 'label', 'milestone', 'create', 'delete', 'fork',
  'gollum', 'page_build', 'project', 'public', 'registry_package',
  'repository_dispatch', 'status', 'watch', 'deployment',
  'deployment_status', 'check_run', 'check_suite', 'merge_group',
  'pull_request_review', 'pull_request_review_comment', 'discussion',
  'discussion_comment', 'branch_protection_rule'
]);

/**
 * @param {object} workflow - Parsed YAML object
 * @param {string} filePath - Source file path for error messages
 * @returns {Array<{type: 'error'|'warning', rule: string, message: string, line?: number}>}
 */
function validateSchema(workflow, filePath) {
  const findings = [];

  if (!workflow || typeof workflow !== 'object' || Array.isArray(workflow)) {
    findings.push({
      type: 'error',
      rule: 'schema/invalid-root',
      message: 'Workflow root must be a YAML mapping (object), not an array or scalar.'
    });
    return findings;
  }

  // Required: 'on' trigger
  if (!workflow.on && !workflow['true']) {
    findings.push({
      type: 'error',
      rule: 'schema/missing-on',
      message: "Missing required field 'on'. Workflow has no trigger defined."
    });
  } else {
    // Validate trigger event names
    const onValue = workflow.on;
    if (typeof onValue === 'string') {
      if (!VALID_TRIGGER_EVENTS.has(onValue)) {
        findings.push({
          type: 'warning',
          rule: 'schema/unknown-event',
          message: `Unknown trigger event: '${onValue}'. Check for typos.`
        });
      }
    } else if (Array.isArray(onValue)) {
      for (const event of onValue) {
        if (typeof event === 'string' && !VALID_TRIGGER_EVENTS.has(event)) {
          findings.push({
            type: 'warning',
            rule: 'schema/unknown-event',
            message: `Unknown trigger event: '${event}'. Check for typos.`
          });
        }
      }
    } else if (onValue && typeof onValue === 'object') {
      for (const event of Object.keys(onValue)) {
        if (!VALID_TRIGGER_EVENTS.has(event)) {
          findings.push({
            type: 'warning',
            rule: 'schema/unknown-event',
            message: `Unknown trigger event: '${event}'. Check for typos.`
          });
        }
      }
    }
  }

  // Required: 'jobs'
  if (!workflow.jobs) {
    findings.push({
      type: 'error',
      rule: 'schema/missing-jobs',
      message: "Missing required field 'jobs'. Workflow has no jobs defined."
    });
    return findings;
  }

  if (typeof workflow.jobs !== 'object' || Array.isArray(workflow.jobs)) {
    findings.push({
      type: 'error',
      rule: 'schema/invalid-jobs',
      message: "'jobs' must be a mapping of job IDs to job configurations."
    });
    return findings;
  }

  if (Object.keys(workflow.jobs).length === 0) {
    findings.push({
      type: 'error',
      rule: 'schema/empty-jobs',
      message: "'jobs' is defined but empty. Add at least one job."
    });
  }

  // Unknown top-level keys
  for (const key of Object.keys(workflow)) {
    if (!VALID_TOP_LEVEL_KEYS.has(key)) {
      findings.push({
        type: 'warning',
        rule: 'schema/unknown-key',
        message: `Unknown top-level key: '${key}'. This may be a typo or unsupported field.`
      });
    }
  }

  return findings;
}

module.exports = { validateSchema };
