// The prototype draws its screens from loosely typed tables and builds markup as strings; each table is typed once, where it is made, in the next pass. Until then they are Dyn.
export type Dyn = any; // standard-ok: ported prototype tables are read loosely; every string in them is escaped where it enters (esc.ts cleanDeep)
