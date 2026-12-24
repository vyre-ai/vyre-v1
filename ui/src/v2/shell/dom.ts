// The only places the shell puts markup into the page. The markup comes from the view functions (view.ts, panels.ts, windows.ts), which pass every value from data
// through esc(); nothing else in the shell calls innerHTML.
export const setHtml = (el: Element, html: string): void => {
  el.innerHTML = html; // standard-ok: html is built by the view functions, which escape every value from data with esc()
};
export const addHtml = (el: Element, where: InsertPosition, html: string): void => {
  el.insertAdjacentHTML(where, html); // standard-ok: html is built by the view functions, which escape every value from data with esc()
};
export const swapHtml = (el: Element, html: string): void => {
  el.outerHTML = html; // standard-ok: html is built by the view functions, which escape every value from data with esc()
};
