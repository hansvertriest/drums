import { describe, expect, it } from 'vitest';
import type { CodeModel, ModelElement } from '../ports/code-model.js';
import { elementMarkdown } from './model.js';

const element = (fields: Partial<ModelElement> & Pick<ModelElement, 'kind' | 'id'>): ModelElement => ({
  dependsOn: [],
  symbols: [],
  files: [],
  implementations: [],
  uses: [],
  undeclared: [],
  unused: [],
  ...fields,
});

const paging = element({
  kind: 'mechanic',
  id: 'paging',
  responsibility: 'Cut lists into pages.',
  hides: 'The cursor format.',
  dependsOn: ['item', 'clock'],
  home: 'src/p.ts#Pager',
  symbols: ['src/p.ts#Pager', 'src/p.ts#Pager.page', 'src/q.ts'],
  files: ['src/p.ts', 'src/q.ts'],
  implementations: ['src/api.ts#list'],
  uses: ['item', 'cache'],
  undeclared: ['cache'],
  unused: ['clock'],
  design: { status: 'differs', differences: [{ field: 'hides', design: 'The page size.', code: 'The cursor format.' }] },
});
const item = element({ kind: 'entity', id: 'item', holds: 'One row.', invariants: ['id is unique'], uses: [], symbols: ['src/i.ts#Item'], design: { status: 'built' } });
const audit = element({ kind: 'mechanic', id: 'audit', responsibility: 'Log every change.', design: { status: 'planned' } });
const search = element({ kind: 'mechanic', id: 'search', responsibility: 'Find items.', dependsOn: ['paging'], uses: ['paging'], symbols: ['src/s.ts#find'] });

const model: CodeModel = {
  mechanisms: [paging, search, audit],
  entities: [item],
  warnings: [{ type: 'undeclared-dependency', id: 'paging', message: 'paging uses cache' }, { type: 'other', id: 'item', message: 'not mine' }],
  design: {
    counts: { planned: 1, built: 1, differs: 1, untracked: 1 },
    rules: [{ id: 'r1', text: 'Pages are stable.', appliesTo: ['paging'] }],
    openQuestions: [{ id: 'q1', question: 'Cursor or offset?', options: ['cursor', 'offset'], affects: ['paging'] }],
  },
};

describe('elementMarkdown', () => {
  it('gives a tagged mechanic in full: fields, design, dependencies, code and its own warnings', () => {
    expect(elementMarkdown('api', paging, model)).toBe(
      [
        '## mechanic `paging` in api',
        '',
        '- responsibility: Cut lists into pages.',
        '- hides: The cursor format.',
        '- dependsOn: item, clock',
        '- home: `src/p.ts#Pager`',
        '',
        '### Design: differs',
        '- hides: design "The page size.", code "The cursor format."',
        '- rule r1: Pages are stable.',
        '- open question q1: Cursor or offset? (cursor / offset)',
        '',
        '### Dependencies',
        '- uses: item, cache',
        '- undeclared (used, not in @dependsOn): cache',
        '- unused (in @dependsOn, never used): clock',
        '- used by: search',
        '',
        '### Symbols (3)',
        '- `src/p.ts`: `Pager`, `Pager.page`',
        '- `src/q.ts` (top level)',
        '',
        '### Implementations (1)',
        '- `src/api.ts#list`',
        '',
        '### Warnings',
        '- undeclared-dependency: paging uses cache',
      ].join('\n'),
    );
  });

  it('gives an entity its holds and invariants', () => {
    const text = elementMarkdown('api', item, model);
    expect(text).toMatch(/^## entity `item` in api\n\n- holds: One row\.\n- invariant: id is unique\n- dependsOn: \(none\)/);
    expect(text).toMatch(/### Implementations \(0\)\n\(none\)/);
    expect(text).toMatch(/- used by: paging/);
  });

  it('says a planned element has no code yet, and stops there', () => {
    const text = elementMarkdown('api', audit, model);
    expect(text).toMatch(/### Design: planned/);
    expect(text.endsWith('No code is tagged with this id yet.')).toBe(true);
    expect(text).not.toMatch(/### Symbols/);
  });
});
