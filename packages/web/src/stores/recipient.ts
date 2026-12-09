import type { AgentId } from '@drums/protocol';
import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { LiveModuleFactory } from '../live/registry';

/** The composer's recipient as the user picked it, if they did; `useRecipient` says who it is. */
export const usePickedRecipient = defineStore('recipient', () => {
  const picked = ref<AgentId>();
  const reset = () => {
    picked.value = undefined;
  };
  return { picked, reset };
});

export const recipientLive: LiveModuleFactory = () => {
  const recipient = usePickedRecipient();
  return { handlers: {}, reset: () => recipient.reset() };
};
