// The lists behind way.ts. A part must be named here to be quick; a new part starts out Locked. A change to this file is itself Locked.

/** Screens of 2.0 that show the company's own data. Not here, so Locked: vault, start, share, sign, mail, view, chrome (secrets, the way in, links, outside pages). */
export const SCREEN_PARTS = new Set(
  "app autos chatmenu dashboard data faces files forum goal grow huddle kits learn ledger library make phone room run settings shell table team tv work".split(" "),
);
/** Single files at the top of ui/src/v2 that only draw. */
export const SCREEN_FILES = new Set(
  "begin.css clock.ts copy-context.css file-chips.css file-chips.ts key-who.css md.css more.ts pause.ts tokens.css money.ts keep-loading.ts".split(" "),
);
/** Files of a screen that read, send or keep something. They are never only looks. */
export const DATA_FILE = /^(live|liveview|queries|send|outbox|calls|actions|acting|host|provider|load|record|drafts|asks|asking|again|replies|threads-data|project-data|settings-data|chat-upload|older|cast)\.ts$/;

/** Shared pieces the screens are drawn with. Not here, so Locked: who has access, links, invitations, people pickers, and what shows a page, a file or a mail. */
export const SHARED_PIECES = new Set(
  "AskButton Avatar Card CommentReply Composer Dialog DiffTab Field Group HistoryTab InlineConfirm Lazy ListSections Menu MoreRow ObjectPage Overlay Page Plan Row Segmented SidePane States Status Switch TabStrip TaskPage TextField Time Timeline Tip Tooltip VirtualList WorkingMark ZonePicker stream theme tokens".split(" "),
);
/** Older pages that draw and call the server in the same file, so they are never only looks. Settings, the vault, sharing, signing in and starting up stay Locked. */
export const OLDER_PAGES = /^apps\/app\/src\/(places\/(automations|chats|files|inbox|records)|console\/objects)\/.+\.(ts|tsx)$/;

/** Older names run words together (heldmail, dropshare), so there the word counts anywhere in the name. */
export const OLDER_RISKY = /share|access|secret|guest|link|invite|token|key|permission|delete|remove|people|send|mail|auth|hook|rule|approv|bill|cost|spend/i;

/** Server parts that are plain work: chats, automations, agents, records. */
export const LOGIC_MODULES = new Set(
  "agents automations calendar chat conflicts console-views dashboard documents engine events files forum goals health home huddles journeys logs meetings memory notes notifications numbers projects records reports-client runbooks runs schema search state steps-core talk tasks templates tv watchdog".split(" "),
);
/** Other folders that are plain work. Not here, so Locked: agent/skills, which is what our agents are told. */
export const LOGIC_FOLDERS = [
  "agent/src/blocks/",
  "agent/src/engine/",
  "agent/src/placement/",
  "agent/src/pool/",
  "agent/src/transcript/",
  "agent/src/turn-engine/",
  "client/src/query/",
  "client/src/store/",
  "host/src/logsink/",
  "host/src/scheduler/",
  "host/src/trace/",
  "lib/expr/",
  "lib/words/",
];
/** Shared helpers in lib/ that only shape words, times and lists. Not here, so Locked: what an agent is told (memory-guide, reply-format), and what may be done or shown (chat-mode, kit-card). */
export const LOGIC_LIB = new Set(
  "archived-line automation-content chat-commands chat-name chat-project clock computed-fields describe-flow diff duration faces flow-reads flow-sentence in-chat json-sliced later-words line-id loop-budget meeting-calendar merge-tokens model-names model-tiers named needs-you one-at-a-time period pinned-words places-turn plain-words png presence record-project record-type room-left routine-cron sidebar speech step-failure step-fields step-input-labels stuck-rule talk template-name thing-name thing-words thread-fold thread-line time-convert together toml turn-id unique-file-name usage-text when whole-text words yield-loop zones".split(" "),
);

/** A file name that says secret, access, outside, money or deleting: Locked in any part. */
export const RISKY_NAME =
  /(^|[-_.])(secrets?|keys?|tokens?|passwords?|credentials?|auth|oauth|accounts?|access|permissions?|grants?|scopes?|roles?|authors|people|share[ds]?|guests?|links?|invites?|join|joins|pair|door|lock|public|private|audience|webhooks?|hooks?|egress|internet|sandbox|shell-internet|install|purge|erase[rs]?|delete|remove|send|sends|mail|mail-send|relay|bridge|mcp|plugin|spend|spent|pay|money-out|bill|license|sign|export|outside|github|cli|gate|rewind-gate|esc|filing-asks|native|script-host|connector)(?=[-_.]|$)/i;
