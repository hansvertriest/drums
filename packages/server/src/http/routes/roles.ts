import { PromptVersion, RoleId, SaveRolePromptRequest, type RolePrompt, type RolePromptList, type RolePromptText, type RolePromptVersions } from '@drums/protocol';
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

/** Each role's approach, for all workspaces. Changes apply to agents started from then on. */
export const roleRoutes: RouteGroup = {
  path: '/api/roles',
  create({ services }) {
    const prompts = services.rolePrompts;
    return new Hono()
      .get('/', async (c) => c.json((await prompts.list()) satisfies RolePromptList))
      .get('/:id', async (c) => c.json((await prompts.get(roleParam(c))) satisfies RolePrompt))
      .get('/:id/versions', async (c) => c.json((await prompts.history(roleParam(c))) satisfies RolePromptVersions))
      .get('/:id/versions/:v', async (c) => c.json((await prompts.version(roleParam(c), versionParam(c))) satisfies RolePromptText))
      .put('/:id', async (c) => {
        const { approach } = await parseBody(c, SaveRolePromptRequest);
        return c.json((await prompts.save(roleParam(c), approach)) satisfies RolePrompt);
      })
      .post('/:id/reset', async (c) => c.json((await prompts.reset(roleParam(c))) satisfies RolePrompt));
  },
};
