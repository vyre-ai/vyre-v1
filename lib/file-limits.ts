// How large a file may be, said once: the server holds these limits and the screens send by them. Two places with their own number is how a screenshot could not be sent.

/** The most bytes that travel inside one call (files.create, files.write). Anything larger goes up first to a one-time address (files.upload_url). */
export const DIRECT_BYTES = 256 * 1024;
/** The largest file that is stored and opened whole. */
export const UPLOAD_BYTES = 25 * 1024 * 1024;
/** Over UPLOAD_BYTES a file goes up and comes down in pieces of this size, sent one at a time. */
export const PART_BYTES = 4 * 1024 * 1024;
/** The largest file that can be stored in pieces. */
export const STREAM_BYTES = 256 * 1024 * 1024;
/** The most one person may have going up at once in big files: there is no space limit, and unfinished uploads must not fill the disk. */
export const PENDING_BIG_BYTES = 1024 * 1024 * 1024;
