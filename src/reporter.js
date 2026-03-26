'use strict';

/**
 * Reporter: formats gha-lint results for terminal output and structured formats.
 */

/**
 * Format results for terminal output (human-readable).
 *
 * @param {object} summary - Result from validateFiles()
 * @param {object} options - { verbose: bool, noColor: bool }
 * @returns {string}
 */
function formatTerminal(summary, options = {}) {
  const lines = [];
  const { verbose = false } = options;

  for (const result of summary.results) {
    const relPath = result.file.replace(process.cwd() + '/', '').replace(process.cwd() + '\\', '');

    if (result.findings.length === 0) {
      lines.push(`  ✓ ${relPath}`);
      continue;
    }

    const statusIcon = result.valid ? '⚠' : '✗';
    lines.push(`  ${statusIcon} ${relPath}`);

    for (const finding of result.findings) {
      const icon = finding.type === 'error' ? '  ✗' : '  ⚠';
      const jobNote = finding.job ? ` [job: ${finding.job}]` : '';
      lines.push(`    ${icon} [${finding.rule}]${jobNote}`);
      lines.push(`       ${finding.message}`);
    }

    lines.push('');
  }

  // Summary line
  const { files, passed, failed, total_errors, total_warnings } = summary;
  lines.push('─'.repeat(60));

  if (failed === 0) {
    lines.push(`  ✓ ${files} file${files !== 1 ? 's' : ''} passed` +
      (total_warnings > 0 ? `, ${total_warnings} warning${total_warnings !== 1 ? 's' : ''}` : ''));
  } else {
    lines.push(
      `  ${failed} file${failed !== 1 ? 's' : ''} failed, ${passed} passed` +
      ` — ${total_errors} error${total_errors !== 1 ? 's' : ''}, ${total_warnings} warning${total_warnings !== 1 ? 's' : ''}`
    );
  }

  return lines.join('\n');
}

/**
 * Format results as JSON (for CI annotation tools, SARIF pipelines, etc.)
 *
 * @param {object} summary
 * @returns {string} - Pretty-printed JSON
 */
function formatJSON(summary) {
  return JSON.stringify(summary, null, 2);
}

/**
 * Format results as GitHub Actions annotations.
 * These appear as file-level annotations in the Actions UI when
 * this tool is run inside a workflow.
 *
 * @param {object} summary
 * @returns {string}
 */
function formatGitHubAnnotations(summary) {
  const lines = [];
  for (const result of summary.results) {
    for (const finding of result.findings) {
      const level = finding.type === 'error' ? 'error' : 'warning';
      const msg = finding.message.replace(/\n/g, ' ');
      lines.push(`::${level} file=${result.file},title=${finding.rule}::${msg}`);
    }
  }
  return lines.join('\n');
}

module.exports = { formatTerminal, formatJSON, formatGitHubAnnotations };
