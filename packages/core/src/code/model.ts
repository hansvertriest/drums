/**
 * @mechanic model-reading
 * @responsibility Turn a repo's model into what agents read.
 * @hides How elements are formatted as lines and Markdown, and how symbols are matched to the elements that own them.
 * @interface a `CodeModel` in; model lines, unbuilt ids, design counts, owners and Markdown out, plus the model rules for agents.
 * @dependsOn code-model
 */
import { inCore, type BlockSource } from '../anatomy/block.js';
import type { CodeModel, ModelElement } from '../ports/code-model.js';

export const EMPTY_MODEL: CodeModel = { mechanisms: [], entities: [], warnings: [] };

export const modelElements = (model: CodeModel): ModelElement[] => [...model.mechanisms, ...model.entities];

/** A tagged element, as opposed to one the design only plans. */
export const isTagged = (element: ModelElement) => element.design?.status !== 'planned';

/** Spec §7, D2: a repo is model-aware when its code tags at least one mechanic or entity. */
export const isModelAware = (model: CodeModel) => modelElements(model).some(isTagged);

/** What an element is for, in its own words: a mechanic's responsibility, an entity's holds. */
const purpose = (element: ModelElement) => (element.kind === 'mechanic' ? element.responsibility : element.holds);

/** Q8: one line per id, `kind id: responsibility · dependsOn a, b`, plus its design status when it is planned or differs. */
export function modelLine(element: ModelElement): string {
  const parts = [`${element.kind} ${element.id}: ${purpose(element) ?? '(no fields)'}`];
  if (element.dependsOn.length > 0) parts.push(`dependsOn ${element.dependsOn.join(', ')}`);
  const status = element.design?.status;
  // Only what is still to build: `untracked` (tagged, not in the design) is normal for existing code and needs nothing.
  if (status === 'planned') parts.push('planned, no code yet');
  if (status === 'differs') parts.push('differs from the design');
  return parts.join(' · ');
}

/** The design's ids the code doesn't match yet: planned (no code) or differs (some field disagrees). Q3, Q11. */
export function unbuiltIds(model: CodeModel): { planned: string[]; differs: string[] } {
  const elements = modelElements(model);
  const withStatus = (status: 'planned' | 'differs') => elements.filter((element) => element.design?.status === status).map((element) => element.id);
  return { planned: withStatus('planned'), differs: withStatus('differs') };
}

export const designCounts = ({ counts }: NonNullable<CodeModel['design']>) =>
  `design: ${counts.planned} planned, ${counts.built} built, ${counts.differs} differs, ${counts.untracked} tagged outside it`;

/** D3: for every role that works on a model-aware repo, reading or writing. */
export const MODEL_READING_RULES = ['Locate every change in the model first: which mechanics and entities it touches.'];

/**
 * How a tag looks, in dyffle's syntax and with only the fields dyffle reads (its README, "The model in the code").
 * One rule of several lines: the overview indents the lines after the first under its bullet.
 */
export const MODEL_TAG_EXAMPLE = [
  'Tags are JSDoc blocks right above a declaration, or first in a file. Only the home of an id has fields; other declarations of it carry just `/** @mechanic the-id */`. @hides, @interface, @rejected and @invariant (one per tag) are optional:',
  '/**',
  ' * @mechanic report-export',
  ' * @responsibility Turn a report into a CSV file.',
  ' * @hides The CSV dialect and the column order.',
  ' * @interface a report in, a file path out',
  ' * @dependsOn report',
  ' * @rejected Each page writing its own CSV.',
  ' */',
  '/**',
  ' * @entity report',
  " * @holds A user's report: its title, rows and the date it was made.",
  ' * @invariant rows are sorted by date',
  ' */',
].join('\n');

/** D3: for the roles that write code (`needsRepo`), after the reading rule. The tag example comes last. */
export const MODEL_BUILDING_RULES = [
  'Put new code in an existing mechanism, or tag a new one with @mechanic or @entity, with one home per id.',
  'Never patch locally what a mechanism owns: change it in its home.',
  'Keep @dependsOn true: it lists what the code uses, no more, no less.',
  MODEL_TAG_EXAMPLE,
];

/** The model rules as the anatomy lists them. A role's own rules are `modelRules` in its role file. */
export const modelRuleBlocks = {
  reading: { id: 'model-rules:reading', title: 'Reading', source: inCore('code/model.ts', 'MODEL_READING_RULES') },
  building: { id: 'model-rules:building', title: 'Building', source: inCore('code/model.ts', 'MODEL_BUILDING_RULES') },
  tagExample: { id: 'model-rules:tag-example', title: 'Tag syntax example', source: inCore('code/model.ts', 'MODEL_TAG_EXAMPLE') },
  role: { id: 'model-rules:role', title: 'This role\'s own', source: inCore('roles/<role>.ts', '<role>Role.modelRules') },
} satisfies Record<string, BlockSource>;

