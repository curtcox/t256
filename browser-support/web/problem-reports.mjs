// "Report a problem" (browser-support/README.md, "Problem reports"): what the app did and what
// failed, kept in memory and sent only when the person reads the report and presses Send. Nothing
// here may hold content, an identifier, a provider's name or address, a connection URL, or the
// address of a page: steps have fixed names, and error text is kept only when it is a known wording.
import { offerReport, openReportDialog, Reporter } from './vendor/subetha/reports.js';
import config from './problem-reports-config.mjs';
import { spec } from './spec.mjs';

export const RELAY = 'https://subetha.us';

const schemes = [spec.uri.browser_scheme, spec.uri.scheme].map(scheme => scheme.replace('+', '\\+')).join('|');
const IDENTIFIERS = new RegExp(`\\b(?:${schemes}):(?://)?[A-Za-z0-9_-]+[^\\s"'<>]*`, 'gi');

const fields = (value, names) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join() === names;
const coordinate = value => typeof value === 'string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);

/** The setting, or null (off) unless every part of it is right. A private key is refused. */
export function parseProblemReports(value) {
  if (!fields(value, 'days,key,topic') || !fields(value.key, 'crv,kty,x,y')) return null;
  const { topic, key, days } = value;
  if (typeof topic !== 'string' || !/^@[a-z0-9]([a-z0-9-]{0,37}[a-z0-9])?\/[A-Za-z0-9_-]{1,64}$/.test(topic)) return null;
  if (key.kty !== 'EC' || key.crv !== 'P-256' || !coordinate(key.x) || !coordinate(key.y)) return null;
  if (!Number.isInteger(days) || days < 1 || days > 90) return null;
  return { topic, key: { kty: key.kty, crv: key.crv, x: key.x, y: key.y }, days };
}

