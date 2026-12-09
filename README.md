# drums

Run several Claude Code agents in parallel, steer them through living artifacts, and review their code on a live dyffle map.

- [`docs/spec.md`](docs/spec.md): what drums is and how to build it. Read it fully before writing code; modularity is the first requirement.
- [`docs/mockup.html`](docs/mockup.html): the first clickable mockup, superseded by Mockup B ("Orchestration timeline"). [`docs/spec.md`](docs/spec.md) §2 describes the interface.
- dyffle-side changes drums depends on: [`../dyff/docs/plans/drums-support.md`](../dyff/docs/plans/drums-support.md).

## Running it

```sh
npm install
npm run build
npm run drums            # starts on 127.0.0.1:4180 and opens the browser
npm run drums -- --port 5000 --no-open
```

State lives in files, per spec §8. These environment variables move it; use them for trial runs, so your real `~/.drums` stays out of it:

| Variable | Default | Meaning |
|---|---|---|
| `DRUMS_HOME` | `~/.drums` | where `config.json` lives |
| `DRUMS_WORKSPACES_ROOT` | `workspacesRoot` in `config.json`, else `<home>/workspaces` | where workspaces live |
| `DRUMS_AGENT_MODEL` | `models.agent` in `config.json`, else the default in `packages/server/src/config.ts` | the agents' model |
| `DRUMS_ROLE_PICKER_MODEL` | `models.rolePicker` in `config.json`, else the same default | the model that picks roles |
| `DRUMS_MAX_PARALLEL` | `orchestration.maxParallel` in `config.json`, else 3 | how many delegated tasks run at once per workspace; more wait in a queue |
| `DRUMS_ALLOWED_HOSTS` | none | comma-separated hostnames, without port, that a proxy such as `tailscale serve` reaches the server by; they get the API and map, and `X-Forwarded-Proto` is believed for them only |
| `ANTHROPIC_API_KEY` | none | with a key, roles are picked over the Anthropic API; without one, on the machine's Claude Code login |

To attach repos to workspaces, list them in `config.json`: `{ "projects": ["/path/to/repo"] }`. A repo's folder name is what you see. Workspaces get a worktree of each repo, and base indexes are shared in `<home>/dyffle-base`.

Agents use the machine's existing Claude Code login. The server binds to `127.0.0.1`; there is no auth.

`npm test`, `npm run typecheck` and `npm run lint` check the workspace. `npm run lint` also enforces the dependency rules of spec §3; the table is in `tools/eslint/boundaries.js`.

The `drums` command itself lands in `node_modules/.bin` only if `packages/cli/dist` exists during an install, so on a fresh clone run `npm install` once more after the first build to use `npx drums`.

## dyffle

dyffle is an ordinary dependency of `packages/server`, from the npm registry (`dyffle@^0.8.0`). Only `packages/server/src/adapters/dyffle` may import it. To try a local dyffle checkout, run `npm link dyffle` after `npm link` in that checkout; the next `npm install` puts the published package back.
