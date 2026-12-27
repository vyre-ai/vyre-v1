/** The small line beside words an agent put into an automation: whose automation sent them. */
export const sentForLine = (person: string, me: string | undefined, nameOf: (id: string) => string): string => `through an automation, for ${person === me ? "you" : nameOf(person)}`;
