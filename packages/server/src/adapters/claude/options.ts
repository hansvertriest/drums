import { createSdkMcpServer, tool, type CanUseTool, type HookCallback, type Options } from '@anthropic-ai/claude-agent-sdk';
import type { AgentSessionOptions, SystemAccess } from '@drums/core';
import { toMcpTools } from '../../mcp/sdk-tools.js';
import { qualifiedToolName, SERVER_NAME } from './messages.js';
import { reopenedEditGuard } from './permission-gate.js';

/** Built-ins that wait on a person at the terminal. In drums, request_input does that. */
const TERMINAL_ONLY_TOOLS = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode'];

/**
 * A second lock behind the options below: anything else that ever reaches the permission
 * flow is denied here, whatever the SDK's defaults become. Hooks run before everything else.
 */
export function denyOtherTools(allowed: readonly string[]): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse' || allowed.includes(input.tool_name)) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `${input.tool_name} is not one of this role's tools.`,
      },
    };
  };
}

export interface PermissionChoices {
  /** Where calls the SDK won't decide go, for `shell-and-files`. */
  canUseTool?: CanUseTool | undefined;
  /** Off, a session is in the fallback from the start, as if `auto` weren't available. */
  classifier: boolean;
}

const BY_ACCESS: Record<SystemAccess, (allowed: string[], choices: PermissionChoices) => Partial<Options>> = {
  // Exactly the role's tools. `tools: []` takes every built-in out of the session, including
  // subagents and tool search; `dontAsk` and `permissionPrompts: 'none'` turn whatever would prompt into a denial.
  'tools-only': (allowed) => ({
    tools: [],
    permissionMode: 'dontAsk',
    permissionPrompts: 'none',
    hooks: { PreToolUse: [{ hooks: [denyOtherTools(allowed)] }] },
  }),
  // Everything the user's own Claude Code has: every built-in, their MCP servers, skills, plugins, hooks and
  // CLAUDE.md. `auto` has a classifier approve or deny each call, and what it can't decide comes to `canUseTool`.
  // An account or model without `auto` starts in `default` instead, where everything that needs approval comes
  // to `canUseTool`. Never a bypass mode: the working directory bounds nothing.
  'shell-and-files': (_allowed, { canUseTool, classifier }) => ({
    disallowedTools: TERMINAL_ONLY_TOOLS,
    settingSources: ['user', 'project', 'local'],
    strictMcpConfig: false,
    permissionMode: classifier ? 'auto' : 'default',
    ...(canUseTool ? { canUseTool } : {}),
  }),
};

/**
 * A plain Claude Code session (a one-off session), as if `claude` ran in the folder: its own system prompt and
 * built-in tools, the user's and the folder's settings, MCP servers and CLAUDE.md, and the default permission
 * mode, where every call that needs approval comes to `canUseTool`. No drums tools, so no drums MCP server.
 */
export function plainSessionOptions(session: AgentSessionOptions, model: string, { canUseTool }: PermissionChoices): Options {
  return {
    cwd: session.cwd,
    model,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['user', 'project', 'local'],
    strictMcpConfig: false,
    disallowedTools: TERMINAL_ONLY_TOOLS,
    permissionMode: 'default',
    includePartialMessages: true,
    ...(canUseTool ? { canUseTool } : {}),
  };
}

/**
 * What every session starts from: `strictMcpConfig` and `settingSources: []` keep out the user's MCP
 * servers, plugins, hooks and rules unless its access lets them in, and `allowedTools` approves drums' tools by their full names.
 * Authentication is not touched: the CLI uses whatever login the machine already has.
 */
export function sessionOptions(session: AgentSessionOptions, model: string, choices: PermissionChoices): Options {
  if (session.plain) return plainSessionOptions(session, model, choices);
  const allowed = session.tools.map((t) => qualifiedToolName(t.id));
  return {
    cwd: session.cwd,
    model,
    systemPrompt: session.prompt,
    allowedTools: allowed,
    settingSources: [],
    strictMcpConfig: true,
    // Tool input as the model writes it, so a reply can be read out before its post lands.
    includePartialMessages: true,
    ...(session.maxTurns ? { maxTurns: session.maxTurns } : {}),
    ...BY_ACCESS[session.access](allowed, choices),
    ...(session.access === 'shell-and-files' && session.editsBlocked ? { hooks: { PreToolUse: [{ hooks: [reopenedEditGuard(session.editsBlocked)] }] } } : {}),
    mcpServers: {
      [SERVER_NAME]: createSdkMcpServer({
        name: SERVER_NAME,
        // In the prompt from the start: with no built-ins there is no tool search to load them.
        alwaysLoad: true,
        tools: toMcpTools(session.tools).map((t) => tool(t.name, t.description, t.shape, t.handler)),
      }),
    },
  };
}
