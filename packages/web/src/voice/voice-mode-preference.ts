/**
 * @entity voice-mode-preference
 * @holds The voice mode the user last chose, hands-free or push-to-talk, remembered in the browser's localStorage.
 * @invariant a missing or unknown stored value reads as hands-free
 * @invariant changing the mode of a running session also changes the preference, and a new session starts in the preferred mode
 */
export type VoiceMode = 'hands-free' | 'push-to-talk';

export interface ModePreference {
  read(): VoiceMode;
  write(mode: VoiceMode): void;
}

const KEY = 'drums.voice.mode';

/** The preference kept in `storage`; a storage that throws (private mode, quota) reads as hands-free and forgets. */
export function createModePreference(storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage): ModePreference {
  return {
    read() {
      try {
        return storage().getItem(KEY) === 'push-to-talk' ? 'push-to-talk' : 'hands-free';
      } catch {
        return 'hands-free';
      }
    },
    write(mode) {
      try {
        storage().setItem(KEY, mode);
      } catch {
        /* Only the next session's starting mode is at stake. */
      }
    },
  };
}