/** Names the rule above would catch that are only looks. */
export const PLAIN_NAME = new Set(["ui/src/v2/run/tokens.ts", "ui/src/v2/tokens.css", "ui/src/v2/key-who.css", "ui/src/v2/room/keys.ts", "ui/src/v2/phone/spent.ts"]);

/** Changed text that decides who may see or do what, wherever it stands. */
export const WHO_MAY =
  /\b(may|can|could|must|not)?(May|Can|may|can)(Not)?(Read|See|Write|Edit|Manage|Open|Use|Delete|Access|Share|Send|Control|Act|Call|Approve|Join|Add)\w*|\b\w*([Aa]udience|[Pp]rincipal|[Pp]ermission|[Aa]uthori[sz]|[Vv]isibility|[Pp]assword|[Ss]ecret|[Cc]redential)\w*|\bis(Admin|Owner|Member|Guest|Private|Trusted\w*|Allowed)\b|\b\w*[a-z](May|Must)(Not)?[A-Z]\w*|\bsubject\b|\b\w*([Tt]aint|[Uu]ntrusted|[Ff]romOutside|[Vv]isibleTo|[Mm]embersOf|[Rr]eadersOf|[Oo]wner_?[Ii]d|[Cc]reated_?[Bb]y|[Ss]tranger|[Rr]efus|[Dd]enied|[Ff]orbid|[Pp]rivate|[Gg]uest|GIVES_ACCESS)\w*|["'`](not_yours|not_found)["'`]|\b(apiKey|accessToken|refreshToken)\b|["'`](vault|access|identity|members|gate|permissions)\.[a-z_]/;
/** Changed text on the server that leaves the computer, runs a program, brings in code by a name known later or deletes for good. */
export const REACHES_OUT =
  /\bfetch\b|\bWebSocket\b|\bglobalThis\b|\bimport\s*\(|\brequire\b|\bprocess\.(?!hrtime|memoryUsage)|\bReflect\b|["'](node:)?(child_process|net|http|https|http2|tls|dgram|dns|vm|worker_threads)["']|\beval\b|\bFunction\s*\(|\bDROP\s+(TABLE|COLUMN)\b|\bDELETE\s+FROM\b|\bTRUNCATE\b|\brm(Sync)?\s*\(|\bunlink(Sync)?\s*\(|\b(write|append|copy|rename|truncate|symlink|link|chmod)(File|Sync|FileSync)?\s*\(|\bdefinePropert(y|ies)\b|\bsetPrototypeOf\b|__proto__|\bObject\.assign\b/i;
/** A call by a name that is worked out while it runs. */
export const ANY_CALL = /(\.|\b)(call|invoke)\w*\(\s*(?!["'`]|\))|(\.|\b)(call|invoke)\w*\(\s*(?:`[^`]*\$\{|(["'`])[^"'`]*\5\s*\+)/;
/** Part of a condition, in code or in a question to the database. Taken out or changed, it may let more through. */
export const CONDITION =
  /\b(if|else|switch|case|while|filter|some|every|find\w*|includes|has|test|match|startsWith|endsWith|throw|continue|break)\b|&&|\|\||\?\?|\?(?![.:?])|[=!]==?|[^=]>=?\s|\s<=?\s|\breturn\s+(null|undefined|false|true|\[\]|\{\})|\b(WHERE|AND|OR|NOT|HAVING|JOIN|EXISTS|IN|LIMIT|EXCEPT)\b|\bwhere\b/;
/** A question or a change to the database. */
export const DATABASE = /\bSELECT\b|\b(CREATE|ALTER|REPLACE)\s+(TEMP\w*\s+)?(TABLE|VIEW|TRIGGER|INDEX|UNIQUE)\b|^\s*[`"']?\s*FROM\s+\w|\b(SELECT\b.*\bFROM|INSERT\s+(OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET|REPLACE\s+INTO|ALTER\s+TABLE|WHERE|JOIN|UNION|FROM\s+\w+_\w+)\b|\b(select|insert into|update)\s+[\w*]+\s+(from|set|values)\b/;
/** Gives a value that was there another one, or adds to it. */
export const CHANGES_VALUE = /^\s*(?!const\b|let\b|type\b|export\b)[\w.[\]"'!?]+\s*(\?\?|\|\||&&|[+-])?=(?![=>])|\.(push|unshift|splice|set|add|delete|clear|assign|fill)\(|^\s*delete\s|\bcatch\b|\btry\b/;
/** Added to a condition that stands, this lets more through. */
export const WIDENS = /^\s*(\|\||\?\?|OR\b|UNION\b)|\breturn\s+true\b|(\|\||\bOR)\s*(true|1|!0)\b|\(\s*(false|true|0|1)\s*(\)|&&|\|\|)/i;
/** Packages that only work on words and paths. */
export const PLAIN_PACKAGES = new Set(["node:path", "node:util", "node:events", "node:buffer", "node:assert", "node:assert/strict", "react"]);
/** First words of a call that belong to ordinary parts. way.test.ts holds this against the registry. */
export const CALL_PARTS = new Set(
  "agents automations calendar changesets channels chat chats conflicts dashboard documents engine events files forum goals health home huddles journeys logs meetings memory notes notifications numbers projects records reports runbooks runs schema search sheets state steps talk tasks templates threads tv views watchdog".split(" "),
);
/** First words of what a screen asks its own data file for, where that is not a server name. */
export const SCREEN_CALLS = new Set("autos room thread learn goal huddle work table day numbers ledger grow kits todos note chatmenu step log memory validation".split(" "));
/** A later word of a call that gives access, hands something on, spends or can not be undone. */
export const RISKY_CALL = /(^|_)(member|members|grant|reveal|restore|charge|refund|owner|approve|allow|deny|decide|visibility|private|for_good|external|externally|url|email|domain|policy|outside|trust)(_|$)/;
/** The last word of a call that only reads. Server code that starts to make any other call is Locked. */
export const READS = /^(get|list|read|find|search|count|status|resolve|open|state|history|feed|summary)(_[a-z_]+)?$|_(get|list|read|status|count)$/;
/** A sentence that stands on a line of its own, in a longer text: it may be what an agent is told. */
export const BARE_SENTENCE = /^\s*(?!\/\/|\*)[-*#]*\s*[A-Za-z][\w']*[,:]?(\s+[\w'"-]+[,.:;]?){4,}/;
/** Files that decide who may see something, by name. Any change to them is Locked, also a harmless looking one. */
export const DECIDING_FILES = new Set([
  "modules/chat/handlers/may-read.ts",
  "modules/chat/handlers/history.ts",
  "modules/chat/handlers/owned.ts",
  "modules/chat/handlers/taken-out.ts",
  "modules/tasks/projections.ts",
  "modules/tasks/handlers/state.ts",
  "modules/tasks/archive.ts",
  "modules/projects/projections.ts",
  "modules/agents/routine-handed.ts",
  "modules/agents/handlers/crud.ts",
  "modules/automations/handed-task.ts",
  "modules/engine/turn-cost.ts",
  "modules/engine/context.ts",
  "modules/engine/handlers/routine-run.ts",
  "agent/src/engine/lines.ts",
  "agent/src/engine/rows.ts",
  "agent/src/transcript/handoff.ts",
  "lib/automation-content.ts",
  "agent/src/engine/loop.ts",
]);
/** A file that makes one of these decides who may see or do something. */
export const DECIDES =
  /\b(?:function|const|let)\s+(?:(?:may|can|must)(?:Not)?[A-Z]\w*|is(?:Admin|Owner|Member|Guest|Private|Trusted|Allowed)\w*|\w*(?:[vV]isibleTo|[mM]embersOf|[rR]eadersOf|[aA]udience|[pP]rivateAddress|[uU]ntrusted|[tT]aint)\w*|(?:refuse|assert|check|require|ensure)[A-Z]\w*|[A-Z_]*(?:ACCESS|GUARD|PRIVATE)[A-Z_]*)\b/;
/** Text on a screen that lets outside content in, or switches off the check that keeps it out. */
export const LETS_IN =
  /<iframe|\bdangerouslySetInnerHTML\b|\bsrcdoc\b|\bsrcDoc\b|\bcreateElement\(\s*["'`](iframe|script|object|embed)|<script|\bpostMessage\b|["'`]message["'`](?!\])|\bwindow\.open\b|\beval\b|\bFunction\s*\(|\binnerHTML\s*\+?=(?!=)|\binsertAdjacentHTML\b|\bcreateContextualFragment\b|\bdocument\.write|\bouterHTML\b|\bimport\s*\(|\bglobalThis\b(?!\.crypto\.randomUUID\(\))|insertAdjacentHTML|javascript:|\bstandard-ok\b|@import(?!\s*(?:url\()?["']\.\.?\/)|url\(\s*["']?(https?:)?\/\//;
/** Text on a screen that calls the server or keeps data. A quoted name with a dot is a call, unless it is a file. */
export const CALLS =
  /["'`](?![\w./-]*\.(ts|js|mjs|css|json|md|png|svg|html)["'`])[a-z][a-z0-9_-]*\.[a-z][a-z0-9_.]*["'`]|\bfetch\s*\(|\b(localStorage|sessionStorage|indexedDB|WebSocket|EventSource|XMLHttpRequest|sendBeacon)\b|\bdocument\.cookie\b/;
/** Text on a screen that can send a person to an outside address, or load a picture or data from one. A fixed place inside Vyre and an address made safe are fine. */
export const LEADS_OUT =
  /\blocation\s*=|\blocation\.(href\s*=|assign|replace)|\.(src|srcset|action|formAction)\s*=(?!=)|\.href\s*=(?!=|\s*(safeHref\(|["'`]#))|\bsetAttribute\(\s*(?!["'`](?!href|src|srcset|srcdoc|action|formaction|on)[\w-]+["'`])|\b(src|srcset|action|formaction|poster)=\\?["'{]?\$?\{|\bhref=\\?["']?\$?\{(?!safeHref\()|["'`](https?:)?\/\/[\w$]|\bfetch\b|\bsendBeacon\b|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bnew (Image|Worker|SharedWorker)\b|\[\s*["'`](src|href|innerHTML|outerHTML|srcdoc)/;
/** Sends something out of the function, or carries the words of a person: to the log, to everybody who listens, or out of the building. */
export const CARRIES = /\.(log|emit|http|push)\b|\bconsole\.|\b(body|text|preview|content|input|args|payload|words|snippet|excerpt)\b/;
/** A name or an address that can not be read where it stands: letters written as numbers, a name put together from pieces, a call by a name that is worked out. A web page that lied to an agent would hide its call like this. */
export const HIDDEN_NAME =
  /\b(atob|unescape|fromCharCode|fromCodePoint|decodeURI(Component)?|TextDecoder|Reflect|defaultView)\b|\\u\{?0*[2-7][\da-f]\b\}?|\\u00[2-7][\da-f]|\\x[2-7][\da-f]|[\w)\]]\s*(\?\.)?\[[^\]]*(["'`]\s*\+|\+\s*["'`]|\$\{)|(["'])\s*\+\s*["']|[\w)\]](\?\.)?\[(?!\d+\])[^\]]+\]\s*(\?\.|!)?\s*\(|\.constructor\b|["'`]constructor["'`]|\burl\(\s*\\?["']?\s*(\$\{|["'`]\s*\+)/i;
/** Teammates whose work is checking. Only their yes counts as a reading. */
export const READERS = new Set("checker examiner guard tester verifier".split(" "));

/** Everybody who can have made a change. A new teammate is added here; until then their work goes the careful way. */
export const TEAM = new Set("builder charts checker core examiner files fixer forum guard lead limits numbers people projects reviewer screens site tester tidy verifier voice".split(" "));

/** Less known ways to put content on a page, to load or send something, or to run text. From guard's tries of 25 Dec 2026. */
export const OTHER_WAYS =
  /\b(setHTML(Unsafe)?|DOMParser|parseFromString|RTCPeerConnection|WebTransport|insertRule|replaceSync|FontFace|navigation|mainModule|execCommand|serviceWorker)\b|\bnew Audio\b|\bAudio\(|\.clipboard\b(?!\.writeText\b)|\bbackground(Image)?\s*=(?!=)\s*(?!["'])|\bsetProperty\(\s*(?!["'`]--)[^,]*,\s*(?!["'`])|\bcreateElement\(\s*(?!["'`])|\bObject\.assign\(|\bset(Timeout|Interval)\(\s*(?!\(|async\b|function\b|\w+\s*=>|$)|\b(ev|evt|event|e)\??\.view\b|\]\.join\(\s*(""|''|``)\s*\)/;
/** The whole window or page handed on as a thing, so that a later line can ask it for anything. */
export const WHOLE_WINDOW = /\b(window|globalThis)\b(?!\s*(\?\.|\.|:))|\b(document|navigator|location|self|frames|top|parent)\s*(\?\.)?\[|=\s*(self|frames|top|parent|document|navigator)\s*(;|$|as\b)/;
/** The program presses for the person. */
export const PRESSES_ITSELF = /\.(click|requestSubmit|submit|dispatchEvent)\(/;
/** A style for the line that shows who gets something. */
export const STYLE_OF_RECIPIENT = /[.#][\w-]*\b(to|cc|bcc|who|recipients?|from|address)\b[^{]*\{/i;
/** When something on a screen can be pressed, or which key presses it. */
export const PRESSED = /\b(aria-)?disabled\b|["'`](Enter|NumpadEnter| |Space|keydown|keyup|keypress|click|submit)["'`]|\bkeyCode\b|\bautofocus\b|\.(click|requestSubmit|submit)\(/i;
/** Words that stand where a person says yes, or lets go of something for good. */
export const ASKS_FIRST = /confirm|delet|remov(e|al)\b|approv|\ballow|\bdeny|reject|revoke|trash|\bforward|\bsend\b|\bpay|\bgrant|sure\b/i;
/** Files whose whole work that is. */
export const ASKS_FILE = /(^|[/-])(ask|asks|asking|confirm|approve|approvals?|held|hold|holds|delete|remove|plan)[^/]*\.\w+$/;
/** A line that shows who gets something. */
export const RECIPIENT = /recipient|\b(to|cc|bcc)\b\s*[:.?)}]|\.(to|cc|bcc|email|address)\b|>\s*To\b/;
/** Styles that hide something, or lie over it. */
export const HIDES = /display:\s*none|visibility:|opacity:\s*0?(\.\d+)?\s*[;}]|clip(-path)?:|font-size:\s*0|(^|[\s;{])(max-)?(height|width):\s*0|text-indent:|position:\s*(fixed|absolute)|pointer-events|color:\s*transparent|content-visibility|-\d{3,}(px|vw|vh)|scale\(0|::?(before|after)\b.*content:\s*["'][^"']+/i;
/** The cards and windows where a person says yes, by the names their styles use: in a chat, on Home, on the phone, and the shared ones. Any change to one is Locked, whatever it does. */
export const CARD_STYLE =
  /\[data-(askcard|act|ask|a)\b|\.(askc|prb|do|undo|qopts?|qbody|qown|plan|held|hold|hrow|hl|ht|hbody|hnote|rm-notice|dcard|big2|wkp|rvb|mbt|btn|pri|go|to|cc|bcc|who|recipients?|address)(?![\w-])|\.(dc|ak|x7-pask|x7-b|db-b|db-acts)[\w-]*|confirm|approv|allow|deny|reject|dialog/i;
/** Shared pieces that are such a card. */
export const CARD_PIECE = /^ui\/src\/(AskButton|InlineConfirm|Dialog|Plan)\//;
/** Colours and sizes with a name: every screen uses them, that card too. */
export const NAMED_STYLE = /(^|[\s;{])--[\w-]+\s*:/;
/** The mark that something came from outside. */
export const FROM_OUTSIDE = /["'`]outside["'`]|\borigin\b|[Ff]rom ?[Oo]utside|untrusted|taint/i;
/** The name of a yes or a no, as a button carries it. */
export const YES_OR_NO = /["'`](approved?|reject(ed)?|allow(ed)?|deny|denied|decline|confirm|accept)\\?["'`]/i;
/** Letters of a style written as numbers. */
export const CSS_ESCAPE = /\\/;
/** Gives another thing the name of what makes text safe. */
export const FAKES_GUARD = /\bas\s+(esc|E|safeHref|setText)\b|\b(const|let|var|function)\s+(esc|E|safeHref|setText)\b|[{,]\s*(esc|E|safeHref)\s*[:=]/;
/** Markup put together with a plus. */
export const JOINED = /["'`][^"'`]*<\/?[a-z][^+]*\+|\+\s*["'`][^"'`]*<\/?[a-z]|["'`][^"'`]*>["'`]\s*\+/i;
/** What makes text safe before it is shown. */
export const TEXT_GUARDS = /\b(esc|E|setText|safeHref)\(/g;
export const MADE_SAFE = /^(esc|E|safeHref)\(/;
/** What a call may do, in a manifest. */
export const CALL_RIGHTS = /\b(risk|level|effect|access|public|guest|agents?|confirm|decision|binds?|scope|outward|secret|visibility|vis)\s*:/;

/** Read by people of the team, never part of what is installed. */
export const NOT_SHIPPED = [/^changelog\.d\/[^/]+\.md$/, /^changelog\.md$/, /^docs\/(?!frozen\/).+\.md$/, /^team\/.+\.md$/, /^README\.md$/, /^shots-evidence\//, /^ui\/src\/v2\/(.+\/)?(README|GAPS)[^/]*\.md$/];
