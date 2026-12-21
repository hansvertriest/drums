/** The machine's folders, as far as core needs to know them. */
export interface Folders {
  /** True if the absolute path is an existing directory. */
  isFolder(path: string): Promise<boolean>;
}
