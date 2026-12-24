// The stand-in pages of the prototype (Findymail, Instantly, Apollo, Calendar, Ads Manager, a site, a pull request): the sample's page area, drawn in the page's own look.
// Live shows the real page as a picture instead (live.ts). Every value that comes from data goes through esc().
import { CastName } from '../cast.ts';
import { esc } from "../esc.ts";
import type { PageKind } from "./queries.ts";

const NAMES = ["Coastline Dental", "Lantern Hill Dental", "Harbor Family Dental", "Juniper Smiles", "Oakridge Dental", "Bluebird Orthodontics", "Westbrook Dental", "Tidewater Clinic"];
const PEOPLE = [["Ravi", "Shah"], ["Maya", "Ortega"], ["Tom", "Weller"], ["Ana", "Ruiz"], ["Lee", "Park"], ["Nina", "Volk"], ["Omar", "Haddad"], ["Dana", "Kim"]];
const CITIES = ["Tampa", "Raleigh", "Boise", "Tucson", "Austin", "Denver", "Omaha", "Albany"];
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, "");

export interface Lead {
  n: string;
  c: string;
  e: string;
  city: string;
}
/** The i-th sample lead: a person, a clinic, an address. */
export const lead = (i: number): Lead => {
  const p = PEOPLE[i % 8]!,
    c = NAMES[i % 8]!,
    k = Math.floor(i / 8);
  const co = k ? c.replace(/ (Dental|Clinic|Smiles|Orthodontics)$/, " " + CITIES[(i + k) % 8] + " $1") : c;
  return { n: p[0] + " " + p[1], c: co, e: (p[0] + "." + p[1]).toLowerCase() + "@" + slug(co) + ".example", city: CITIES[(i * 3) % 8]! };
};

/** How a checked row reads. */
export const verdict = (i: number): "Valid" | "Risky" | "Invalid" => (i % 9 === 4 ? "Risky" : i % 13 === 7 ? "Invalid" : "Valid");

