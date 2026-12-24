// For the page's first script (apps/app/src/startup/load-again.ts), as text because no module has arrived when it runs. `answers(yes,no,files)` asks for the page's own address, then fetches the
// named files fresh: Safari remembers that a file failed and, on every later load of the page, does not ask for it again until something else has fetched it (seen in WebKit, 25 Dec 2026).
// Any answer below 500 is Vyre (or its worker) speaking, also "no such file": the new page names the new one. The question is given up after 8 s, a file after a minute (the biggest is 1 MB and the connection may be slow), by the platform's own timer as in
// apps/app/src/v2/clock.ts.
export const PAGE_ANSWERS_JS =
  `function answers(yes,no,files){function get(u,ms,how){how.signal=AbortSignal.timeout(ms);return fetch(u,how).then(function(r){if(r.status>499)throw new Error("no answer");return r.arrayBuffer();});}` +
  `get(location.href,8000,{method:"HEAD",cache:"no-store"}).then(function(){return Promise.all(files.map(function(u){return get(u,60000,{cache:"reload"});}));}).then(yes,no);}`;