// What the person typed was refused: worth recording, not worth offering a report.
const REFUSED = new Set([
  'Expected t256:<CID>[.suffix], without //, escapes, query, or fragment',
  'Noncanonical base64url encoding',
  'Invalid CID payload length',
  'Expected a t256 URI or browser-compatible link',
  'Expected one URI in the resolver link',
  'Use the loopback connection URL supplied by the desktop helper',
  'Use HTTP(S) base URLs without credentials, queries, or fragments',
  'Use an HTTPS viewer URL or a local resolver page, without credentials, query or fragment',
  'Invalid helper connection URL',
  'Protected browser page cannot be modified by extensions',
  'Use this on an HTTP(S) page',
  'Site permission was not granted',
]);
// Our own fixed wordings. Any other text may quote what was read or typed, so it is left out.
const KNOWN = new Set([...REFUSED,
  'Content does not match its CID', 'Content exceeds CID length', 'Content is shorter than its CID length',
  'Content exceeds the page size limit', 'Resolver returned a different identifier', 'Invalid resolved URI',
  't256 retrieval timed out', 't256 resource loading timed out', 'Provider timed out',
  'No selected provider returned matching content', 'No provider returned matching content. Check availability and CORS.',
  'A valid content access capability is required', 'Management access required', 'Provider not found',
  'Provider IDs must be unique', 'Index could not be read', 'Provider operation failed', 'Unknown management operation',
  'Provider retrieval failed', 'Provider redirected outside its allowed origin or supplied URL credentials',
  'Provider returned more bytes than the content identifier allows', 'Provider URL is invalid',
  'File index points outside the selected provider', 'Selected credential environment variable is not set',
  'Selected GitHub CLI login is unavailable; sign in and retry', 'Authenticated providers require HTTPS',
  'Git could not read the selected repository or revision', 'Content did not match its identifier',
  'Content or provider location was not found', 'Provider access was denied', 'Provider retrieval timed out',
  'Provider network connection failed', 'Provider data or file index is invalid',
  'Browser launch was blocked or no default browser is available', 'Invalid helper address',
  'Extension cannot access this page; check site permissions or page restrictions',
  'Per-site permissions are unavailable in this browser', 'Blocked by page Content Security Policy',
  'Could not reach the local desktop helper; check that it is running, page CSP allows 127.0.0.1, and local-network access is permitted',
  'Helper could not start; check helper.log in the settings directory', 'Helper did not become ready within thirty seconds',
  'Another helper startup did not complete within thirty seconds', 'No enabled content providers are configured',
  'Provider authentication is missing or was rejected', 'Content exceeds the configured size limit',
  'Specified native messaging host not found.', 'Access to the specified native messaging host is forbidden.',
  'Native host has exited.', 'Error when communicating with the native messaging host.',
]);
// The same, with a number in them, and the browsers' own wordings, which name code and not data.
const PATTERNS = [
  /^HTTP [1-5]\d\d$/, /^t256 resolver returned HTTP [1-5]\d\d$/, /^Provider access or retrieval failed \(HTTP [1-5]\d\d\)$/,
  /^HTTP [1-5]\d\d: (?:Authentication was rejected|Access was denied or rate limited|Content was not found or repository access was not granted|Provider rate limit was reached|Content is unavailable for legal reasons|Provider request failed)$/,
  /^Skipped \d+ inaccessible or cross-origin frame\(s\)$/,
  /^Cannot (?:read|set) properties of (?:undefined|null)(?: \((?:reading|setting) '[\w$]{1,40}'\))?$/,
  /^[\w$.()]{1,80} is (?:not (?:a function|defined|iterable|a constructor)|undefined|null)$/,
  /^(?:undefined|null) is not an object \(evaluating '[\w$.()]{1,80}'\)$/,
  /^can't access property "[\w$]{1,40}", [\w$.()]{1,80} is (?:undefined|null)$/,
  /^(?:Maximum call stack size exceeded\.?|too much recursion|Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/,
];
const known = text => KNOWN.has(text) || PATTERNS.some(pattern => pattern.test(text));
const LEFT_OUT = '(text left out: it may quote what was read or typed)';

/** The known lines of a message. "provider: reason" keeps only a known reason, never the provider. */
export function safeMessage(message) {
  const lines = (typeof message === 'string' ? message : '').split('\n').map(line => {
    if (known(line)) return line;
    const reason = line.slice(line.indexOf(': ') + 2);
    if (line.includes(': ') && known(reason)) return reason;
    // The web client puts each provider's reason after this sentence; they are recorded apart.
    const summary = 'No provider returned matching content. Check availability and CORS.';
    return line.startsWith(summary) ? summary : LEFT_OUT;
  });
  return [...new Set(lines)].join('\n');
}

const FRAME = /^\s*(?:at (?:(?:async |new )*([\w$.<>]+)(?: \[as [\w$]+\])? \()?|([\w$.<>/]*)@)\S*?\/([\w.-]+\.m?js)(?:\?[^\s:)]*)?:(\d+):(\d+)\)?$/;
const FILES = new Set(['resolver.mjs', 'settings.mjs', 'loader.mjs', 'web-client.mjs', 'uri.mjs', 'uri.js', 'cid.js', 'protocol-handler.mjs',
  'connection-preference.mjs', 'pwa.mjs', 'i18n.mjs', 'popup.js', 'navigation.js', 'problem-reports.mjs', 'reports.js']);

/** What may be kept of an error: its kind, known wordings, and where in our code it was. */
export function safeError(error) {
  const { name, message, stack } = (typeof error === 'object' && error) || {};
  const text = typeof message === 'string' ? message : '', trace = typeof stack === 'string' ? stack : '';
  // Chrome's stack starts with "Name: message", and a message may hold lines shaped like frames.
  const at = trace.indexOf(text), headed = /^(?:[\w$.]+: )?$/.test(trace.slice(0, Math.max(at, 0)));
  const frames = trace.slice(at >= 0 && headed ? at + text.length : 0).split('\n').flatMap(line => {
    const match = FRAME.exec(line);
    return match && FILES.has(match[3]) ? [`at ${match[1] || match[2] || '(anonymous)'} (${match[3]}:${match[4]}:${match[5]})`] : [];
  });
  return {
    name: typeof name === 'string' && /^[A-Z]\w{0,40}$/.test(name) ? name : 'Error',
    message: safeMessage(text), stack: frames.join('\n'),
  };
}

