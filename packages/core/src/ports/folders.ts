/**
 * @entity trusted-folder
 * @holds A folder the user confirmed once for one-off sessions: its real path. Stored on the server, so the backend refuses a folder until it is trusted. The configured workspace repos count as trusted without an entry.
 * @invariant It lies inside the user's home folder.
 * @invariant Once trusted, a folder stays trusted.
 */
export interface Folders {
  /** True if the absolute path is an existing directory. */
  isFolder(path: string): Promise<boolean>;
  /** The real path of an existing directory, links and `..` resolved; nothing for anything else. */
  realPath(path: string): Promise<string | undefined>;
  /** True if the real path lies inside the user's home folder, not the home folder itself. */
  inHome(path: string): Promise<boolean>;
  /** True if the user confirmed the folder once, or it is a configured repo. */
  trusted(path: string): Promise<boolean>;
  /** Remembers that the user trusts the folder. */
  trust(path: string): Promise<void>;
}
