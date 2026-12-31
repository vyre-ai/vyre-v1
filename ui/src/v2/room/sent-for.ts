/** The small line beside words an agent put into an automation: whose automation sent them. */
export const sentForLine = (person: string, me: string | undefined, nameOf: (id: string) => string): string => `through an automation, for ${person === me ? "you" : nameOf(person)}`;

/** Under a person's own message whose password the model was not given (the message itself is whole). */
export const HIDDEN_LINE = "Vault hid a password from the model";
/** Before the words the model was given, once the line is opened. */
export const MODEL_SAW = "The model was given:";

/** Above the writing box of a chat that was turned off while the Space hides. Everyone who reads the chat sees it. */
export const HIDING_OFF = "Hiding is off here: the AI sees passwords written in this chat.";
