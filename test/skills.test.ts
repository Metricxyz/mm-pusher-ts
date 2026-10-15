// SPDX-License-Identifier: MIT
/**
 * Guards the agent-facing `skills/` directory and the script headers it relies on:
 *  - the expected 2 skill folders exist, each SKILL.md has frontmatter, and every backtick-quoted
 *    repo-relative path in it exists on disk;
 *  - every `npx tsx … scripts/<name>.ts [--flag]` command in a skill names an existing script and
 *    only flags that script's header lists, and every backtick-quoted variable name in a skill is
 *    listed in the header of a script the skill references;
 *  - every script header under `scripts/` and `demo/*.ts` has `Flags:` and `Env:` sections, its
 *    `Env:` lists every variable the code reads, and a script that calls `sendRequested()` lists `--send`.
 * This is a documentation-integrity guard, not a wire-format test.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILLS_DIR = join(REPO_ROOT, 'skills');
// backtick-quoted repo-relative paths, e.g. `docs/u64x32.md`
const PATH_RE = /`((?:ci|docs|src|scripts|demo|test|skills|tools)\/[^`\s]+)`/g;
const COMMAND_RE = /npx tsx (?:--env-file=\S+ )?(scripts\/[\w-]+\.ts)((?: --[\w-]+)*)/g;
const VAR_RE = /\$?\b([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g;
const CODE_VAR_RE =
  /(?:requireEnv|envOr|envInt)\('([A-Z0-9_]+)'|process\.env\.([A-Z0-9_]+)|process\.env\['([A-Z0-9_]+)'\]/g;

interface Header {
  flags: Set<string>;
  env: Set<string>;
  hasFlags: boolean;
  hasEnv: boolean;
}

/** Flags and variables listed in a file's header mini-doc (`Flags:` / `Env:` sections). */
function parseHeader(file: string): Header {
  const header = readFileSync(join(REPO_ROOT, file), 'utf8').match(/\/\*\*([\s\S]*?)\*\//)?.[1];
  const lines = (header ?? '').split('\n').map((l) => l.replace(/^\s*\* ?/, ''));
  const out: Header = { flags: new Set(), env: new Set(), hasFlags: false, hasEnv: false };
  let section: 'flags' | 'env' | null = null;
  for (const line of lines) {
    const heading = line.match(/^(Flags|Env):(.*)$/);
    if (heading) {
      section = heading[1] === 'Flags' ? 'flags' : 'env';
      if (section === 'flags') out.hasFlags = true;
      else out.hasEnv = true;
      continue;
    }
    if (!line.startsWith('  ')) {
      section = null;
      continue;
    }
    const item = line.trim().split(/\s+/)[0];
    if (section === 'flags' && item.startsWith('--')) out.flags.add(item);
    if (section === 'env' && /^[A-Z][A-Z0-9_]+$/.test(item)) out.env.add(item);
  }
  return out;
}

const SCRIPT_FILES = [
  ...readdirSync(join(REPO_ROOT, 'scripts')).map((f) => `scripts/${f}`),
  ...readdirSync(join(REPO_ROOT, 'demo'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => `demo/${f}`),
];

describe('script headers', () => {
  for (const file of SCRIPT_FILES) {
    it(`${file}: Flags/Env sections list every flag and variable the code uses`, () => {
      const header = parseHeader(file);
      expect(header.hasFlags, 'Flags: section').toBe(true);
      expect(header.hasEnv, 'Env: section').toBe(true);
      const code = readFileSync(join(REPO_ROOT, file), 'utf8');
      for (const m of code.matchAll(CODE_VAR_RE)) {
        const name = m[1] ?? m[2] ?? m[3];
        expect(header.env.has(name), `${name} missing from the Env: section`).toBe(true);
      }
      if (code.includes('sendRequested()')) {
        expect(header.flags.has('--send'), '--send missing from the Flags: section').toBe(true);
      }
    });
  }
});

describe('agent skills', () => {
  const names = readdirSync(SKILLS_DIR);

  it('expected skills exist', () => {
    expect(names.sort()).toEqual(['setup-compressed-pusher', 'setup-pyth-relayer']);
  });

  for (const name of readdirSync(SKILLS_DIR)) {
    const body = readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8');

    it(`${name}: frontmatter + all referenced paths exist`, () => {
      const fm = body.match(/^---\n([\s\S]*?)\n---\n/);
      expect(fm, 'YAML frontmatter block').toBeTruthy();
      expect(fm![1]).toMatch(/^name:\s*\S+/m);
      expect(fm![1]).toMatch(/^description:\s*\S+/m);
      for (const m of body.matchAll(PATH_RE)) {
        const p = m[1].replace(/[.,;:]+$/, '');
        expect(existsSync(join(REPO_ROOT, p)), `referenced path missing: ${p}`).toBe(true);
      }
    });

    it(`${name}: commands, flags and variables match the scripts' headers`, () => {
      for (const [, script, flags] of body.matchAll(COMMAND_RE)) {
        expect(existsSync(join(REPO_ROOT, script)), `script missing: ${script}`).toBe(true);
        const header = parseHeader(script);
        for (const flag of flags.split(' ').filter(Boolean)) {
          expect(header.flags.has(flag), `${script} has no ${flag} flag`).toBe(true);
        }
      }
      const scripts = [...new Set([...body.matchAll(/scripts\/[\w-]+\.ts/g)].map((m) => m[0]))];
      const known = new Set(scripts.flatMap((s) => [...parseHeader(s).env]));
      for (const span of body.matchAll(/`([^`]+)`/g)) {
        for (const [, variable] of span[1].matchAll(VAR_RE)) {
          expect(known.has(variable), `${variable} is in no referenced script's Env:`).toBe(true);
        }
      }
    });
  }
});
