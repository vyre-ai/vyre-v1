// What a key press means, said once for every screen.

/** True for the Enter that only picks a word, as in Japanese or Chinese. Safari ends composing before that press and marks it 229. */
export const picksAWord = (e: { isComposing?: boolean; keyCode?: number }): boolean => e.isComposing === true || e.keyCode === 229;
