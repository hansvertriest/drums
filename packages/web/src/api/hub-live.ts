import { HubEvent } from '@drums/protocol';

export interface HubHandlers {
  onEvent(event: HubEvent): void;
  /** The stream (re)connected: anything may have been missed, so reload. */
  onConnect(): void;
}

/** The hub's live-update subscription, `GET /api/events`: one-off sessions across all workspaces. Returns how to end it. */
export function subscribeHub({ onEvent, onConnect }: HubHandlers): () => void {
  const source = new EventSource('/api/events');
  source.addEventListener('ready', onConnect);
  source.onmessage = (message: MessageEvent<string>) => {
    const parsed = HubEvent.safeParse(JSON.parse(message.data));
    if (parsed.success) onEvent(parsed.data);
  };
  return () => source.close();
}
