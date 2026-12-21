/** Refusals the HTTP layer and tools can explain. Anything else is a bug. */
export class NotFoundError extends Error {
  override readonly name = 'NotFoundError';
}

/** The request was fine but can't happen now, e.g. the recipient is running. */
export class ConflictError extends Error {
  override readonly name = 'ConflictError';
}

export class InvalidError extends Error {
  override readonly name = 'InvalidError';
}

/** A session may use the folder only once the user trusts it: its `.claude` settings and hooks will apply. */
export class UntrustedFolderError extends ConflictError {
  readonly code = 'untrusted-folder';
}
