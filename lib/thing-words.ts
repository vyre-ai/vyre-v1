// Words for what people send ("the invoice", "photos", "payroll"), never for whom they send it to. Read by both rules for what a person asked: lib/asked.ts and lib/named.ts.
export const THINGS = `
  address agenda agreement answer application appointment article attachment balance bill booking booklet brief briefing brochure budget calendar catalog catalogue certificate checklist code contract copy
  data date dates deal deck design details directions document documents docs draft drawing drawings estimate estimates evaluation excerpt feedback figures file files flyer folder form forms guide handbook handout
  hours info information instructions inventory invite invitation invoice invoices itinerary letter link links list lists location logo logs manual map material materials memo menu minutes model news newsletter note notes notice
  number numbers offer offers outline overview package packet pamphlet paperwork pdf photo photos picture pictures plan plans policy portfolio prescription presentation price prices pricing proof proofs proposal prototype
  questionnaire quote quotes rates receipt receipts recipe recipes record records reminder renewal report reports request results resume résumé rota roster schedule scope screenshot screenshots sheet signature sketch
  slides specs specification spreadsheet statement statements summary survey table template terms text ticket tickets timeline timesheet transcript update updates version video voucher waiver warranty welcome worksheet
  PDF NDA confirmation lease times
  change changes chart export graph kit manifest nda newsletters options pack poster shortlist thread threads`;
/** What people have on, or work at: "about the meeting", "about payroll". */
export const SUBJECTS = `
  appointment case check-in cleaning course delivery event insurance interview job lease loan meeting order party payment payments payroll project purchase referral rental repair repairs shipping tax training trip visit wedding work`;
/** Words that say which one: "the latest", "the monthly". A day of the week or a month stands only before the thing it belongs to. */
export const KINDS = `
  new latest current updated revised corrected full complete short long final last next first second signed usual original old big small weekly monthly quarterly yearly annual daily late early
  company client customer patient staff team product sales service marketing legal medical financial bank travel office shop site building floor lab test release health care court intake consent onboarding
  ${SUBJECTS.trim()}
  january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday spring summer autumn fall winter q1 q2 q3 q4`;