const pgFindy = (d: number, total: number): string => {
  const from = Math.max(0, Math.min(d - 9, total - 16)),
    rows: string[] = [];
  for (let i = from; i < Math.min(total, from + 16); i++) {
    const l = lead(i),
      res = i < d ? verdict(i) : i === d ? "Checking" : "Waiting";
    rows.push(
      `<tr class="${i === d ? "chk" : ""}${i > d ? " wt" : ""}"><td class="n">${i + 1}</td><td>${esc(l.n)}</td><td class="c">${esc(l.c)}</td><td class="m">${esc(l.e)}</td><td class="r ${res.toLowerCase()}">${res}</td></tr>`,
    );
  }
  return `<div class="g-hd"><b class="g-wm">Findymail</b><nav><span class="on">Verify</span><span>Finder</span><span>Lists</span><span>API</span></nav><i></i><span class="g-mu">2,114 credits</span></div>
  <div class="g-bd"><div class="g-tt"><h2>Verify emails</h2><p>${total} new emails from Apollo, list Dental clinics 3</p></div>
  <div class="g-pr"><div class="g-pb"><i style="width:${Math.round((d / total) * 100)}%"></i></div><span>${d} of ${total} checked</span></div>
  <table class="g-tb"><thead><tr><th class="n">#</th><th>Name</th><th class="c">Company</th><th class="m">Email</th><th class="r">Result</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
};

const pgInst = (): string => `<div class="g-hd"><b class="g-wm">Instantly</b><nav><span class="on">Campaigns</span><span>Leads</span><span>Inboxes</span><span>Analytics</span></nav><i></i><span class="g-mu">8 inboxes</span></div>
  <div class="g-bd"><div class="g-tt g-row"><div><h2>Dental owners, version 3</h2><p>Ready. Waiting for approval to send to 120 clinics.</p></div><span class="g-btn off">Send to 120</span></div>
  <div class="g-st"><div><b>240</b><span>Sent</span></div><div><b>19</b><span>Replies</span></div><div><b>6</b><span>Interested</span></div><div><b>3</b><span>Booked</span></div></div>
  <table class="g-tb"><thead><tr><th>Inbox</th><th class="c">Sent today</th><th class="m">Limit</th><th class="r">Health</th></tr></thead><tbody>${[1, 2, 3, 4, 5, 6, 7, 8]
    .map((i) => `<tr><td>hello${i}@northwind-mail.example</td><td class="c">${[31, 28, 33, 30, 26, 35, 29, 32][i - 1]}</td><td class="m">40 a day</td><td class="r valid">Healthy</td></tr>`)
    .join("")}</tbody></table></div>`;

const pgApollo = (): string => `<div class="g-hd"><b class="g-wm">Apollo</b><nav><span>People</span><span class="on">Companies</span><span>Lists</span></nav><i></i><span class="g-mu">Dental clinics</span></div>
  <div class="g-bd g-two"><aside><h3>Filters</h3><p><span>Industry</span><b>Dental clinics</b></p><p><span>Employees</span><b>5 to 50</b></p><p><span>Location</span><b>United States</b></p></aside>
  <div><div class="g-tt"><h2>1,240 companies</h2><p>Sorted by fit. 412 fit your list.</p></div>
  <table class="g-tb"><thead><tr><th>Company</th><th class="c">Contact</th><th class="m">City</th><th class="r">Staff</th></tr></thead><tbody>${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
    .map((i) => {
      const l = lead(i);
      return `<tr><td>${esc(l.c)}</td><td class="c">${esc(l.n)}</td><td class="m">${esc(l.city)}</td><td class="r">${6 + ((i * 7) % 40)}</td></tr>`;
    })
    .join("")}</tbody></table></div></div>`;

const pgCal = (): string => `<div class="g-hd"><b class="g-wm">Calendar</b><nav><span>Day</span><span class="on">Week</span><span>Month</span></nav><i></i><span class="g-mu">December 2026</span></div>
  <div class="g-bd g-cal"><div class="g-days"><span></span>${["Mon 15", "Tue 16", "Wed 17", "Thu 18", "Fri 19"].map((d, i) => `<b class="${i === 1 ? "on" : ""}">${d}</b>`).join("")}</div>
  <div class="g-grid">${[8, 9, 10, 11, 12, 13, 14, 15, 16].map((h) => `<div class="g-hr"><span>${h}:00</span><i></i><i></i><i></i><i></i><i></i></div>`).join("")}
  <div class="g-ev" style="grid-column:3/4;top:112px;height:56px"><b>Demo, Coastline Dental</b><span>10:00 to 10:30, Ravi Shah</span></div>
  <div class="g-ev" style="grid-column:3/4;top:336px;height:56px"><b>Demo, Lantern Hill Dental</b><span>14:00 to 14:30</span></div>
  <div class="g-ev" style="grid-column:5/6;top:168px;height:56px"><b>Demo, Harbor Family Dental</b><span>11:00 to 11:30</span></div></div></div>`;

const pgMeta = (): string => `<div class="g-hd"><b class="g-wm">Ads Manager</b><nav><span class="on">Campaigns</span><span>Ad sets</span><span>Ads</span></nav><i></i><span class="g-mu">Yesterday</span></div>
  <div class="g-bd"><div class="g-tt"><h2>Campaigns</h2><p>$212 spent yesterday. Budget $230 a day.</p></div><table class="g-tb"><thead><tr><th>Campaign</th><th class="c">Spend</th><th class="m">Leads</th><th class="r">Per lead</th></tr></thead><tbody>${(
    [["Creative test A", 38, 4], ["Creative test B", 41, 3], ["Dental owners", 62, 7], ["Retargeting", 29, 2], ["Brand", 42, 3]] as Array<[string, number, number]>
  )
    .map((r) => `<tr><td>${esc(r[0])}</td><td class="c">$${r[1]}</td><td class="m">${r[2]}</td><td class="r">$${Math.round(r[1] / r[2])}</td></tr>`)
    .join("")}</tbody></table></div>`;

const pgSite = (): string => `<div class="g-hd"><b class="g-wm">${CastName("northwind")}</b><nav><span>Product</span><span class="on">Pricing</span><span>Help</span></nav><i></i><span class="g-mu">Sign in</span></div>
  <div class="g-bd g-pricing"><h1>Pricing</h1><div class="g-plans">${(
    [["Starter", 9], ["Team", 29], ["Business", 59]] as Array<[string, number]>
  )
    .map((p, i) => `<div class="${i === 1 ? "hot" : ""}"><span>${p[0]}</span><b>$${p[1]}</b><p>a month</p><i></i><i></i><i></i></div>`)
    .join("")}</div></div>`;

const pgPr = (): string => `<div class="g-hd"><b class="g-wm">Pull requests</b><nav><span class="on">Conversation</span><span>Files</span><span>Checks</span></nav><i></i><span class="g-mu">#212</span></div>
  <div class="g-bd"><div class="g-tt"><h2>Update the home page</h2><p>${CastName("mira")} wants to merge 3 commits into main</p></div><div class="g-df">${(
    [["+", 'New hero line, "Fewer no-shows, fewer empty chairs"'], ["+", "Shorter pricing note under the plans"], ["-", 'Old hero line, "The scheduling platform for clinics"'], ["", "Footer unchanged"], ["+", "Smaller image sizes for the first screen"], ["+", "Alt text on the three plan icons"]] as Array<[string, string]>
  )
    .map((l) => `<p class="${l[0] === "+" ? "ad" : l[0] === "-" ? "dl" : ""}"><i>${l[0]}</i>${esc(l[1])}</p>`)
    .join("")}</div></div>`;

/** The stand-in page for a kind, as markup. `done` and `total` are the progress of the Findymail page. */
export function standIn(kind: PageKind, done = 0, total = 94): string {
  switch (kind) {
    case "findy":
      return pgFindy(done, total);
    case "inst":
      return pgInst();
    case "apollo":
      return pgApollo();
    case "cal":
      return pgCal();
    case "meta":
      return pgMeta();
    case "site":
      return pgSite();
    case "pr":
      return pgPr();
    default:
      return `<div class="g-blank"></div>`;
  }
}
