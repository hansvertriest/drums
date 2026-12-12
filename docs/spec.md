# drums: spec

> A drummer hitting every drum at once: that's you with a handful of agents running at the same time. drums keeps them in time.

drums is a local web app for running several Claude Code agents in parallel. Each workspace has its own agents, and each agent has a role. You steer them through what they make: living HTML artifacts with their own controls, and, for code, a live dyffle map of the branch.

The interface is described in §2. Its reference design is Mockup B, "Orchestration timeline", an artifact in the workspace that planned it; the older `docs/mockup.html` is superseded.

This document is for the agents building drums. Read it fully before writing code. **Modularity is the first requirement.** drums is a base that will be extended with new roles, tools, artifact kinds and agent backends, so every one of those must be addable without editing the core.

---

## 1. Concepts

| Term | Meaning |
|---|---|
| **Workspace** | One goal, e.g. "Checkout v2". Has agents, artifacts and a feed. May have repos attached; then it also has one branch name, shared by all its repos. |
| **Agent** | One Claude Code session with a role, inside one workspace. Agents in a workspace are peers and run in parallel. One can pass work to another with a handover (§4.1). |
| **Role** | What an agent is for: Scoper, Researcher, Designer, Architect, Coder, Reviewer, Review Buddy. Defines its prompt, its tools and its default artifact kind. Roles are a registry; more will be added. |
| **Artifact** | A living document shared by all agents in the workspace, with versions. Most are HTML; the branch map is a special kind. Any agent may post a new version of any artifact. |
| **Version** | An immutable snapshot of an artifact, with its author (an agent), a one-line note of what changed, and a time. |
| **Post** | An entry in an agent's thread: a new artifact version, a note (a post without an artifact), or a handover. Workspaces from before dyffle 0.8 also have code checkpoints. |
| **Commit** | How a Coder hands code over for review: a git commit in a repo's worktree. The branch map shows a dyffle per commit, next to the whole branch and the uncommitted changes. (Before dyffle 0.8 this was a *checkpoint*: a dyffle post with a change.) |
| **Answer** | A value the user set in an artifact's controls. Unsent answers are pending. |
| **Feedback** | What **Send** delivers to an agent: the answers for artifacts it edited last, line comments on code, and an overall note, unless the user picks another recipient (§5.2). |
| **Focus** | What the user is looking at when they send a message: artifact and version, map file, selected diff lines. Sent along with every message so "review this" is unambiguous. |

Agent statuses: `running`, `input` (needs you), `review` (ready for review), `idle`. A workspace shows the state that most needs you: `input`, then `review`, then `running`, then `idle`.

---

## 2. What the user sees

The interface follows **Mockup B, "Orchestration timeline"** (v3): the artifact `a5` in the workspace that planned the overhaul, with its decisions summed up in "Compare: UX overhaul directions" (`a7`). Its decisions: the timeline of tasks and agents is home, artifacts sit on the node of their latest editor, the branch map is a side sheet one key away, one "Needs you" inbox, Send shows what goes out and to whom, and one layout serves workspaces with and without an orchestrator. The old `docs/mockup.html` is superseded. This section is the source of truth; the mockup shows it, and its code is not a structure to copy.

- **Minimal.** Short labels, no explanatory text in the chrome, no type or kind pickers.
- **Header:** full width, 60px. The logo sits in a 60px cell on the left, above the workspace strip, so the header line and the strip's edge meet in one corner. Then the workspace title and a short subline (agent count, branch and repos when present), which opens the workspace's details, and on the right:
  - **Steps** toggle: shows the tool steps in every thread.
  - **Needs you:** one inbox with a count: plan gates (approve in place), questions from tasks on `input`, permission rows, and answers or line comments not sent yet. An item opens its node and artifact and flashes the node; Esc comes back.
  - **Send:** fills in and shows a count when something is pending. It opens a breakdown grouped by recipient (§5.2): each artifact and answer, the line comments, a checkbox and a recipient chip per group, and the overall note.
  - **Autonomy pill** (orchestrated only): the level; its popover has the three levels, the budget meter and the strategy.
  - **Metrics chip:** one "◔ 4/6 · $3.18" chip; the detail is in its popover.
  - **Branch map pill** (code): `+/−` of the branch. It opens the map in the sheet.
  - **All artifacts** (▤) with the count; it opens the list in the sheet.
  - Below about 900px of header width the pills drop to icons and the subline hides.
