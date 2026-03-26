'use strict';

/**
 * Expression rules: validate GitHub Actions expression syntax (${{ }}).
 * Catches unclosed expressions, undefined contexts, and common mistakes.
 */

// Valid top-level contexts in GitHub Actions expressions
const VALID_CONTEXTS = new Set([
  'github', 'env', 'vars', 'job', 'jobs', 'steps', 'runner',
  'secrets', 'strategy', 'matrix', 'needs', 'inputs', 'outputs'
]);

/**
 * @param {object} workflow - Parsed YAML object
 * @returns {Array<{type: 'error'|'warning', rule: string, message: string, job?: string}>}
 */
function validateExpressions(workflow) {
  const findings = [];
  scanObject(workflow, '', findings, []);
  return findings;
}

/**
 * Recursively scan all string values in the YAML tree.
 */
function scanObject(obj, jobContext, findings, path) {
  if (typeof obj === 'string') {
    const exprFindings = checkExpressionString(obj, jobContext, path.join('.'));
    findings.push(...exprFindings);
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, i) => scanObject(item, jobContext, findings, [...path, i]));
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const [key, value] of Object.entries(obj)) {
      const newPath = [...path, key];
      // Track which job we're in for better error messages
      const newJobContext = path.length === 1 && path[0] === 'jobs' ? key : jobContext;
      scanObject(value, newJobContext, findings, newPath);
    }
  }
}

/**
 * @param {string} str - String value to check for expressions
 * @param {string} jobContext - Current job ID for error context
 * @param {string} pathStr - Dot-notation path for error context
 */
function checkExpressionString(str, jobContext, pathStr) {
  const findings = [];

  // Count opening and closing expression markers
  const opens = (str.match(/\$\{\{/g) || []).length;
  const closes = (str.match(/\}\}/g) || []).length;

  if (opens > closes) {
    findings.push({
      type: 'error',
      rule: 'expressions/unclosed-expression',
      message: `Unclosed expression '${str.length > 60 ? str.slice(0, 60) + '...' : str}' at ${pathStr}. Missing '}}'.`,
      job: jobContext || undefined
    });
    return findings;
  }

  if (closes > opens) {
    findings.push({
      type: 'warning',
      rule: 'expressions/extra-closing-brace',
      message: `Extra '}}' in value at ${pathStr}. May be intentional (escaped brace) or a typo.`,
      job: jobContext || undefined
    });
  }

  // Extract and analyze individual expressions
  const expressionRegex = /\$\{\{\s*(.*?)\s*\}\}/g;
  let match;
  while ((match = expressionRegex.exec(str)) !== null) {
    const expr = match[1];
    analyzeExpression(expr, pathStr, jobContext, findings);
  }

  return findings;
}

/**
 * Analyze the content of a ${{ ... }} expression.
 */
function analyzeExpression(expr, pathStr, jobContext, findings) {
  if (!expr) {
    findings.push({
      type: 'warning',
      rule: 'expressions/empty-expression',
      message: `Empty expression '\${{  }}' at ${pathStr}. Did you mean to put something here?`,
      job: jobContext || undefined
    });
    return;
  }

  // Check for context usage
  const contextMatch = expr.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\./);
  if (contextMatch) {
    const context = contextMatch[1];
    if (!VALID_CONTEXTS.has(context)) {
      findings.push({
        type: 'warning',
        rule: 'expressions/unknown-context',
        message: `Unknown context '${context}' in expression '\${{ ${expr} }}' at ${pathStr}. Valid contexts: ${[...VALID_CONTEXTS].join(', ')}.`,
        job: jobContext || undefined
      });
    }
  }

  // Warn on secrets.GITHUB_TOKEN vs github.token
  if (expr.includes('secrets.GITHUB_TOKEN') && pathStr.includes('token')) {
    findings.push({
      type: 'warning',
      rule: 'expressions/prefer-github-token',
      message: `At ${pathStr}: Consider using 'github.token' instead of 'secrets.GITHUB_TOKEN' for the built-in token. They are equivalent but 'github.token' is more idiomatic.`,
      job: jobContext || undefined
    });
  }

  // Detect common mistake: fromJson without quotes
  if (expr.includes('fromJson(') && !expr.includes("'") && !expr.includes('"')) {
    // This is a heuristic — if fromJson has a plain identifier, might be missing quotes
    const fromJsonArg = expr.match(/fromJson\(([^)]+)\)/);
    if (fromJsonArg && !fromJsonArg[1].includes('.') && !fromJsonArg[1].startsWith("'") && !fromJsonArg[1].startsWith('"')) {
      findings.push({
        type: 'warning',
        rule: 'expressions/fromjson-unquoted',
        message: `Possible unquoted literal in fromJson() at ${pathStr}: '\${{ ${expr} }}'. If this is a JSON string literal, wrap it in single quotes.`,
        job: jobContext || undefined
      });
    }
  }
}

module.exports = { validateExpressions };
