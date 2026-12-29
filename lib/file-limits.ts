// How large a file may be, said once: the server holds these limits and the screens send by them. Two places with their own number is how a screenshot could not be sent.

/** The most bytes that travel inside one call (files.create, files.write). Anything larger goes up first to a one-time address (files.upload_url). */
export const DIRECT_BYTES = 256 * 1024;
/** The largest file that can be stored. */
export const UPLOAD_BYTES = 25 * 1024 * 1024;
