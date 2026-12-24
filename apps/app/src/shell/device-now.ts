/** The time on this device: for what the app itself remembers or waits for, where no Space (and so no kernel clock) is asked. The app reads its clock here, so the reads stay in one place. */
export const deviceNow = (): number => Date.now(); // standard-ok: the one place the app reads the device clock
