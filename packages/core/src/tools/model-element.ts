import { z } from 'zod';
import { elementMarkdown, modelElements } from '../code/model.js';
import { defineTool } from './tool-definition.js';

export const modelElementTool = defineTool({
  id: 'model_element',
  description: `Read one mechanic or entity of a repo's structural model in full: its fields, design status, dependencies, symbols, implementations and warnings.
Call it before you change code a mechanism owns, when the model in your first message or impact's Mechanisms section names an id and you need more than its one line.
The id is the kebab-case id from @mechanic or @entity. Leave out repo to search every repo.`,
  input: z.object({
    repo: z.string().min(1).optional().describe('The repo folder. Leave out to search every repo.'),
    id: z.string().min(1).describe('The mechanic or entity id, e.g. "paging".'),
  }),
  async handle({ repo, id }, { workspace, services }) {
    const all = await services.code.models(workspace);
    const models = repo === undefined ? all : all.filter((entry) => entry.repo === repo);
    if (repo !== undefined && models.length === 0) {
      return { text: `No repo ${repo}. The repos are: ${all.map((entry) => entry.repo).join(', ') || '(none)'}.`, isError: true };
    }
    const unreadable = models.flatMap(({ repo: name, model }) => (model.designError !== undefined ? [`- ${name}: design unreadable: ${model.designError}`] : []));
    const warning = unreadable.length > 0 ? `\n\nThe design file can't be read, so design statuses are of the previous design, or missing:\n${unreadable.join('\n')}` : '';
    const found = models.flatMap(({ repo: name, model }) => modelElements(model).filter((element) => element.id === id).map((element) => elementMarkdown(name, element, model)));
    if (found.length > 0) return { text: found.join('\n\n') + warning };
    const known = models.map(({ repo: name, model }) => {
      const ids = modelElements(model).map((element) => element.id);
      return `- ${name}: ${ids.length > 0 ? ids.join(', ') : '(no model)'}`;
    });
    return { text: [`No mechanic or entity "${id}"${repo === undefined ? '' : ` in ${repo}`}. The known ids:`, ...known].join('\n') + warning, isError: true };
  },
});