- **Workspace strip:** a 60px column of icons (initials plus a status dot, and a blue dot for news since you looked). Hovering opens it over the page, without moving anything, to show each workspace's title, status, the role that posted last, and `+/−` line counts for code. **New workspace** is at the bottom.
- **Timeline (home):** one column of nodes, oldest first. There are no agent tabs, no artifact tabs and no stage.
  - **Orchestrator node:** pinned at the head of the spine, not sticky: the timeline opens at its end (on load, on switching workspace and back home from an open node; following new entries while you're near the end), so the node sits out of view until you scroll up. It is one line by default, "● Orchestrator · n artifacts ▾" plus "You · n to approve" while it waits, and opens in place to its cards: the plan, the decision log, comparisons and later the retrospective. Open or closed is kept per workspace for the session. While it is closed, an artifact of its that waits on your answers shows as a chip on that line, so nothing that needs you is hidden. Opening a task node expands it in place and brings its end into view. The Orchestrator's messages sit on the spine between the task nodes and carry no artifacts; a gate stays on its message and in Needs you.
  - **Task nodes:** role, title, status, size and cost (dropped below 560px of width, and beside the sheet at 1280 or below). Clicking one expands it to its thread (posts, steps when shown, held messages, permission rows) and its artifact cards, and makes its agent the composer's recipient.
  - **Reopen:** an open node whose task is done, failed or cancelled and whose agent is closed shows a **Reopen** pill in its header, next to ⎇ (on phones too); not in an archived workspace, where the server would refuse it. It calls `workspaces.reopenAgent` (errors go to `ui.report`), and the agent becomes the composer's recipient. While it is open again the status reads "done", "failed" or "cancelled" followed by a quiet italic "reopened"; when it closes again after its turn, the marker goes and the pill comes back.
  - **Artifacts by latest editor:** a card sits on the node of the agent that posted its latest version, with "v4 by Designer · created by Scoper". The node it left keeps a dashed line, "↗ Scope: Checkout v2 moved to Designer · t3". Once that task is done its moved lines fold into "↗ 1 moved", which expands. Cards show the amber count of pending answers.
  - **Folding:** at 20 tasks or more, the done tasks, and the Orchestrator messages before the first open task, fold into one "17 done" row at the top. Running, waiting and queued tasks never fold.
  - **Breadcrumb:** "Orchestrator › Designer · t3" while a node is open; ✕ goes back to the Orchestrator.
- **Composer:** at the bottom of the timeline. It starts with a recipient chip, "To: Orchestrator ▾", which defaults to the Orchestrator or to the agent of the node or artifact you have open; a chip you picked yourself is blue and resets when you open something else. The picker lists every agent with role, task and status, and says what sending does (§5.2): held while it runs, resumes it when finished, picked up at once when it waits on you. For a fresh agent you ask the Orchestrator; without one the list ends with **+ New agent**. A "working" line with **Stop** shows while the recipient runs.
- **Side sheet:** on the right, 50% wide; the timeline keeps about 620px at 1280. It holds one of:
  - **An artifact:** the version picker (author and time of every version), the change note, a **Changes** switch, the controls and "Review in Send". Older versions are read-only, with a "Latest" link.
  - **The branch map** (code): the dyffle map with a repo filter, the whole branch versus each commit versus the uncommitted changes, a diff sheet with line comments and a **Viewed** switch. The header pill, the ⎇ chip on code tasks and `m` open it. It is easy to reach, not the default view.
  - **All artifacts** (▤): every artifact, grouped by latest editor with the same moved lines.
  - **⤢** expands the sheet; the timeline shrinks to a rail of status dots that stay clickable.
  - **Esc** closes the top layer and goes back one step, from any focus: a menu or popover, then the artifact you came from, then the timeline at the same scroll position. `m` toggles the map from anywhere but a text field.
- **Without an orchestrator:** the agents are the top-level nodes, with no spine and no autonomy pill. Each opens to its thread, with your messages, and its artifacts. **+ Add agent** ends the list.
- **New workspace:** goal, optional repos, and a branch field once a repo is picked. **Never ask which agents to start**; drums decides from the goal. No folder paths shown.
- **Add agent:** only "What should it do?". drums picks the role.
- **Phones (390px):** the timeline is home. The header has ☰ (the workspace strip as a drawer), ⎇, Needs you with its count, Send, and ⋯ (autonomy, metrics, map, all artifacts, steps). A task opens full-screen with its thread and artifacts and ←; the composer stays below and goes to that agent. An artifact opens full-screen; ← goes back to the task. The branch map is a bottom sheet at 60% that ⤢ makes full-screen. Needs you, Send and the recipient picker are bottom sheets.

---

## 3. Architecture

### 3.1 Principles

1. **Dependencies point inward.**
   - `protocol` (types) depends on nothing.
   - `core` (the domain logic) depends only on `protocol`, and does no I/O of its own.
   - Adapters (Claude, file storage, git, dyffle) implement interfaces that `core` defines.
   - `server` wires it all together.
   - `web` depends only on `protocol` and `artifact-kit`.
   - Nothing imports "upward".
2. **Ports and adapters.** Everything with a side effect is behind an interface in `core`:
   - running an agent
   - storing data
   - git
   - code review (dyffle)
   - the role-picking model call
   - the clock and id generation
   
   Tests run `core` against in-memory fakes.
3. **Registries for everything that will grow.** Roles, tools, artifact kinds and HTTP route groups are each a list of small modules registered in one place. Adding one is **one new file plus one line** in its registry; no `switch` statements over role or kind names anywhere else.
4. **One composition root.** `server/src/main.ts` builds the adapters, the registries and the services, and passes them in. No module creates its own dependencies, and there are no module-level singletons.
5. **Events, not calls, across boundaries.** `core` emits typed domain events (`agent.status`, `post.created`, `artifact.version`, `map.changed`…). The HTTP layer streams them to the browser, and nothing in `core` knows the UI exists.
6. **Validate at every edge** with zod: HTTP bodies, tool inputs, files read from disk, model output.
7. **Small files, one concept each.** A file past ~300 lines is a sign it holds two things. Each package exposes its public API from `src/index.ts`; no deep imports between packages.

### 3.2 Packages (npm or pnpm workspaces)

```
drums/
  packages/
    protocol/      types and zod schemas shared by everything
    core/          domain services, interfaces (ports), registries, events. No I/O.
    server/        adapters, HTTP and live stream, composition root
    web/           Vue 3 frontend
    artifact-kit/  artifact stylesheet and color tokens, iframe bridge script
    cli/           `drums` (start and open the browser), `drums post` / `drums artifact` fallbacks
  docs/
    spec.md        this file
    mockup.html    the first clickable mockup, superseded (§2)
```

### 3.3 `protocol`

Plain types and zod schemas: `Workspace`, `Agent`, `AgentStatus`, `RoleId`, `Artifact`, `ArtifactVersion`, `Post` (a union: `note | version | checkpoint | message | feedback | handover`; `checkpoint` only in older workspaces), `Focus`, `Feedback`, `Answer`, `DomainEvent` (a union), and the request and response bodies of the HTTP API. Nothing else.

### 3.4 `core`

```
core/src/
  ports/            interfaces only
    agent-backend.ts   start a session, send a message, interrupt, resume; streams AgentEvents
    store.ts           workspaces, agents, posts, artifacts, answers
    git.ts             worktrees, branches, changes
    code-review.ts     the subset of dyffle drums uses (see §7)
    role-picker.ts     goal → [{ role, instruction }]
    clock.ts, ids.ts
  roles/            the role registry
    registry.ts
    scoper.ts  researcher.ts  designer.ts  coder.ts  reviewer.ts
  tools/            the tool registry; handlers call services, never adapters directly
    registry.ts
    post.ts  artifact-list.ts  artifact-read.ts  artifact-create.ts  artifact-update.ts
    impact.ts  request-input.ts  feed.ts
  artifacts/        artifact kinds registry (html, branch-map), versioning, conflict check
  workspaces/       create, open, archive; status aggregation
  agents/           AgentService: lifecycle, context injection, end-of-turn checks
  feedback/         collecting answers, routing Send to authors, the feedback message format
  focus/            turning a Focus into the block sent with a message
  events/           typed event bus
  index.ts
```

**A role is data plus a prompt**, so adding one never touches the core:

```ts
export interface RoleDefinition {
  id: RoleId;                       // 'reviewer'
  name: string;                     // 'Reviewer'
  summary: string;                  // used by the role picker to choose roles
  prompt: string;                   // the role prompt, including its work loop
  tools: ToolId[];                  // which registered tools it gets
  needsRepo?: boolean;              // Coder: true
  access?: SystemAccess;            // what it can touch besides its tools (§4.1)
  defaultArtifactKind?: ArtifactKindId;
  writesDesigns?: boolean;          // Architect: its overview lists each repo's design path (§4.2)
  talksToUser?: boolean;            // Review Buddy: request_input asks the user even on a delegated task
  modelRules?: string[];            // its own rules in "working in the model", after the shared ones (§4.2)
}
```

**A tool is a schema, a description written for the agent, and a handler:**

```ts
export interface ToolDefinition<I> {
  id: ToolId;
  description: string;              // says WHEN to use it, not only what it does (§6.1)
  input: z.ZodType<I>;
  handle(input: I, ctx: ToolContext): Promise<ToolResult>;  // ctx carries workspace, calling agent, services
}
```

**An artifact kind** declares how versions are stored and validated, and which frontend renderer shows it. The two kinds are `html` and `branch-map`. A future kind, such as a table or a diagram, is one more entry.

### 3.5 `server`

```
server/src/
  main.ts                 composition root
  adapters/
    claude/               AgentBackend on the Claude Agent SDK; RolePicker on the Anthropic API
    fs-store/             Store on .drums/ files
    git/                  Git via execa
    dyffle/               CodeReview: one LiveSession per worktree, each in a child process (§7)
  mcp/
    sdk-tools.ts          exposes the tool registry as the Agent SDK's in-process tool server
    stdio.ts              the same registry as a standalone MCP server (@modelcontextprotocol/sdk), for other clients
  http/
    app.ts                Hono app
    routes/               one file per resource: workspaces, agents, messages, artifacts, answers, feedback, map
    stream.ts             Server-Sent Events: domain events per workspace
```

The two MCP files are **adapters over the same tool registry**. A tool is written once.

### 3.6 `web`

Vue 3, Vite and TypeScript, with Pinia.

```
web/src/
  api/          typed client for the HTTP API, plus the live-update subscription
  live/         registry of live modules: each store's handler for the events it cares about
  stores/       one Pinia store per concept: workspaces, agents, tasks, threads, artifacts, answers, focus, map, metrics, news, orchestration, strategies, role-prompts
                sheet (the side sheet's layers: Esc stack, ⤢, map kept alive), recipient (the chip you picked), ui (toggles, dialogs, drawer, page)
  orchestration/  pure view logic, tested: timeline.ts (nodes, latest editor, moved lines, folding), send.ts (groups by recipient, held/resume/now), inbox.ts (Needs you items)
  composables/  useEscStack, useOpenNode, useRecipient, useSendGroups, useInboxNavigation, useHistoryBack (phone ←), useKeyboardViewport, useDismiss, usePastedImages, useWorkspaceSummary
  components/
    header/         AppHeader, NeedsYou, SendBreakdown (a RecipientMenu per group), AutonomyPill (AutonomyControl in a popover), MetricsChip (MetricsPopover), MoreMenu (⋯ on phones)
    layout/         AppLogo, WorkspaceStrip, WorkspaceDetails, SendButton, SideSheet, SheetControls (⤢ ✕), SheetBack (← on phones), ConnectionLost, EmptyState
    timeline/       Timeline, OrchestratorNode, TaskNode (with a body: Thread and NodeArtifacts), NodeArtifacts (ArtifactCards and MovedLines), ArtifactCard, MovedLine, DoneFold, Breadcrumb, LogLine, StatusRail (the rail under ⤢)
    chat/           Thread, PostCard, HeldRow, PermissionRow, Composer, FocusChip
    artifacts/      ArtifactView, AllArtifacts, VersionPicker, VersionMenu, ChangesSwitch, renderers/ (one per artifact kind: HtmlArtifact, BranchMap)
    map/            MapSheet (the map in the sheet, kept mounted), MapFrame
    dialogs/        NewWorkspace, AddAgent
    shared/         RecipientMenu (chip and picker), ResponsivePanel (popover, or bottom sheet on phones), StatusDot
    orchestration/  AutonomyControl, BudgetMeter
    metrics/ settings/   as they are
  renderers.ts  artifact kind → renderer component registry (mirrors core's kinds)
```

- **HTML artifacts** render in a sandboxed iframe that may run scripts but nothing else. `artifact-kit`'s bridge script inside it reports control values over `postMessage`. Never inject artifact HTML into the app's own page.
- **The branch map**, at first: the dyffle viewer in an iframe, served by the drums server from the session's data.
- **The timeline** replaces `TaskTree`, `TaskTimeline`, `OrchestratorRail`, `TimelineLane` and `TreeSummary`. In a workspace without an orchestrator its nodes come from the agents. Grouping by latest editor needs no new data: a version's author is an agent, and an agent has its task.
- **Gone:** `ChatRail`, `ChatFab`, `ArtifactStage`, `StageBar`, `AgentTabs`, `ArtifactTabs`, `PhoneTabs`, and `WorkspaceDetails`' autonomy section.
- **Styling:** plain CSS with the dyffle viewer's color tokens, which live in `artifact-kit` so the app and the artifacts share them, including dark mode.

---

## 4. Agents

### 4.1 Lifecycle

- **Starting:** `AgentService.start(workspace, role, instruction)` opens a session through the `AgentBackend`, with:
  - the workspace folder as working directory
  - the role prompt and the artifact contract (§5.1)
  - the role's tools
- **Saving:** the session id is stored, so agents resume after a restart.
- **Status:** `running` while a turn is in progress, `review` when it ends normally, `input` after `request_input` or while a permission prompt waits, `idle` after Stop.
- **Handover:** an agent calls `handover` when its part is done, and drums continues with that role's newest open agent, or starts one if it has none. It is recorded when the tool is called and fires only when the turn really ends: after the end-of-turn checks and any nudge they cause, with outcome success and no Stop or `request_input`. Anything else drops it. A role with `handoverNeedsOk` (the Coder) gets an allow/deny row in the sender's thread first. A receiver that is running or waiting on you refuses it, as does a fourth handover in a row (a message or Send resets the count), and a refusal shows in the sender's thread with the sender on `input`. After a handover that fired the sender goes `idle`, not `review`, since `review` would claim the workspace is ready while the next agent works. The receiver gets the instruction in a `<drums-handover from="…">` block.
- **Stop** interrupts the session.
- **Close** ends the session for good and takes the agent out of the recipient picker. What it posted stays, and its name still shows on it.
- **Reopen** (`AgentService.reopen`) opens a finished task's agent again, so the user can ask it follow-up questions with its full context. It is refused (409) for an agent that is open, one whose role orchestrates, one that worked on no task, one whose task isn't final (done, failed or cancelled), and in an archived workspace. The `closed` check is repeated inside the store update, so two tabs reopening at once give one "Reopened" step and one event, and the other gets the 409. It keeps `sessionId`, so the next message resumes the same session; it sets `reopened: true`, drops `maxCalls` (the task's size bounded the task, not the follow-up) and emits `agent.reopened` with the record. The task stays as it is: it is not run again, the orchestrator isn't woken or updated, and the end-of-turn report_back nudge (§4.3) skips a reopened agent. Its session has neither `report_back` nor `handover`, and `orchestrator.report` refuses a report from a reopened agent or for a final task ("Your task is over: answer the user directly."). The usage limit doesn't pause it (`pausesOnLimit` is false for a reopened agent and for any agent whose task is final): its turn just ends and it closes, and the limit pause drops an agent that is closed or gone at the reset instead of retrying it, so it never holds the workspace. Follow-ups after a reopen count towards the task's usage (`byTask`), as its turns carry the task. After each turn `closeIfReopened` closes it again (`agent.closed`, `reopened` cleared), unless it waits on the user: status `input` (`request_input`, a permission or gate row), something still held for it, or a turn still running. At server start `recover` closes a reopened agent the same way, unless it waits on the user (status `input` or a pending gate row): a restart mid-turn doesn't leave it open. Edit rule: while a task of a role that `needsRepo` (the Coder) runs or waits, a reopened agent may not change code: `AgentSessionOptions.editsBlocked` gives the reason, and the server's `reopenedEditGuard` PreToolUse hook (before auto mode's classifier) denies Edit, Write and NotebookEdit with it and asks the user for Bash. Otherwise it edits as before.
- **Access:** `shell-and-files`, which every role has, is the user's own Claude Code setup: shell, files, web, MCP servers, skills, plugins, hooks and CLAUDE.md. Only `AskUserQuestion` and plan mode stay off, since `request_input` does that job. Sessions run in `auto`: a classifier approves or denies each call, and what it can't decide sets the agent to `input` with an allow/deny row in its thread. Without `auto` on the account or model, everything that needs approval gets a row. The working directory is not a security boundary. `tools-only` remains for a role that should have nothing but its tools. Changing code stays the Coder's job, by its prompt. Edits inside the workspace folder pass without asking, except for a role that `writesDesigns` (the Architect): it passes without asking only under `designs/` (`DESIGNS_FOLDER`, shared with `code-sessions.ts`), and an edit in a worktree or anywhere else goes to the user. The role reaches the permission gate as `AgentSessionOptions.writesDesigns` → `createClaudeBackend` → `createPermissionGate(cwd, emit, { writesDesigns })`, and its permissions step names "the designs folder". Other roles are unchanged.
- **Tool steps** stream as events and fill the Steps view.
- **The Architect** designs the structural model before code is built. It writes one dyffle design per repo (`dyffle.design.json`: `modelVersion: 1`, `source: "design"`, `title`, `mechanisms`, `entities`, `rules`, `openQuestions`, ids in kebab case) at the path its overview lists, in the workspace's `designs/` folder and never in a worktree (§7). It edits there without asking; any other edit goes to the user (see **Access**). It reuses the model's ids and copies unchanged fields word for word (a reworded field shows as `differs`), states a field to pin it (a field the design leaves out never differs, Q13), and keeps cross-repo dependencies in the plan rather than in `dependsOn` (Q12). It plans from the model and the goal only, never from the source: its prompt swaps the shared `readingTheCode` block for `readingTheModel` (the overview's model section, `model_element`, `impact`, the goal, scope and decisions; for a repo without a model it plans from the goal alone and the design starts the model). Its method, ported from the `model-driven-dyffle` skill: three layers (entities: what they hold and their invariants; mechanics: one owner per piece of logic, each with responsibility, hides, interface, depends on and rejected alternative; implementations: the places that consume a mechanic plus rules, not in the design file since dyffle infers them), four reasoning questions (what knowledge could get duplicated, each mechanic's secret, the simplest interface, the naive alternative or why the naive approach is fine), a weak-vs-strong example and a quality check before it posts. Items are marked new or changed, and the design holds no file paths or task lists. Open questions are numbered, each with its options and what changes structurally per option, so the user can answer "1: B". They go in one model artifact that also shows the model readably (an entities table, a block per mechanic, the implementations and rules), so the user reviews the structure, not the JSON; each answer moves into the design and the artifact, and the question leaves both (Q4). It checks its work with `model_element` and the map's overlay, and writes no code and no tags. Tools: the usual artifact, post, feed, `request_input` and `handover` set, plus `impact` and `model_element`. Default task kind: `design`. It doesn't need a repo, so the end-of-turn checks for repo roles (§4.3) leave it alone, but the role picker offers it only when repos are attached (§4.4).
- **The Review Buddy** (`review-buddy`, `talksToUser`) stays open next to the user through a review: it answers their questions (reading code, diffs and artifacts, with `impact`), logs each agreed fix in one "Fixes: …" artifact (where, what's wrong, the fix, the role, must or nice) and changes nothing itself. It ends every answer with `request_input`. Delegated, that question still goes to the user, not the orchestrator: `question()` returns false for a `talksToUser` role, so the agent shows Needs input, its task stays `running`, `owesReport` is false until the user answers (no `task-not-reported` nudge), and `task_board` marks the task `withUser`; the timeline shows it as "waiting on you". When the user says done it reports the fix list back, and the orchestrator delegates one fix task per role, must-fix first. Opened by hand it hands over instead (usually to the Coder). Tools: the usual artifact, post, feed, `request_input` and `handover` set, plus `impact`. Default task kind: `review`.
- **Designs in an orchestrated workspace (D4, Q1, Q3, Q5, Q11):** model-driven planning runs in orchestrated workspaces only. The orchestrator first locates the goal in the model of each model-aware repo. A goal that adds a mechanism or entity, or changes a responsibility, interface or `dependsOn`, gets a design first: the first task is an Architect task, and the plan says "design first: <ids>". Anything else skips the design, while the model rules still apply to the builders. An untagged repo gets a design only when the user asks; the first design then starts its model (D5). A design therefore means two approvals: first the plan with the Architect task, then, once the design is written and its open questions answered, the build plan that names the design. The build plan's row names the design under "approving this plan approves it": per repo, the ids still planned or differing and the design file's path, so the user can open what they approve, plus the Architect's questions artifact by title when there is one (`designs.questions`: the latest unarchived artifact first posted by an agent of a `writesDesigns` role). The guard's check is `designRefusal` in `guard-service.ts`. At autonomy 1–2 in an orchestrated workspace, a task for a role that `needsRepo` (the Coder) is refused with `DESIGN_FIRST` while the latest approved plan has a `writesDesigns` step and no design exists yet (wait for the Architect, propose the build plan, delegate once it is approved), and with `DESIGN_AFTER_PLAN` while a design file was written after the latest approved plan was proposed; proposing a new plan and getting it approved lets the build through. The check runs on `delegate`, on `retry_task` (`beforeRetry` takes the role; the retry records the plan approved now, falling back to the failed task's plan) and when a queued task starts: a refused queued task fails with the refusal message, so the orchestrator hears it and re-plans, and a task can go queued → failed. Other roles are never held, and at autonomy 3 or in a workspace that isn't orchestrated there is no gate, so the orchestrator reviews the design itself. On `finish_job` drums removes every design (Q11): the tags are the model from then on. What was still `planned` or `differs` doesn't stop the finish (D6); it is listed in the "Job finished" note and in the answer (`unbuilt`), for the orchestrator's summary; both leave the paths out, since the files are gone.

> The Claude Agent SDK's exact function and option names must be checked against its docs (`code.claude.com/docs/en/agent-sdk`) when writing `adapters/claude`. Nothing outside that folder may depend on them.

### 4.2 Context the agent gets

- **First turn:** a short workspace overview: goal, the other agents and their roles, the roles it can hand over to, each artifact with its latest version and author, the last few posts, and on code the branch and a change summary. It contains pointers, not content; the agent fetches detail with its tools.
- **The model (model-aware repos):** for each repo whose code tags at least one `@mechanic` or `@entity` (D2), the overview adds a `model of <repo>/ (mechanics and entities)` section; the header adds `; model_element gives one in full` only when the reader's role has the `model_element` tool. The section has one line per id, `kind id: responsibility · dependsOn a, b`, with a design status only when something is still to build: `planned, no code yet` or `differs from the design` (a built element, or one tagged outside the design, needs nothing and shows none). When the repo has a design, the design's counts follow: `design: N planned, N built, N differs, N tagged outside it`. A design file that doesn't read shows as one `design unreadable: <error>` line at the top of the section, also for a repo with no tags. Then, once, `working in the model`, built per role by `modelRulesFor()` (D3): every role gets the reading rule (locate every change in the model first: which mechanics and entities it touches); a role that writes code (`needsRepo`) also gets the building rules (put new code in an existing mechanism or tag a new one with one home per id, never patch locally what a mechanism owns, keep `@dependsOn` true). So the Architect, which writes designs and no code, reads the model but is not told to tag. A repo with a design but no tags yet gets these sections too, so a Coder building from a design has them from the first commit. The reader's role adds its `modelRules` after these: the Coder tags the pieces a commit builds in that commit with one home per id, tags only new code and leaves existing untagged code alone, never tags implementations, and takes `unknown-id` / `planned-dependency` warnings as fine while the missing piece lands later; the Reviewer (Q9) checks the mechanisms a change touches, undeclared or unused dependencies, and any design element left `planned` or `differs`. An orchestrating role builds nothing, so its `modelRules` replace the shared ones: the orchestrator gets the model lines, then where to locate the goal and when a change needs a design. A repo with no tags, no design and no design error gets nothing. `model_element` fetches one id in full.
- **Designs (`writesDesigns`):** for a reader whose role writes designs (the Architect), the overview adds a `designs` section with each repo's design path, from `CodeService.design()`.
- **Every message:** a focus block in front of the user's text:

  ```
  <drums-focus>
    artifact: a1 "Scope: Checkout v2", viewing v2 (latest, by Scoper)
  </drums-focus>
  review this
  ```

  The composer shows that focus as a removable chip (`About: Scope: Checkout v2 · v2 ×`), so the user sees what "this" means. With no focus and several artifacts, the agent asks via `request_input` instead of guessing.

### 4.3 End-of-turn checks

Prompts are followed most of the time, not always, so the app checks when a turn ends:

- **Uncommitted changes:** for a role that works on repos, if any worktree has uncommitted changes, the agent gets one short system message telling it to commit. drums never commits for it.
- **An artifact file written without `artifact_update`:** the same nudge.
- **Errors in the model check (Q6):** for a role that works on repos, drums runs dyffle's `modelCheck(model, design)` on each repo through the `CodeReview` port (`modelCheck()`). Errors (`conflict`: two homes for one id, or one id as both kinds; `several-ids`: two ids on one declaration) nudge the agent with the problem lines, at most ten. The check runs on the whole branch and drums can't cheaply tell which errors the base branch already had, so the nudge limits itself to errors this branch introduced: fix those and commit, leave errors that were already on the base branch, and don't retag existing code for them. Warnings never nudge: `unknown-id` and `planned-dependency` are fine while the missing piece lands later. It doesn't block, and drums never changes tags itself.
- **Counting:** each nudge is counted per role. Frequent nudges mean the role prompt or the tool description needs fixing.

Implement these as one `TurnCheck` registry in `core/agents`, so new checks are one file each. A check's `detect` may return lines that go under its nudge, to say what exactly.

### 4.4 Picking roles

drums never asks which agents to start.

- **New workspace:** one model call with structured output reads the goal and returns `[{ role, instruction }]`, choosing from the role registry's `summary` fields, so new roles are picked up automatically. A Coder is only chosen when repos are attached. If the call returns nothing usable, start a Scoper.
- **Add agent:** the same call with "pick exactly one", given the instruction and the workspace overview.
- **Through the API:** `POST /api/workspaces` may name `agents` itself, for callers that run a fixed workflow. Then there is no model call: exactly those agents start with exactly that text, and the request's `title`, if any, is the title. An unknown role, or one that needs a repo when none is attached, refuses the request before anything is created.

Use the current default Claude model (`claude-opus-5-5`) unless configured otherwise, and keep the model id in config, not in code.

---

## 5. Artifacts and feedback

### 5.1 The artifact contract (goes into every role prompt)

- **HTML:** a fragment, no `<html>` or `<head>`. Use `artifact-kit`'s classes and color tokens so it follows light and dark mode. No network requests.
- **Answers:** every `input`, `select` and `textarea` with a `name` is an answer. Put `data-label` on its container; that's what the Send panel shows. The value as posted is the default, and only changed values are pending.
- **Changes:** mark sections changed since the previous version with `class="chg"`. Give every version a one-line `note`.
- **Sharing:** artifacts are shared. `artifact_update` takes `base_version` and is refused if a newer version exists. The refusal returns the latest version, and the agent merges into it and retries.

### 5.2 Send

**Send** groups pending input by recipient:
- answers go to the agent that posted the artifact's **latest** version (its latest editor)
- code line comments go to the Coder: the first open agent whose role works on repos
- the overall note goes along with the first group

That is each group's default. The user can change a group's recipient to any open agent in the Send breakdown; it then shows "Changed from Coder (latest editor) · Reset". `SendFeedbackRequest` gets an optional `recipients`: the default recipient's id mapped to the chosen one. Without it, Send routes as above.

What happens depends on the recipient's status, for Send and for a composer message alike:
- **Running:** the message is **held** and delivered when the turn ends, shown as "Held" in the thread. Several held messages to one agent go out together, in order, as one message. **Stop and send now** stops the agent and sends at once; a plain **Stop** keeps them held (with **Send now** and **Cancel**), while a failed or normal turn end sends them. A task agent's task stays open until what was held for it went. Held messages live in memory: a restart loses them, and a held Send's answers are then pending again on the latest version. Send is no longer refused.
- **Waiting on you** (`input`): it picks the message up at once.
- **Finished** (`review` or `idle`): the message resumes the same session on its task, with its context, and its node goes back to running. New work goes through the Orchestrator, or **+ New agent** without one.
- **Reopened** (§4.1): every message delivered to it, held or not, starts with `REOPENED_NOTICE`, a `<drums-reopened>` block saying the task is over and stays so, not to report back, that it closes again when the turn ends, and the edit rule; the user's text follows after a blank line. Its node does not go back to running.

Each recipient gets one message:

```
<drums-feedback artifact="a1" title="Scope: Checkout v2" version="2">
  <answer name="q-psp" label="Wallet payments provider">Stripe</answer>
  <answer name="scope-promo" label="Promo codes in checkout">in</answer>
  <overall>Keep it small</overall>
</drums-feedback>
```

Line comments use the Markdown that `dyffle comments` produces.

---

## 6. Tools

| Tool | Does | Notes |
|---|---|---|
| `post({title, message})` | a note in the agent's thread | Markdown; `` `symbols` `` link to the map |
| `artifact_list()` | `[{id, title, kind, latest, by}]` | |
| `artifact_read({id, version?})` | `{html, version, by, note}` | |
| `artifact_create({title, html, note})` | `{id, version: 1}` | |
| `artifact_update({id, base_version, html, note})` | `{version}` or a conflict with the latest | |
| `impact({target?})` | dyffle `query()`: callers, routes, tests, breakage; no target = branch summary. In a model-aware repo it adds a **Mechanisms** section naming the mechanic or entity that owns each symbol it mentions | |
| `model_element({repo?, id})` | one mechanic or entity in full: fields, design status and differences, rules and open questions on it, uses, undeclared and unused dependencies, symbols, implementations, warnings | no repo = every repo; an unknown id lists the known ones |
| `request_input({reason})` | sets the agent to Needs input | |
| `propose_plan({tasks})` | the orchestrator's plan, as an allow/deny row in its thread | with a design, the row names it per repo (ids planned or differing, and the file's path) and the Architect's questions artifact: approving the plan approves the design (Q3). A design takes two plans: the Architect's, then the build's |
| `delegate({role, title, instruction, …})` | a task for a fresh agent of that role | at autonomy 1–2 refused before an approved plan, and for a `needsRepo` role while the approved plan's Architect step has no design yet (`DESIGN_FIRST`) or a design is newer than that plan (`DESIGN_AFTER_PLAN`); the same check runs on `retry_task` and when a queued task starts (§4.1) |
| `finish_job({summary})` | finishes the job: `{finished, retrospective, next}`, plus `unbuilt` and a `designNote` when a removed design had ids left | refused while a task is open; removes the designs, `unbuilt` lists per repo what was still planned or differs, without paths (Q11) |
| `handover({role, instruction})` | passes the work to another role when this turn ends | one per turn; see §4.1 |
| `feed({since?})` | other agents' posts in this workspace | for coordination |

The tool server knows the calling agent, so attribution is automatic.

### 6.1 Tool descriptions

Each description says **when** to call the tool. Example:

```
impact: Ask what a symbol or file is connected to and what the branch did to it.
Call it before you change a symbol other code may depend on, to see who you could
break. Call it with no target after each step, before you commit.
```

Role prompts describe the work loop around the tools. For the Coder: small steps; after each, run the tests, call `impact`, then commit with a message written for the reviewer; end every turn with the changes committed or with a `request_input`. Agents use git and `gh` freely: drums doesn't stop them branching, pushing, opening pull requests or merging, and has no PR feature of its own.

---

## 7. Code workspaces and dyffle

drums uses dyffle (the `dyffle` package on npm, 0.10 or later) as a library and **owns its lifecycle**. Agents never start `dyffle watch`.

- **Creating:** `git worktree add` per repo into the workspace folder, all on the workspace branch, each from the base branch picked for that repo.
- **Sessions:** one `LiveSession` per worktree with `baseRef` set to its base branch, each in a child process of its own (`adapters/dyffle/host.ts`, over IPC), so indexing never takes the server's CPU or memory and a crash ends only that map. drums calls `announce()` with its own URL, so `dyffle comments` still works from an agent's shell, and `unannounce()` when it stops the session. Each session keeps a dyffle of the whole branch, one per commit and one of the uncommitted changes. `subscribe()` events (`views`, `status`, `review`) become domain events.
- **Pausing:** only workspaces that are open or have a running agent keep sessions. The rest are stopped and resumed on demand; a resumed session reads its commit dyffles from its cache. The base-index cache is shared across worktrees (`baseCacheDir`).
- **Designs:** drums keeps one design per repo, `<workspace>/designs/<repo>.dyffle.design.json`, in the workspace folder next to the worktree and never in it, so it is never committed. The session links its model with that design when the file exists (dyffle's design overlay and Mechanisms lens), and restarts when the file appears, changes or goes. `core` reads and removes the files through the `DesignFiles` port (`writtenAt(path)`, `remove(path)`; a `node:fs` adapter in `server`): `CodeService.designs()` lists each repo's design with when it was last written, without reading a model, and `removeDesigns()` removes them all. `finish_job` removes them (Q11), so each session restarts without its design and the tags are the model from then on. The guard compares the newest write with the approved plan (§4.1).
- **An unreadable design:** a design file that doesn't read, or that dyffle can't start with, never takes a session down. The host keeps the previous design, or none when there was none, and reports the problem as `CodeModel.designError`; the restart is chained so one failure doesn't stall later calls, and a session whose start fails is stopped. After a host restart it opens the new design, falls back to the previous one, then to none, so a session always runs. While the error stands, the plan row says "design unreadable: <error>" for that repo and `propose_plan` refuses until the file reads. `finish_job` still removes the file, and reports the repo in `unbuilt` with its `error`; the "Job finished" note lists it as "design unreadable: …". `model` parses the branch index once per index version and drops that cache on every open and close.
- **The model:** `CodeReviewSession.model()` gives the structural model of the live branch, in drums' own shape (`ports/code-model.ts`): the tagged mechanics and entities, then the ones the design only plans, each with its design status, and the design's counts, rules and open questions. `CodeService.models()` gives it per repo, and `modelAware()` the repos that tag at least one element. The overview, `impact` and `model_element` read it from there.
- **The branch map** combines the repos' merged indexes, one band per repo. The map does not track which agent changed what.
- **Reviews:**
  - comments and Viewed state stay in each worktree's `.dyffle/reviews/`
  - drums reads and writes them through the session (`review()` / `saveReview()`)
  - Send routes them (§5.2)
- **All of this sits behind the `CodeReview` and `Git` ports.** `core` never imports dyffle.

---

## 8. Storage

All state is files, so it is inspectable and survives restarts. Behind the `Store` port, so a database can replace it later.

```
~/.drums/
  config.json                 projects (repo paths), workspaces root, model ids
  roles/<role>/v3.md          saved overrides of a role's approach, never rewritten
  roles/<role>/current.json   which version new agents of that role start with (0: built-in)
  strategies/<id>/v3.json     saved versions of a strategy, never rewritten
  strategies/<id>/meta.json   its current version, and whether it is deleted
<workspaces root>/<workspace-slug>/
  .drums/
    workspace.json            goal, repos, branch, bases, agents (role, session id, status)
    posts/0007.json           the feed (one file per post)
    turns/0012.json           one per finished agent turn: outcome and usage (tokens, cost)
    tasks/t3.json             one per delegated task: status, agent, result, times
    status/0042.json          one per agent status change, for time waiting on you
    decisions/0003.json       the orchestrator's decision log
    proposals/p2.json         changes proposed in a retrospective, and what became of them
    artifacts/<id>/meta.json  title, kind, whether it is archived
    artifacts/<id>/v3.html    versions are immutable
    artifacts/<id>/v3.json    author, note, time
    answers/<id>-v3.json      pending answers, so a reload keeps them
    images/<id>.png           images pasted into the composer, immutable
  designs/<repo>.dyffle.design.json   the repo's design, if it has one (§7); never in the worktree
  <repo>/                     a worktree per attached repo (its own .dyffle/ inside); a repo can't be named designs (CodeService.attach refuses it)
```

Write atomically (temp file plus rename). Never rewrite a version file.

---

## 9. HTTP API (outline)

REST for actions, one Server-Sent Events stream per open workspace for everything that changes.

```
GET    /api/workspaces                      list (for the strip)
POST   /api/workspaces                      { goal, repos: [{ name, base }], branch?, title?, agents?: [{ role, instruction }] }
GET    /api/workspaces/:ws                  full state for one workspace
GET    /api/workspaces/:ws/stream           SSE: DomainEvent
POST   /api/workspaces/:ws/agents           { instruction }  → role picked by drums
POST   /api/workspaces/:ws/archive          stops its agents; worktrees, branches and posts stay
POST   /api/workspaces/:ws/restore
POST   /api/workspaces/:ws/agents/:a/messages   { text, focus?, images? }
POST   /api/workspaces/:ws/agents/:a/stop
POST   /api/workspaces/:ws/agents/:a/close
POST   /api/workspaces/:ws/agents/:a/reopen    → the Agent (reopened: true); 409 when refused (§4.1); emits agent.reopened
GET    /api/workspaces/:ws/images/:name     a pasted image
GET    /api/workspaces/:ws/artifacts/:id/versions/:v
POST   /api/workspaces/:ws/artifacts/:id/archive   a new version brings it back
POST   /api/workspaces/:ws/artifacts/:id/restore
PUT    /api/workspaces/:ws/artifacts/:id/answers  { version, answers }
POST   /api/workspaces/:ws/send             { overall? }  → routes pending feedback
GET    /api/workspaces/:ws/map/...          the dyffle LiveSource data for the map iframe
```

One route file per resource, each registered in `http/app.ts`.

---

## 10. Stack

| Concern | Choice |
|---|---|
| Language and runtime | TypeScript, Node 20+, ESM (same as dyffle) |
| Monorepo | npm or pnpm workspaces |
| HTTP | Hono with its Node adapter; typed client shared with `web` |
| Live updates | Server-Sent Events |
| Agents | Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`), only inside `adapters/claude` |
| Role picker | Anthropic API (`@anthropic-ai/sdk`) with structured output, only inside `adapters/claude` |
| MCP | the Agent SDK's in-process tool server; `@modelcontextprotocol/sdk` for the stdio variant |
| Validation | zod |
| Git | `execa` around `git` |
| Code review | `dyffle` (library) |
| Frontend | Vue 3, Vite, Pinia, plain CSS with shared tokens |
| Tests | Vitest (core with fakes; adapters with temp dirs); Playwright later |

---

## 11. Milestones

Each milestone ends in something usable. Don't start the next before the current one works end to end.

1. **M0, scaffold.** All packages, build, lint, tests, an empty composition root, `drums` starts a server and opens the browser with the header, strip and an empty stage. The registries exist with one dummy entry each.
2. **M1, one agent, HTML artifacts.**
   - Create a workspace (no repos), with one Scoper started by default and no role picker yet.
   - The thread shows the agent's posts and steps, and the composer sends messages.
   - The tools `post`, `artifact_*` and `request_input` work.
   - Artifacts render in the sandboxed iframe, with versions, change highlighting and pending answers.
   - Send delivers feedback, and the agent posts the next version.
3. **M2, several agents.** Agent tabs, add agent, status aggregation, the focus block and chip, the first-turn overview, routing Send to authors, `artifact_update` conflicts, `feed`.
4. **M3, code.** Repos and worktrees, the dyffle sessions, the branch map in an iframe, `checkpoint`, line comments and Viewed, PRs. `impact` once dyffle items 1–3 land.
5. **M4, autonomy.** The role picker, end-of-turn checks, pausing idle dyffle sessions, the collapsible rail and phone layout, resume after restart.

M5 to M25 (orchestration, metrics, strategies, retrospectives) are in the git log.

6. **M26–M30, UX overhaul (Mockup B, §2).**
   - **M26, core Send.** Hold messages and Send to a running agent and deliver them when the turn ends, with stop and send now; resume a finished agent; `recipients` on `SendFeedbackRequest`.
   - **M27, web timeline home.** One `Timeline` for orchestrated and peer workspaces: the pinned Orchestrator node, task nodes with their thread and artifact cards by latest editor, moved lines, done tasks folded at 20+, the breadcrumb. Agent tabs, artifact tabs and the stage go.
   - **M28, side sheet.** Artifacts, the branch map and all artifacts in one right sheet that expands, with the Esc stack and `m`.
   - **M29, header and recipient picker.** Needs you, the Send breakdown with a recipient per group, the autonomy pill, the metrics chip, the map pill, and the composer's recipient picker.
   - **M30, phone.** Timeline-first, full-screen task and artifact views, bottom sheets, the strip as a drawer.

---

## 12. Not decided yet

- Cost and usage display per agent and per workspace.
- Deleting workspaces, including removing worktrees. Archiving keeps them.
- Splitting the dyffle map into an importable module, replacing the iframe (later, in dyffle).

## 13. Not in scope

Hosting or multi-user use, authentication, other model providers, and editing artifacts by hand in the UI.
