'use strict';

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { validateSchema } = require('./rules/schema');
const { validateJobs } = require('./rules/jobs');
const { validateExpressions } = require('./rules/expressions');
const { validateSecurity } = require('./rules/security');

/**
 * Validate a single workflow file.
 *
 * @param {string} filePath - Absolute or relative path to the .yml file
 * @returns {{
 *   file: string,
 *   valid: boolean,
 *   errors: number,
 *   warnings: number,
 *   findings: Array
 * }}
 */
function validateFile(filePath) {
  const result = {
    file: filePath,
    valid: false,
    errors: 0,
    warnings: 0,
    findings: []
  };

  // Read file
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    result.findings.push({
      type: 'error',
      rule: 'io/read-error',
      message: `Cannot read file: ${err.message}`
    });
    result.errors = 1;
    return result;
  }

  // Parse YAML
  let workflow;
  try {
    workflow = yaml.load(content, { filename: filePath });
  } catch (err) {
    result.findings.push({
      type: 'error',
      rule: 'yaml/parse-error',
      message: `YAML parse error: ${err.message}`
    });
    result.errors = 1;
    return result;
  }

  // Run all rule sets
  const allFindings = [
    ...validateSchema(workflow, filePath),
    ...(workflow && workflow.jobs ? validateJobs(workflow) : []),
    ...(workflow ? validateExpressions(workflow) : []),
    ...(workflow ? validateSecurity(workflow) : [])
  ];

  result.findings = allFindings;
  result.errors = allFindings.filter(f => f.type === 'error').length;
  result.warnings = allFindings.filter(f => f.type === 'warning').length;
  result.valid = result.errors === 0;

  return result;
}

/**
 * Validate multiple workflow files.
 *
 * @param {string[]} filePaths
 * @returns {{
 *   files: number,
 *   passed: number,
 *   failed: number,
 *   total_errors: number,
 *   total_warnings: number,
 *   results: Array
 * }}
 */
function validateFiles(filePaths) {
  const results = filePaths.map(f => validateFile(f));
  return {
    files: results.length,
    passed: results.filter(r => r.valid).length,
    failed: results.filter(r => !r.valid).length,
    total_errors: results.reduce((sum, r) => sum + r.errors, 0),
    total_warnings: results.reduce((sum, r) => sum + r.warnings, 0),
    results
  };
}

/**
 * Find all workflow files in the given directory.
 *
 * @param {string} workflowDir - Path to .github/workflows directory
 * @returns {string[]}
 */
function findWorkflowFiles(workflowDir) {
  try {
    const files = fs.readdirSync(workflowDir);
    return files
      .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))
      .map(f => path.join(workflowDir, f));
  } catch (err) {
    return [];
  }
}

module.exports = { validateFile, validateFiles, findWorkflowFiles };
