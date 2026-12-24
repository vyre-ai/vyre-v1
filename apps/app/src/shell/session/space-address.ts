// The app's own address in the packaged app, around a change of Space: where a switch lands, and which entries of the back history belong to another Space.

/** Home of a Space. A switch lands here: the page, the project and the open sheet of the Space just left mean nothing in the new one. */
export const homeOf = (baseUrl: string): string => "/v2?" + new URLSearchParams({ space: baseUrl });

/** True for a history entry that was made while another Space was on screen. An entry with no Space named is older than the first switch. */
export function fromAnotherSpace(search: string, current: string, switched: boolean): boolean {
  const named = new URLSearchParams(search).get("space");
  return named === null ? switched : named !== current;
}
