'use strict';

const path = require('path');
const { validateFile, validateFiles } = require('../src/validator');

// Simple assertion helper
let passed = 0;
let failed = 0;
const errors = [];

function assert(condition, testName, details = '') {
  if (condition) {
    console.log(`  ✓ ${testName}`);
    passed++;
  } else {
    console.error(`  ✗ ${testName}${details ? ': ' + details : ''}`);
    failed++;
    errors.push(testName);
  }
}

function section(name) {
  console.log(`\n[${name}]`);
}

// ─── Fixtures ────────────────────────────────────────────────────────────────
const validFile = path.join(__dirname, 'fixtures/valid-workflow.yml');
const invalidFile = path.join(__dirname, 'fixtures/invalid-workflow.yml');
const securityFile = path.join(__dirname, 'fixtures/security-workflow.yml');

// ─── Test Suite ──────────────────────────────────────────────────────────────

section('Valid Workflow');
{
  const result = validateFile(validFile);
  assert(result.valid === true, 'valid workflow passes with no errors');
  assert(result.errors === 0, 'valid workflow has 0 errors');
  assert(result.findings.every(f => f.type !== 'error'), 'no error-level findings');
}

section('Invalid Workflow');
{
  const result = validateFile(invalidFile);
  assert(result.valid === false, 'invalid workflow fails validation');
  assert(result.errors > 0, 'invalid workflow has errors');

  const ruleNames = result.findings.map(f => f.rule);

  assert(
    ruleNames.includes('jobs/dangling-needs'),
    'detects dangling needs reference',
    `rules found: ${ruleNames.join(', ')}`
  );
  assert(
    ruleNames.includes('steps/missing-uses-or-run'),
    'detects step missing uses and run',
    `rules found: ${ruleNames.join(', ')}`
  );
  assert(
    ruleNames.includes('steps/unpinned-action'),
    'detects unpinned @main action reference',
    `rules found: ${ruleNames.join(', ')}`
  );
  assert(
    ruleNames.includes('security/script-injection'),
    'detects script injection vulnerability',
    `rules found: ${ruleNames.join(', ')}`
  );
}

section('Security Checks');
{
  const result = validateFile(securityFile);
  const ruleNames = result.findings.map(f => f.rule);

  assert(
    ruleNames.includes('security/pull-request-target-checkout'),
    'detects pull_request_target + checkout of PR head (critical)',
    `rules found: ${ruleNames.join(', ')}`
  );
  assert(
    ruleNames.includes('security/write-all-permissions'),
    'detects write-all permissions',
    `rules found: ${ruleNames.join(', ')}`
  );
}

section('Schema Validation');
{
  // Inline test: missing 'on' field
  const { validateSchema } = require('../src/rules/schema');
  const missingOn = { jobs: { test: { 'runs-on': 'ubuntu-latest', steps: [] } } };
  const findings = validateSchema(missingOn);
  const ruleNames = findings.map(f => f.rule);
  assert(
    ruleNames.includes('schema/missing-on'),
    'detects missing on: trigger'
  );

  // Missing jobs
  const missingJobs = { on: 'push' };
  const findings2 = validateSchema(missingJobs);
  assert(
    findings2.some(f => f.rule === 'schema/missing-jobs'),
    'detects missing jobs:'
  );

  // Unknown top-level key
  const unknownKey = { on: 'push', jobs: {}, totally_made_up_key: true };
  const findings3 = validateSchema(unknownKey);
  assert(
    findings3.some(f => f.rule === 'schema/unknown-key'),
    'detects unknown top-level keys'
  );
}

section('Job Graph Validation');
{
  const { validateJobs } = require('../src/rules/jobs');

  // Circular dependency
  const circular = {
    jobs: {
      a: { 'runs-on': 'ubuntu-latest', needs: 'b', steps: [] },
      b: { 'runs-on': 'ubuntu-latest', needs: 'a', steps: [] }
    }
  };
  const findings = validateJobs(circular);
  assert(
    findings.some(f => f.rule === 'jobs/circular-needs'),
    'detects circular needs dependency'
  );

  // Self-referential needs
  const selfNeeds = {
    jobs: {
      a: { 'runs-on': 'ubuntu-latest', needs: 'a', steps: [] }
    }
  };
  const findings2 = validateJobs(selfNeeds);
  assert(
    findings2.some(f => f.rule === 'jobs/self-needs'),
    'detects self-referential needs'
  );

  // Reusable workflow with steps (invalid)
  const reusableWithSteps = {
    jobs: {
      a: {
        uses: 'org/repo/.github/workflows/shared.yml@main',
        steps: [{ run: 'echo hello' }]
      }
    }
  };
  const findings3 = validateJobs(reusableWithSteps);
  assert(
    findings3.some(f => f.rule === 'jobs/reusable-with-steps'),
    'detects reusable workflow with steps (mutually exclusive)'
  );
}

section('Expression Validation');
{
  const { validateExpressions } = require('../src/rules/expressions');

  // Unclosed expression
  const unclosed = {
    on: 'push',
    jobs: {
      a: {
        'runs-on': 'ubuntu-latest',
        steps: [{ run: 'echo ${{ github.ref' }]
      }
    }
  };
  const findings = validateExpressions(unclosed);
  assert(
    findings.some(f => f.rule === 'expressions/unclosed-expression'),
    'detects unclosed ${{ expression'
  );

  // Unknown context
  const unknownCtx = {
    on: 'push',
    jobs: {
      a: {
        'runs-on': 'ubuntu-latest',
        steps: [{ run: 'echo ${{ notacontext.foo }}' }]
      }
    }
  };
  const findings2 = validateExpressions(unknownCtx);
  assert(
    findings2.some(f => f.rule === 'expressions/unknown-context'),
    'detects unknown expression context'
  );
}

section('validateFiles() Aggregation');
{
  const summary = validateFiles([validFile, invalidFile]);
  assert(summary.files === 2, 'counts files correctly');
  assert(summary.passed === 1, 'counts passed files correctly');
  assert(summary.failed === 1, 'counts failed files correctly');
  assert(summary.total_errors > 0, 'aggregates total errors');
}

section('Missing File Handling');
{
  const result = validateFile('/nonexistent/path/workflow.yml');
  assert(result.valid === false, 'non-existent file returns invalid');
  assert(result.findings.some(f => f.rule === 'io/read-error'), 'reports read error for missing file');
}

// ─── Final Report ─────────────────────────────────────────────────────────────
console.log('\n' + '─'.repeat(50));
const total = passed + failed;
if (failed === 0) {
  console.log(`\n  ✓ All ${total} tests passed\n`);
  process.exit(0);
} else {
  console.error(`\n  ✗ ${failed} of ${total} tests failed`);
  console.error('  Failed tests:');
  for (const e of errors) {
    console.error(`    - ${e}`);
  }
  console.error('');
  process.exit(1);
}
