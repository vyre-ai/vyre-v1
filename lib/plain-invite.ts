// What a plain invitation is: into the Space as a Member or a Guest, open for a week. The members module and the host (an agent that asks for one) both read it here.
const PLAIN: readonly string[] = ["rol_member", "rol_guest"];

/** The built-in Member and Guest are what inviting is for, so they need no more than the permission to invite. */
export const plainRole = (role: string): boolean => PLAIN.includes(role);

/** How long an invitation stays open when nobody says otherwise. */
export const DEFAULT_EXPIRY_DAYS = 7;
