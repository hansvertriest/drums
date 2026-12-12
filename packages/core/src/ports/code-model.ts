/**
 * The structural model of a repo as drums reads it: the mechanics and entities tagged in its code
 * (`@mechanic` / `@entity`), linked with the design drums keeps for it (spec §7). drums' own shape, so
 * `core` never sees dyffle's types.
 */

export type ModelKind = 'mechanic' | 'entity';

/** planned: in the design, tagged nowhere. built: in both and equal. differs: in both, some field differs. untracked: tagged, not in the design. */
export type DesignStatus = 'planned' | 'built' | 'differs' | 'untracked';

/** One field where the design and the code disagree. A side is absent when it doesn't set the field. */
export interface DesignDifference {
  field: string;
  design?: unknown;
  code?: unknown;
}

export interface ModelElement {
  kind: ModelKind;
  /** Kebab-case, unique per repo. */
  id: string;
  /** Mechanic fields. */
  responsibility?: string;
  hides?: string;
  interface?: string;
  rejected?: string;
  /** Entity fields. */
  holds?: string;
  invariants?: string[];
  dependsOn: string[];
  /** Node id of the declaration that carries the fields. Absent for a planned element, or when no declaration does. */
  home?: string;
  /** Node ids that belong to it, and their files. Empty for a planned element. */
  symbols: string[];
  files: string[];
  /** Code outside it, not tests, that refers to it. */
  implementations: string[];
  /** Tagged ids its code refers to, to compare with `dependsOn`. */
  uses: string[];
  /** Ids it uses without declaring them in `dependsOn`. */
  undeclared: string[];
  /** Tagged ids in its `dependsOn` its code never uses. */
  unused: string[];
  /** How it stands against the design, when there is one. */
  design?: { status: DesignStatus; differences?: DesignDifference[] };
}

export interface ModelWarning {
  type: string;
  id: string;
  message: string;
}

/**
 * @entity code-model
 * @holds A repo's mechanisms, entities and checks as drums sees them.
 * @invariant Every element's lists (`dependsOn`, `symbols`, `files`, `implementations`, `uses`, `undeclared`, `unused`) are present, empty rather than absent.
 * @invariant Tagged elements come before planned ones in `mechanisms` and `entities`.
 */
export interface CodeModel {
  /** Tagged ones first, then planned ones (the design's, with no code yet). */
  mechanisms: ModelElement[];
  entities: ModelElement[];
  warnings: ModelWarning[];
  /** Present when the repo has a design. */
  design?: {
    title?: string;
    counts: Record<DesignStatus, number>;
    rules: Array<{ id: string; text: string; appliesTo: string[] }>;
    openQuestions: Array<{ id: string; question: string; options: string[]; affects: string[] }>;
  };
  /**
   * Why the design file drums keeps is not what this model was linked with: it doesn't read (half written,
   * invalid), or dyffle can't start with it. `design` is then the previous one, or absent.
   */
  designError?: string;
}

/**
 * One line of `dyffle model check`. Errors: `conflict` (two homes for one id, or one id as both kinds) and
 * `several-ids` (two ids on one declaration). Everything else is a warning, such as `unknown-id` or
 * `planned-dependency` while the missing piece lands later.
 */
export interface ModelProblem {
  severity: 'error' | 'warning';
  type: string;
  id: string;
  message: string;
  /** Node ids involved, when there are any. */
  nodes?: string[];
}

/** The result of `dyffle model check` on the live branch and its design: errors first. */
export interface ModelCheck {
  errors: number;
  warnings: number;
  problems: ModelProblem[];
}