const CODES = new Set(['provider_error', 'redirect_refused', 'size_mismatch', 'invalid_provider', 'path_escape', 'auth_missing',
  'auth_unavailable', 'auth_requires_https', 'repository_unavailable', 'verification_failed', 'not_found', 'access_denied', 'timeout',
  'network_error', 'invalid_data', 'auth_required', 'missing_provider', 'provider_unavailable', 'invalid_uri', 'expired_connection',
  'browser_launch_blocked', 'helper_unavailable']);
/** A code the helper is known to use, or null. */
export const safeCode = code => (typeof code === 'string' && (CODES.has(code) || /^http_[1-5]\d\d$/.test(code)) ? code : null);
/** Why each provider failed, in order, without saying which provider it was. */
export const failureCodes = failures => (Array.isArray(failures) ? failures : []).slice(0, 10)
  .map(failure => safeCode(failure?.code) ?? (known(failure?.reason) ? failure.reason : 'other')).join(', ');

/**
 * Start recording for one page. `page` is a fixed name, never an address. `secrets` gives what is in
 * the page's fields now, which is removed even from the person's own words. `before` can add steps
 * when a report is opened or offered. Without a setting this shows nothing, and nothing is ever sent.
 */
export function createProblemReports({ page, version = '0.1.0', secrets = () => [], before = async () => {}, setting = config, storage }) {
  const settings = parseProblemReports(setting);
  const dialog = { readers: 'the people who provide this copy of t256', days: settings?.days };
  const reporter = new Reporter({
    app: 't256', version, relay: RELAY, page: () => `/${page}`, topic: settings?.topic ?? null, key: settings?.key ?? null, storage,
    // Longest first: removing a short value could split a longer one and leave the rest of it.
    remove: [() => secrets().filter(value => typeof value === 'string').sort((a, b) => b.length - a.length), IDENTIFIERS, /\bhttps?:\/\/[^\s"'<>]+/gi, /\bAAAA[A-Za-z0-9_-]{4,}/g, /[A-Za-z0-9_-]{60,}/g],
  });
  const ready = () => before().catch(() => {});
  const reports = {
    enabled: reporter.enabled,
    step: (what, detail) => reporter.step(what, detail),
    request: ({ method, path, status, code }) => reporter.request({ method, url: path, status, code: code === 'no_answer' ? code : safeCode(code) }),
    /** Record a failure. A report is offered unless it was only what the person typed. */
    failed(error, { offer = true } = {}) {
      if (error?.name === 'AbortError') return;
      reporter.error(safeError(error));
      const code = safeCode(error?.code), failures = failureCodes(error?.failures);
      if (code || failures) reporter.step('failed', { code, providers: failures || undefined });
      const refused = code === 'invalid_uri' || String(error?.message ?? '').split('\n').some(line => REFUSED.has(line));
      if (offer && !refused && reporter.enabled) void ready().then(() => offerReport(reporter, dialog));
    },
    async open() { if (reporter.enabled) { await ready(); await openReportDialog(reporter, dialog); } },
    build: note => reporter.build(note),
    send: built => reporter.send(built),
    /** Show the page's button, when there is somewhere to send reports, and record what is pressed. */
    start(section = document.querySelector('#problem-reports')) {
      if (!reporter.enabled) return;
      section.hidden = false;
      section.querySelector('button').addEventListener('click', () => void reports.open());
      // Buttons written in the page have ids; those made for a provider or a website have none.
      document.addEventListener('click', event => {
        const id = event.target instanceof Element ? event.target.closest('button[id]')?.id : null;
        if (id && id !== 'report-problem') reporter.step('pressed', { button: id });
      }, true);
      addEventListener('error', event => { if (event.error) reports.failed(event.error); });
      addEventListener('unhandledrejection', event => reports.failed(event.reason));
    },
  };
  return reports;
}
