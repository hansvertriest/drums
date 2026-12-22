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
| `DRUMS_WHISPER_URL` | `speech.whisperUrl` in `config.json`, else none | the whisper.cpp server dictation goes to; see [Dictation with Whisper](#dictation-with-whisper) |
| `DRUMS_TTS_URL` | `speech.ttsUrl` in `config.json`, else none | the OpenAI-compatible TTS server replies are read aloud with; see [Reading aloud with a TTS server](#reading-aloud-with-a-tts-server) |
| `ANTHROPIC_API_KEY` | none | with a key, roles are picked over the Anthropic API; without one, on the machine's Claude Code login |
| `DRUMS_CLAUDE_PATH` | `claudePath` in `config.json`, else the first `claude` on `PATH` | the Claude Code binary one-off sessions run |
| `DRUMS_SESSIONS_USE_API_KEY` | `sessionsUseApiKey` in `config.json`, else off | `1` hands `ANTHROPIC_API_KEY` on to one-off sessions, so they bill the API; off, they use your Claude login. Sessions never get drums' `NODE_OPTIONS`, `npm_*` or `DRUMS_*` variables |

To attach repos to workspaces, list them in `config.json`: `{ "projects": ["/path/to/repo"] }`. A repo's folder name is what you see. Workspaces get a worktree of each repo, and base indexes are shared in `<home>/dyffle-base`.

Agents use the machine's existing Claude Code login. The server binds to `127.0.0.1`; there is no auth.

`npm test`, `npm run typecheck` and `npm run lint` check the workspace. `npm run lint` also enforces the dependency rules of spec §3; the table is in `tools/eslint/boundaries.js`.

The `drums` command itself lands in `node_modules/.bin` only if `packages/cli/dist` exists during an install, so on a fresh clone run `npm install` once more after the first build to use `npx drums`.

### Terminal sessions and node-pty

One-off sessions run Claude Code in a real terminal through [node-pty](https://github.com/microsoft/node-pty), which has a native part. On macOS and Windows npm installs a prebuilt one, and the root `postinstall` makes its `spawn-helper` executable. On Linux node-pty compiles during `npm install`, which needs Python 3, `make` and a C++ compiler:

```sh
sudo apt install python3 make g++        # Debian, Ubuntu
sudo dnf install python3 make gcc-c++    # Fedora
npm rebuild node-pty                      # after installing them, if npm install ran without
```

Without a working build drums still starts and workspaces work; only one-off sessions fail, with the error "terminal support isn't built: …".

## Starting a workspace

**+ New workspace** asks for a **Name**, and that is all it needs. Optionally pick repos (each with its base branch); then a **Branch** field appears, filled from the name as `drums/<name>` until you edit it. **Orchestrate** is on, with the **Default** strategy preselected (switch it here or later in the workspace). Creating makes no model call: the name is the title, and the folder is the name's slug plus a short unique suffix.

- **Orchestrated:** the workspace opens empty, and your first message becomes its goal and starts the orchestrator on it (`POST /api/workspaces/:ws/begin`). Later messages go to the orchestrator as usual.
- **Not orchestrated:** it starts with no agents; add them with **+ Add agent**.

The API still takes a `goal` (and `agents`) in `POST /api/workspaces`, as before: then the agents start on it straight away. Workspaces made with a goal load and run unchanged.

## Your own roles and strategies

drums keeps your own roles (agents) and strategies in `<home>` (`~/.drums`, or `DRUMS_HOME`). Make them in Settings, or write the files by hand:

- **Agents:** Settings → Role prompts → **+ New agent**: a name, a summary, the approach, the tools (the usual ones are preselected), access, whether it needs a repo, and its default task kind. It is written as `role.json` (below) and offered at once to the orchestrator, handovers and the role picker, without a restart. A custom agent's details can be edited in Settings, and **Delete agent** renames its folder to `<id>.deleted-<time>` rather than erasing it. Built-in agents can be edited in Settings the same way (name, summary, tools, access and flags) and reset with **Reset details to built-in**: only what you changed is written to `<home>/roles/<id>/role.json`, and their approach keeps its own versions. They can't be deleted, and the tools the Orchestrator and Architect can't work without stay locked (shown checked and greyed out).
- **What an agent gets:** Settings → Role prompts shows, per role, everything drums adds in the order the agent gets it (approach, shared blocks, tools, overview, model rules, message formats, end-of-turn nudges), each with its kind, when it applies, its approximate size and the file and export to change it in; "Preview for" shows which blocks a repo without tags or design doesn't get. The same list is `GET /api/roles/:id/anatomy?modelAware=true|false`.
- **What it was told:** in a workspace, open an agent on the timeline and pick **What it was told**: its last 30 turns (Start is the system prompt), each in labelled parts with size and text, kept in `.drums/told/<agent>.json`. Per-turn blocks (overview sections, model rules, nudges) have a switch that leaves them out of that workspace from the next turn; the goal, who it is and its branch always go (`GET /api/workspaces/:ws/agents/:a/told`, `GET|PUT /api/workspaces/:ws/switches`).
- **Built-in strategies** are edited in Settings like new ones (name, when to use, playbook, every setting), saved as a new version, and **Reset to built-in** goes back to the code's.
- **By hand:** hand-written roles are read once at server start, so **restart the server to pick up a `role.json` you wrote or changed yourself**.
- **Strategies:** Settings → Strategies → **+ New strategy**, or by hand (below); they are read from disk whenever they are listed.

### Roles: `<home>/roles/<id>/role.json`

The folder name is the role's id (Settings makes it from the name: "Tech Writer" → `tech-writer`): lowercase letters, digits and dashes, not `options`, and not the id of a built-in role (`scoper`, `researcher`, `designer`, `architect`, `coder`, `reviewer`, `review-buddy`, `orchestrator`): in a built-in's folder, `role.json` holds only the fields that override it, such as `{ "tools": [...] }`, never `approach`; `null` takes away a default (`"defaultTaskKind": null`).

```json
{
  "name": "Writer",
  "summary": "Writes and updates the user-facing docs. Pick it when the goal is documentation.",
  "approach": "You are the Writer in drums. You write the docs a goal needs, in an artifact the user can answer in...",
  "tools": ["post", "artifact_list", "artifact_read", "artifact_create", "artifact_update", "request_input", "handover", "feed"],
  "access": "shell-and-files",
  "needsRepo": false,
  "handoverNeedsOk": false,
  "defaultArtifactKind": "html",
  "defaultTaskKind": "design"
}
```

- Required: `name`, `summary` (the role picker and the orchestrator read it to choose roles), `approach` (the role's own prompt, at most 20,000 characters) and `tools` (at least one). Don't put an `id` in it: the folder name is the id.
- `approach` may be left out of `role.json` and written in `approach.md` beside it instead.
- Optional: `access` (`tools-only`, or `shell-and-files` for a shell and the repos; without it, only the tools), `needsRepo`, `handoverNeedsOk` (a handover to it waits for your OK), `defaultArtifactKind` (`html`), `defaultTaskKind` (`build`, `review`, `fix`, `research` or `design`).
- Every role gets the same shared blocks as the built-ins (reading the code, working together, the artifact contract). Custom roles can't orchestrate.
- The `approach` in `role.json` is the role's version 0: edit it further in Settings like any built-in, which saves `v1.md` and so on beside it.
- After a Settings save, `role.json`'s approach is version 0; reset in Settings to go back to it.
- If you remove a role that agents still have, those agents can only tell you it's gone and stop; it is no longer offered to hand work to.
- A role that can't be used (invalid JSON, a missing field, an unknown tool or a built-in id) is skipped with a warning naming the file in the server log; the server still starts. A folder without `role.json` only holds Settings versions of a built-in's prompt.

Tool ids:

| Tool | What it does |
|---|---|
| `post` | post a note in the agent's thread |
| `artifact_list`, `artifact_read`, `artifact_create`, `artifact_update` | work with artifacts |
| `request_input` | mark the agent as needing input |
| `handover` | hand work to another role |
| `feed` | read what the other agents posted |
| `impact` | ask dyffle what a symbol or file is connected to (coder) |
| `report_back` | report a delegated task's result |
| `delegate`, `propose_plan`, `task_board`, `answer_task`, `retry_task`, `cancel_task`, `decide`, `finish_job`, `propose_change`, `apply_changes` | orchestration; meant for the orchestrator |

### Strategies: `<home>/strategies/<id>/v1.json`

The folder name is the strategy's id, under the same rule as roles. A folder with the id of a built-in strategy overrides it.

```json
{
  "name": "Careful",
  "whenToUse": "Risky changes to code others depend on.",
  "playbook": "Scope first, have the coder build in small tasks, review every risky one before moving on...",
  "settings": { "autonomy": 1, "reviews": "risky", "taskSize": "S" }
}
```

- `settings`: `autonomy` 1, 2 or 3; `reviews` `end`, `risky` or `milestone`; `taskSize` `S`, `M` or `L`; optional `maxParallel`.
- Write `v2.json` and so on for new versions: without a `meta.json` the highest version is current. The file name decides the version: leave `version` out (a file that says another version is skipped). `savedAt` defaults to the file's modification time. `v0.json` is ignored: version 0 is a built-in's own.

> **Once `meta.json` exists, a new hand-written `vN.json` does not become current.** Saving or resetting the strategy in Settings writes `meta.json`, and from then on it says which version is current. To make your new file current, set `"current"` in `meta.json` to its number.

- A version file that can't be read is skipped with a warning in the server log. If `meta.json` names a version that can't be read, the highest readable one is used.

## Dictation with Whisper

A mic button next to the message box (and the Send panel's note) lets you speak instead of type: tap to record, tap again to stop (it stops by itself after 3 minutes). The text appears in the box live while you speak, updated about every 2 s (muted until it is final), and lands without focusing the box, so an iPad's keyboard stays down. Speech goes to a [whisper.cpp](https://github.com/ggml-org/whisper.cpp) `whisper-server` you run yourself; nothing leaves your machines.

Point drums at it in `config.json`, or with `DRUMS_WHISPER_URL`, which wins:

```json
{ "speech": { "whisperUrl": "http://127.0.0.1:8080", "language": "auto" } }
```

`language` is optional: a code such as `nl` or `en`, or `auto` (the default) to let Whisper detect it. drums sends it with every recording, so it wins over whisper-server's own default, which is English.

Start the server with `--convert`, which makes it run audio through `ffmpeg` (so `ffmpeg` must be installed): Safari records `audio/mp4` and Chrome `audio/webm`, and without it whisper-server takes only WAV.

```sh
whisper-server -m models/ggml-large-v3-turbo.bin -l auto --host 127.0.0.1 --port 8080 --convert
```

Use a multilingual model (one without `.en` in its name): this setup uses `ggml-large-v3-turbo.bin`, and `-l auto` makes the server detect the language itself. An English-only model such as `ggml-base.en.bin` turns other languages into English nonsense.

- The button only shows when drums reaches the server: `GET /api/speech` probes it (any HTTP answer counts, 2 s timeout, cached 30 s), on page load, whenever the window comes back, and every minute while it is unavailable. Without a URL, dictation is off.
- `POST /api/speech/transcribe` takes the raw recording (up to 25 MB) and forwards it to `<whisperUrl>/inference` with `language` and `suppress_nst=true`; a transcript of only tags such as `[BLANK_AUDIO]` comes back empty ("Nothing was heard."). It answers 503 when Whisper isn't configured or reachable, 502 when Whisper fails.
- While recording, the browser sends the whole recording so far to `POST /api/speech/transcribe` about every 2 s, one request at a time, and not while the tab is hidden; a failed preview is skipped. Past about 25 s the piece is made final and a new recording starts, so previews stay quick; on stop the last piece is transcribed once more and replaces the preview.
- **Browsers only give the microphone to secure pages.** `http://127.0.0.1` counts, but an iPad reaching drums over the network needs it on **https**, e.g. behind `tailscale serve` with `DRUMS_ALLOWED_HOSTS` set. On a plain-http page the button stays hidden.

## Reading aloud with a TTS server

drums can read agents' replies aloud through a text-to-speech server you run yourself, such as [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI) or a Piper server with an OpenAI-compatible API; there is no cloud TTS. It is configured next to Whisper, and either works without the other:

```json
{ "speech": { "whisperUrl": "http://127.0.0.1:8080", "ttsUrl": "http://127.0.0.1:8880", "ttsModel": "kokoro", "ttsVoice": "af_heart" } }
```

`ttsModel` and `ttsVoice` are optional and default to Kokoro's `kokoro` and `af_heart`. `DRUMS_TTS_URL` wins over `ttsUrl`.

```sh
docker run -p 127.0.0.1:8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu
```

- `GET /api/speech` answers `{ transcribe, speak }`: each is true only when its server is configured and answers (any HTTP answer counts, 2 s timeout, cached 30 s).
- `POST /api/speech/speak` takes `{ "text": "…" }` (up to 4000 characters) and forwards it to `<ttsUrl>/v1/audio/speech` as `{ model, voice, input, response_format: "mp3" }`; it answers with the audio bytes and their content type. It answers 400 on empty text, 503 when no TTS server is configured or reachable, and 502 when it fails or answers with something other than audio.

## dyffle

dyffle is an ordinary dependency of `packages/server`, from the npm registry (`dyffle@^0.8.0`). Only `packages/server/src/adapters/dyffle` may import it. To try a local dyffle checkout, run `npm link dyffle` after `npm link` in that checkout; the next `npm install` puts the published package back.
