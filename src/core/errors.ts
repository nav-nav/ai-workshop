/** A failure explained to the user: the CLI prints the message and exits with code 1. */
export class AtlasError extends Error {}

/**
 * GitHub did not answer one request, or answered it with a server error, even after the retries:
 * one repository is lost, not GitHub. An owner's scan skips that repository with a warning.
 */
export class Unreachable extends AtlasError {}