/** Elements owning at least one of `symbols`, each with the symbols it owns, in model order. */
export function owners(model: CodeModel, symbols: readonly string[]): Array<{ element: ModelElement; symbols: string[] }> {
  const wanted = new Set(symbols);
  return modelElements(model).flatMap((element) => {
    const owned = element.symbols.filter((symbol) => wanted.has(symbol));
    return owned.length > 0 ? [{ element, symbols: owned }] : [];
  });
}

const LIST_LIMIT = 25;

const list = (items: readonly string[], limit = LIST_LIMIT) =>
  items.length > limit ? [...items.slice(0, limit), `… and ${items.length - limit} more`] : [...items];

const code = (text: string) => `\`${text}\``;

/** The node ids of an element per file: `file: Name, Name.member`. */
function byFile(symbols: readonly string[]): string[] {
  const files = new Map<string, string[]>();
  for (const symbol of symbols) {
    const at = symbol.indexOf('#');
    const file = at < 0 ? symbol : symbol.slice(0, at);
    const names = files.get(file) ?? [];
    if (at >= 0) names.push(symbol.slice(at + 1));
    files.set(file, names);
  }
  return [...files].map(([file, names]) => (names.length > 0 ? `${code(file)}: ${names.map(code).join(', ')}` : `${code(file)} (top level)`));
}

const show = (value: unknown) => (value === undefined ? '(not set)' : typeof value === 'string' ? `"${value}"` : JSON.stringify(value));

/** One id in full, as Markdown for the agent: fields, design, dependencies, code. */
export function elementMarkdown(repo: string, element: ModelElement, model: CodeModel): string {
  const out = [`## ${element.kind} ${code(element.id)} in ${repo}`, ''];
  const field = (name: string, value: string | undefined) => value !== undefined && out.push(`- ${name}: ${value}`);
  field('responsibility', element.responsibility);
  field('hides', element.hides);
  field('interface', element.interface);
  field('holds', element.holds);
  for (const invariant of element.invariants ?? []) out.push(`- invariant: ${invariant}`);
  field('dependsOn', element.dependsOn.length > 0 ? element.dependsOn.join(', ') : '(none)');
  field('rejected', element.rejected);
  if (element.home) out.push(`- home: ${code(element.home)}`);

  if (element.design) {
    const { status, differences = [] } = element.design;
    out.push('', `### Design: ${status}`);
    for (const { field: name, design, code: inCode } of differences) out.push(`- ${name}: design ${show(design)}, code ${show(inCode)}`);
    const rules = model.design?.rules.filter(({ appliesTo }) => appliesTo.includes(element.id)) ?? [];
    for (const rule of rules) out.push(`- rule ${rule.id}: ${rule.text}`);
    const questions = model.design?.openQuestions.filter(({ affects }) => affects.includes(element.id)) ?? [];
    for (const question of questions) out.push(`- open question ${question.id}: ${question.question}${question.options.length > 0 ? ` (${question.options.join(' / ')})` : ''}`);
  }

  if (!isTagged(element)) {
    out.push('', 'No code is tagged with this id yet.');
    return out.join('\n');
  }

  out.push('', '### Dependencies');
  out.push(`- uses: ${element.uses.length > 0 ? element.uses.join(', ') : '(none)'}`);
  if (element.undeclared.length > 0) out.push(`- undeclared (used, not in @dependsOn): ${element.undeclared.join(', ')}`);
  if (element.unused.length > 0) out.push(`- unused (in @dependsOn, never used): ${element.unused.join(', ')}`);
  const dependents = modelElements(model).filter((other) => other.id !== element.id && (other.uses.includes(element.id) || other.dependsOn.includes(element.id)));
  if (dependents.length > 0) out.push(`- used by: ${dependents.map(({ id }) => id).join(', ')}`);

  out.push('', `### Symbols (${element.symbols.length})`, ...list(byFile(element.symbols)).map((line) => `- ${line}`));
  out.push('', `### Implementations (${element.implementations.length})`);
  out.push(...(element.implementations.length > 0 ? list(element.implementations).map((id) => `- ${code(id)}`) : ['(none)']));

  const warnings = model.warnings.filter(({ id }) => id === element.id);
  if (warnings.length > 0) out.push('', '### Warnings', ...warnings.map(({ type, message }) => `- ${type}: ${message}`));
  return out.join('\n');
}

/** The impact join: which mechanism owns each symbol an answer names, as a Markdown section. Empty when none does. */
export function ownersMarkdown(model: CodeModel, symbols: readonly string[]): string {
  const found = owners(model, symbols);
  if (found.length === 0) return '';
  const lines = found.map(({ element, symbols: owned }) => `- ${element.kind} ${code(element.id)}: ${list(owned, 10).map((s) => (s.startsWith('…') ? s : code(s))).join(', ')}`);
  const loose = symbols.length - found.reduce((sum, { symbols: owned }) => sum + owned.length, 0);
  if (loose > 0) lines.push(`- in no mechanism: ${loose} of them`);
  return ['**Mechanisms** (the model element that owns each symbol named above; model_element gives one in full):', ...lines].join('\n');
}
