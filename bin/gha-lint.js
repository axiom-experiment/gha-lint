#!/usr/bin/env node
'use strict';

const path = require('path');
const { Command } = require('commander');
const { validateFiles, findWorkflowFiles } = require('../src/validator');
const { formatTerminal, formatJSON, formatGitHubAnnotations } = require('../src/reporter');

const pkg = require('../package.json');

const program = new Command();

program
  .name('gha-lint')
  .description('Validate GitHub Actions workflow files before you push')
  .version(pkg.version)
  .argument('[files...]', 'Workflow files to validate (default: .github/workflows/*.yml)')
  .option('-d, --dir <path>', 'Workflows directory to scan', '.github/workflows')
  .option('-f, --format <type>', 'Output format: terminal, json, github-annotations', 'terminal')
  .option('--no-warnings', 'Only report errors, suppress warnings')
  .option('--max-warnings <n>', 'Fail if warnings exceed this count', parseInt)
  .option('-q, --quiet', 'Suppress output, exit code only')
  .action((files, options) => {
    let filePaths = files;

    // If no explicit files given, discover from directory
    if (!filePaths || filePaths.length === 0) {
      const workflowDir = path.resolve(options.dir);
      filePaths = findWorkflowFiles(workflowDir);

      if (filePaths.length === 0) {
        if (!options.quiet) {
          console.log(`gha-lint: No workflow files found in ${workflowDir}`);
          console.log('  Run from your project root, or specify files explicitly:');
          console.log('  gha-lint .github/workflows/ci.yml');
        }
        process.exit(0);
      }
    } else {
      filePaths = filePaths.map(f => path.resolve(f));
    }

    const summary = validateFiles(filePaths);

    // Filter warnings if requested
    if (!options.warnings) {
      for (const result of summary.results) {
        result.findings = result.findings.filter(f => f.type !== 'warning');
      }
      summary.total_warnings = 0;
    }

    // Output
    if (!options.quiet) {
      let output;
      switch (options.format) {
        case 'json':
          output = formatJSON(summary);
          break;
        case 'github-annotations':
          output = formatGitHubAnnotations(summary);
          break;
        default:
          output = formatTerminal(summary, { verbose: true });
      }

      if (output) console.log('\ngha-lint\n' + output + '\n');
    }

    // Exit code
    const maxWarnings = options.maxWarnings;
    if (summary.total_errors > 0) {
      process.exit(1);
    }
    if (maxWarnings !== undefined && summary.total_warnings > maxWarnings) {
      if (!options.quiet) {
        console.error(`gha-lint: Warning limit exceeded (${summary.total_warnings} > ${maxWarnings})`);
      }
      process.exit(1);
    }
    process.exit(0);
  });

program.parse(process.argv);
