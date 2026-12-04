// scripts/release-notes.mjs: the notes of a GitHub release (docs/releasing.md).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – plain .mjs script without types
import { newestVersion, releaseNotes, section } from '../../../scripts/release-notes.mjs';

const changelog = `# Changelog

## [Unreleased]

## [1.1.0]

### Fixes
- one

## [1.0.0]
- old
`;

describe('release notes', () => {
  it('takes the section of a version up to the next heading', () => {
    expect(section(changelog, '1.1.0')).toBe('### Fixes\n- one');
    expect(section(changelog, '1.0.0')).toBe('- old');
    expect(section(changelog, '2.0.0')).toBe('');
    expect(section(changelog, 'Unreleased')).toBe('');
  });

  it('finds the newest released version, not Unreleased', () => {
    expect(newestVersion(changelog)).toBe('1.1.0');
  });

  it('appends the VS Code section one heading level down, and only when it has content', () => {
    const vscode = '# Changelog\n\n## [1.1.0]\n\n### Added\n- x\n\n## [1.0.0]\n';
    expect(releaseNotes('1.1.0', changelog, vscode)).toBe('### Fixes\n- one\n\n## VS Code extension\n\n#### Added\n- x\n');
    expect(releaseNotes('1.0.0', changelog, vscode)).toBe('- old\n');
    expect(releaseNotes('2.0.0', changelog, vscode)).toBeUndefined();
  });

  it('the repository changelog has notes for its newest version', () => {
    const root = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
    const vscode = readFileSync(new URL('../../vscode/CHANGELOG.md', import.meta.url), 'utf8');
    expect(releaseNotes(newestVersion(root), root, vscode)).toMatch(/\S/);
  });
});
