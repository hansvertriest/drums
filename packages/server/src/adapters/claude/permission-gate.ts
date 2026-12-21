import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { CanUseTool, HookCallback, PermissionMode, PermissionResult } from '@anthropic-ai/claude-agent-sdk';
import { DESIGNS_FOLDER, type AgentEvent } from '@drums/core';
import type { PermissionDecision } from '@drums/protocol';
import { realLocation } from './file-writes.js';
import { summarize } from './messages.js';

const DETAIL_LENGTH = 2000;
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
/** Git's, Claude's, dyffle's and drums' own files are no edit to approve without asking. */
const GUARDED_FOLDERS = ['.git', '.claude', '.dyffle', '.drums'];

/**
 * A file edit inside the workspace folder, following links, and not in a guarded folder. For a role that
 * writes designs, only an edit in the designs folder: its edits in a worktree, or anywhere else, ask the user.
 */
export function isWorkspaceEdit(cwd: string, tool: string, input: Record<string, unknown>, { writesDesigns = false }: GateScope = {}): boolean {
  if (!EDIT_TOOLS.includes(tool)) return false;
  const path = input.file_path ?? input.notebook_path;
  if (typeof path !== 'string') return false;
  const inside = relative(realLocation(cwd), realLocation(resolve(cwd, path)));
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return false;
  const parts = inside.split(sep);
  if (parts.some((part) => GUARDED_FOLDERS.includes(part))) return false;
  return !writesDesigns || (parts[0] === DESIGNS_FOLDER && parts.length > 1);
}

/**
 * For a reopened agent, ahead of `auto` mode's classifier: while a Coder task runs, a file edit is refused with
 * the reason, and a shell call, which may edit too, goes to the user with it. Otherwise nothing changes (spec §4.1).
 */
export function reopenedEditGuard(editsBlocked: () => Promise<string | undefined>): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    const edits = EDIT_TOOLS.includes(input.tool_name);
    if (!edits && input.tool_name !== 'Bash') return {};
    const reason = await editsBlocked();
    if (!reason) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: edits ? 'deny' : 'ask',
        permissionDecisionReason: reason,
      },
    };
  };
}

export interface GateScope {
  /** The role writes designs (the Architect): only the designs folder passes without asking. */
  writesDesigns?: boolean;
  /** A plain session, like bare Claude Code: no edit passes without asking. */
  asksEdits?: boolean;
}

export interface PermissionGate {
  canUseTool: CanUseTool;
  /** The mode the session reports it runs in. Asked for `auto`, a session without it starts in `default`. */
  observeMode(mode: PermissionMode): AgentEvent[];
  respond(id: string, decision: PermissionDecision): boolean;
  /** Denies everything that is waiting, so `interrupt` and `close` don't hang on an answer. */
  denyAll(message: string): void;
}

/**
 * Where a call lands that the SDK won't decide on its own. In `auto` mode that is every call that
 * gets here: the user decides. Without `auto` the fallback applies: edits inside the workspace folder
 * pass, and the user decides the rest.
 */
export function createPermissionGate(cwd: string, emit: (event: AgentEvent) => void, scope: GateScope = {}): PermissionGate {
  const waiting = new Map<string, (result: PermissionResult) => void>();
  let classifier = false;
  let reported: string | undefined;

  return {
    canUseTool(tool, input, { signal, title, toolUseID }) {
      if (!classifier && !scope.asksEdits && isWorkspaceEdit(cwd, tool, input, scope)) {
        return Promise.resolve({ behavior: 'allow', updatedInput: input, toolUseID });
      }
      const id = randomUUID();
      const detail = summarize(input, DETAIL_LENGTH);
      return new Promise((resolve) => {
        const settle = (result: PermissionResult) => {
          waiting.delete(id);
          signal.removeEventListener('abort', cancelled);
          resolve(result);
        };
        const cancelled = () => {
          emit({ type: 'permission.cancelled', id });
          settle({ behavior: 'deny', message: 'The turn was cancelled.', toolUseID });
        };
        waiting.set(id, (result) => settle(result.behavior === 'allow' ? { ...result, updatedInput: input, toolUseID } : { ...result, toolUseID }));
        signal.addEventListener('abort', cancelled, { once: true });
        emit({ type: 'permission.requested', id, tool, title: title ?? `Use ${tool}`, detail });
      });
    },
    observeMode(mode) {
      classifier = mode === 'auto';
      const where = scope.writesDesigns ? 'the designs folder' : 'the workspace folder';
      const summary = classifier
        ? 'auto mode: a classifier decides, the rest asks you'
        : scope.asksEdits
          ? `${mode} mode: what Claude Code would ask, asks you`
          : `no auto mode (${mode}): edits in ${where} pass, the rest asks you`;
      if (summary === reported) return [];
      reported = summary;
      return [{ type: 'step', tool: 'permissions', summary }];
    },
    respond(id, decision) {
      const answer = waiting.get(id);
      if (!answer) return false;
      answer(decision === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user denied this call.' });
      return true;
    },
    denyAll(message) {
      for (const answer of [...waiting.values()]) answer({ behavior: 'deny', message, interrupt: true });
    },
  };
}
