// Part of the page's first script (boot.ts): when a script or a stylesheet the page needs is lost while the page opens (the Wi-Fi changed, a cable came out), the page would stay empty or
// undressed until the person reloads it. It loads itself once more, as soon as Vyre answers: loading into a dead network would leave the browser's own error page. No answer for ten seconds:
// it says so, with Try again, and goes on asking. Never twice within a minute by itself, so a file that is really gone cannot make it go round; then, and without storage to remember that,
// it only says so. The lost files are fetched fresh first (page-answers-boot.ts says why). After the load event a missing part is the part's own to ask for again (ui/src/Lazy).
import { PAGE_ANSWERS_JS } from "../../../../client/src/gateway/page-answers-boot.ts";

export const LOAD_AGAIN_KEY = "vyre:load-again";
export const LOAD_AGAIN_LINE = "Vyre did not open. Check your connection.";

const KEY = JSON.stringify(LOAD_AGAIN_KEY);
// Its own styles, colours written out, because the stylesheet may be what is lost: the line stands under the mark of the first frame, light or dark as the computer is set.
const BOX =
  "position:fixed;z-index:1001;left:50%;top:calc(46% + 48px);transform:translateX(-50%);box-sizing:border-box;width:320px;max-width:100%;padding:8px 16px;text-align:center;text-wrap:balance;color:#5d5d5d;font:400 15px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif";
const BUTTON =
  "display:block;margin:16px auto 0;min-height:44px;padding:0 18px;border:0;border-radius:999px;background:#0d0d0d;color:#fff;font:600 15px/1.45 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;cursor:pointer";

export const LOAD_AGAIN_BOOT =
  `(function(){var over=0,box=null,off=0,sheet=0,stopped=0,loaded=0,files=[];` +
  PAGE_ANSWERS_JS +
  `function again(){if(!off)location.reload();}` +
  `function wait(){if(!off)answers(again,function(){setTimeout(wait,2000);},files);}` +
  `function stop(){stopped=1;window.stop();}` +
  `function say(){if(box||off)return;if(!document.body)document.documentElement.appendChild(document.createElement("body"));box=document.createElement("div");box.setAttribute("role","alert");box.style.cssText=${JSON.stringify(BOX)};var d=typeof matchMedia==="function"&&matchMedia("(prefers-color-scheme: dark)").matches;if(d)box.style.cssText+=";color:#b4b4b4";box.textContent=${JSON.stringify(LOAD_AGAIN_LINE)};` +
  `var b=document.createElement("button");b.type="button";b.textContent="Try again";b.style.cssText=${JSON.stringify(BUTTON)};if(d)b.style.cssText+=";background:#ececec;color:#171717";b.onclick=function(){stop();b.disabled=true;b.textContent="Trying";` +
  `answers(function(){try{sessionStorage.removeItem(${KEY});}catch(x){off=0;}location.reload();},function(){setTimeout(function(){b.disabled=false;b.textContent="Try again";b.focus();},600);},files);};` +
  `box.appendChild(b);document.body.appendChild(box);}` +
  `function mayLoad(){try{var n=Date.now(),was=Number(sessionStorage.getItem(${KEY}))||0;if(n-was<60000)return false;sessionStorage.setItem(${KEY},String(n));return true;}catch(x){return false;}}` +
  `function lost(e){var t=e&&e.target;if(!t||!(t.tagName==="SCRIPT"&&t.src||t.tagName==="LINK"&&t.rel==="stylesheet"))return;var u=t.src||t.href;if(files.indexOf(u)<0)files.push(u);if(over)return;if(t.tagName==="LINK")sheet=1;` +
  `over=1;if(mayLoad()){setTimeout(wait,1000);setTimeout(say,10000);}else addEventListener("load",say);}` +
  `addEventListener("error",lost,true);addEventListener("load",function(){over=loaded=1;if(box&&!stopped&&!files.length){box.remove();box=null;}});` +
  // a connection that went silent loses no file, it only never brings one: say so, and leave it to the person, because it may as well be slow.
  // Also when a file was lost before: without a load event nobody else says it. Without its stylesheets there is no picture at all to wait in front of (Safari does not even build the body, and after the stop it never will: say() makes one): those are given up and count as lost. What hangs also holds every connection
  // the browser allows, so it is stopped before Vyre is asked, here and by a press
  `setTimeout(function(){if(loaded||off)return;var hung=[].filter.call(document.querySelectorAll('link[rel="stylesheet"]'),function(l){return !l.sheet;});if(hung.length)stop();hung.forEach(function(l){l.remove();lost({target:l});});say();},20000);` +
  // the app opened all the same (it asked for a lost part again itself): nothing to load again, unless it stands there undressed
  `addEventListener("vyre:usable",function(){if(sheet)return;off=1;if(box)box.remove();});})();`;
