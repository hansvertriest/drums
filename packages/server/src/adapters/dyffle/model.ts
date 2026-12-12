/**
 * @mechanic model-translation
 * @responsibility Translate dyffle's model into drums' `CodeModel`.
 * @hides dyffle's model shape.
 * @interface the live index's model parts in; `toCodeModel` and `checkOf` give a `CodeModel` and a `ModelCheck` out.
 * @dependsOn code-model
 */
import type { CodeModel, ModelCheck as DrumsCheck, ModelElement as DrumsElement } from '@drums/core';
import { modelCheck, modelEdges, type Design, type DesignElement, type DesignLink, type DesignLinkElement, type Index, type Model, type ModelElement, type ModelFields } from 'dyffle';

/** What the host sends for `model`: the parts of the live index that hold the model, and why the design file isn't in them. */
export type ModelParts = Pick<Index, 'model' | 'design' | 'designLink'> & { designError?: string };

const fields = (from: ModelFields) => ({
  ...(from.responsibility !== undefined ? { responsibility: from.responsibility } : {}),
  ...(from.hides !== undefined ? { hides: from.hides } : {}),
  ...(from.interface !== undefined ? { interface: from.interface } : {}),
  ...(from.rejected !== undefined ? { rejected: from.rejected } : {}),
  ...(from.holds !== undefined ? { holds: from.holds } : {}),
  ...(from.invariants !== undefined ? { invariants: from.invariants } : {}),
  dependsOn: from.dependsOn ?? [],
});

function tagged(element: ModelElement, link: DesignLinkElement | undefined, edges: ReturnType<typeof modelEdges>): DrumsElement {
  return {
    kind: element.kind,
    id: element.id,
    ...fields(element),
    ...(element.home !== undefined ? { home: element.home } : {}),
    symbols: element.symbols ?? [],
    files: element.files ?? [],
    implementations: element.implementations ?? [],
    uses: element.uses,
    undeclared: link?.undeclared ?? edges.get(element.id)?.undeclared ?? [],
    unused: link?.unused ?? edges.get(element.id)?.unused ?? [],
    ...(link ? { design: { status: link.status, ...(link.differences ? { differences: link.differences } : {}) } } : {}),
  };
}

const planned = (element: DesignElement): DrumsElement => ({
  kind: element.kind,
  id: element.id,
  ...fields(element),
  symbols: [],
  files: [],
  implementations: [],
  uses: [],
  undeclared: [],
  unused: [],
  design: { status: 'planned' },
});

/** dyffle's model, design and link as one drums `CodeModel`: tagged elements first, then the ones the design plans. */
export function toCodeModel({ model, design, designLink, designError }: ModelParts): CodeModel {
  const code: Model = model ?? { modelVersion: 1, source: 'code', mechanisms: [], entities: [], warnings: [] };
  const links = new Map([...(designLink?.mechanisms ?? []), ...(designLink?.entities ?? [])].map((link) => [link.id, link]));
  const found = modelEdges(code);
  const tags = new Set([...code.mechanisms, ...code.entities].map(({ id }) => id));
  const plannedOf = (kind: 'mechanic' | 'entity') =>
    designLink && design
      ? [...design.mechanisms, ...design.entities]
          .filter((element) => element.kind === kind && !tags.has(element.id) && links.get(element.id)?.status === 'planned')
          .map(planned)
      : [];
  return {
    mechanisms: [...code.mechanisms.map((element) => tagged(element, links.get(element.id), found)), ...plannedOf('mechanic')],
    entities: [...code.entities.map((element) => tagged(element, links.get(element.id), found)), ...plannedOf('entity')],
    warnings: code.warnings.map(({ type, id, message }) => ({ type, id, message })),
    ...(designLink ? { design: designSummary(designLink, design) } : {}),
    ...(designError !== undefined ? { designError } : {}),
  };
}

const designSummary = (link: DesignLink, design: Design | undefined): NonNullable<CodeModel['design']> => ({
  ...(link.title ?? design?.title ? { title: (link.title ?? design?.title)! } : {}),
  counts: link.counts,
  rules: link.rules.map(({ id, text, appliesTo }) => ({ id, text, appliesTo: appliesTo ?? [] })),
  openQuestions: link.openQuestions.map(({ id, question, options, affects }) => ({ id, question, options: options ?? [], affects: affects ?? [] })),
});

/** `dyffle model check` on the live model and its design, in drums' shape. Nothing to check without a model. */
export function checkOf({ model, design }: ModelParts): DrumsCheck {
  if (!model) return { errors: 0, warnings: 0, problems: [] };
  const { errors, warnings, problems } = modelCheck(model, design);
  return {
    errors,
    warnings,
    problems: problems.map(({ severity, type, id, message, nodes }) => ({ severity, type, id, message, ...(nodes ? { nodes } : {}) })),
  };
}
