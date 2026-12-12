import { CreateRoleRequest, CustomRoleSettings, PromptVersion, RoleId, SaveRolePromptRequest, type PromptAnatomy, type RoleOptions, type RolePrompt, type RolePromptList, type RolePromptText, type RolePromptVersions } from '@drums/protocol';
import { InvalidError } from '@drums/core';
import { Hono, type Context } from 'hono';
import type { RouteGroup } from '../route-group.js';
import { parseBody } from '../validate.js';

const roleParam = (c: Context) => {
  const parsed = RoleId.safeParse(c.req.param('id'));
  if (!parsed.success) throw new InvalidError('Invalid role.');
  return parsed.data;
};

const versionParam = (c: Context) => {
  const parsed = PromptVersion.safeParse(Number(c.req.param('v')));
  if (!parsed.success) throw new InvalidError('Invalid version.');
  return parsed.data;
};

/**
 * Each role's approach, for all workspaces, and the custom roles themselves. Changes apply to agents
 * started from then on.
 */
export const roleRoutes: RouteGroup = {
  path: '/api/roles',
  create({ services }) {
    const prompts = services.rolePrompts;
    const custom = services.customRoles;
    return new Hono()
      .get('/', async (c) => c.json((await prompts.list()) satisfies RolePromptList))
      // Before `/:id`, which would take "options" for an id; no role can be called that.
      .get('/options', (c) => c.json(custom.options() satisfies RoleOptions))
      .post('/', async (c) => c.json((await custom.create(await parseBody(c, CreateRoleRequest))) satisfies RolePrompt, 201))
      .put('/:id/definition', async (c) => c.json((await custom.update(roleParam(c), await parseBody(c, CustomRoleSettings))) satisfies RolePrompt))
      .post('/:id/definition/reset', async (c) => c.json((await custom.resetDefinition(roleParam(c))) satisfies RolePrompt))
      .delete('/:id', async (c) => {
        await custom.remove(roleParam(c));
        return c.body(null, 204);
      })
      .get('/:id', async (c) => c.json((await prompts.get(roleParam(c))) satisfies RolePrompt))
      // `modelAware=false` previews a repo without tags or design: the model rules are listed but not sent.
      .get('/:id/anatomy', async (c) => {
        const flag = c.req.query('modelAware');
        if (flag !== undefined && flag !== 'true' && flag !== 'false') throw new InvalidError('modelAware is true or false.');
        return c.json((await services.promptAnatomy.of(roleParam(c), flag !== 'false')) satisfies PromptAnatomy);
      })
      .get('/:id/versions', async (c) => c.json((await prompts.history(roleParam(c))) satisfies RolePromptVersions))
      .get('/:id/versions/:v', async (c) => c.json((await prompts.version(roleParam(c), versionParam(c))) satisfies RolePromptText))
      .put('/:id', async (c) => {
        const { approach } = await parseBody(c, SaveRolePromptRequest);
        return c.json((await prompts.save(roleParam(c), approach)) satisfies RolePrompt);
      })
      .post('/:id/reset', async (c) => c.json((await prompts.reset(roleParam(c))) satisfies RolePrompt));
  },
};
