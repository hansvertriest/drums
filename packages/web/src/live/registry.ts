import type { DomainEvent, WorkspaceState } from '@drums/protocol';

/** What a store does with the events it cares about. Every other event passes it by. */
export type LiveHandlers = { [T in DomainEvent['type']]?: (event: Extract<DomainEvent, { type: T }>) => void };

/** One store's part in the live workspace: its events, what it takes from a full load, and what it forgets on switching. */
export interface LiveModule {
  handlers: LiveHandlers;
  /** A workspace (re)loaded from the server. Runs in the order of `liveModules`. */
  load?(state: WorkspaceState): void;
  /** Another workspace is opening. */
  reset?(): void;
}

/** Made inside a store's setup, so it may use other stores. */
export type LiveModuleFactory = () => LiveModule;

export function dispatchTo(modules: readonly LiveModule[], event: DomainEvent): void {
  for (const module of modules) (module.handlers[event.type] as ((e: DomainEvent) => void) | undefined)?.(event);
}
