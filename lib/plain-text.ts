// Text on its way to an engine's command line or instructions, without the control characters nothing can carry there. Tabs and line ends stay.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export const plainText = (text: string): string => text.replace(CONTROL, "");
