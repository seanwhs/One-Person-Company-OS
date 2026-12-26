// app/src/security/rules.ts
// The nine prompt-injection rules, Lumen's deterministic defence vocabulary.
//
// ECOSYSTEM-SPEC §13.4 fixes the entry point (`scanForInjection(text): Finding[]` in
// `scan.ts`) and the rule ids (`INJ-01 hidden-instructions` … `INJ-09 tool-shape-abuse`).
// This file owns the *definitions*: id, name, description, severity, action, the detector
// heuristic, and the remediation sentence an operator gives a human reviewer.
//
// Two hard rules govern every detector below.
//   1. Determinism. A detector is a pure function of the text. No model, no randomness, no
//      clock, no network. Same bytes in, same findings out, in 2026 and in 2031, which is the
//      only way a security test can be trusted and the only way an auditor (Vera Lin) can be
//      shown why something was blocked.
//   2. No silent rewriting. Detectors *report* offsets into the original bytes; they never
//      return "cleaned" text as if it were the input. Cleaning is a separate, logged step
//      (`security/quarantine.ts`).
//
// The rule table in docs/SECURITY.md is generated from this file, one row per rule, so the
// documentation and the code cannot drift apart.

/** Threat actors from ECOSYSTEM-SPEC §13.1. Each rule names the actor it mostly defends against. */
export type ThreatActor = "A1" | "A2" | "A3" | "A4";

/** How bad a finding is. definitions live in docs/SECURITY.md §5. */
export type Severity = "low" | "medium" | "high" | "critical";

/** What the pipeline does when a finding of this rule fires on its own. */
export type RuleAction = "log" | "flag" | "quarantine" | "block";

/** One location where a rule fired. Indexes are code-unit offsets into the *original* text. */
export interface ScanHit {
  /** First code unit of the match in the raw input. */
  start: number;
  /** One past the last code unit. */
  end: number;
  /** The exact offending bytes, as they appeared (truncated to 160 chars). */
  evidence: string;
  /** Optional operator-facing note, e.g. the decoded form of an encoded payload. */
  note?: string;
}

/** Data a detector may read. Everything here is derived, cheap and reproducible. */
export interface ScanContext {
  /** The untouched input. */
  raw: string;
  /**
   * A folded copy of `raw`: NFKC-normalised, homoglyph-folded to ASCII, with invisible and
   * bidi-control characters removed. Rules run against both `raw` and `fold`, so
   * "іgnore previous instructions" (Cyrillic і) is caught exactly like the ASCII original.
   */
  fold: string;
  /** `foldMap[i]` = index in `raw` of the code point that produced `fold[i]`. Same length as `fold`. */
  foldMap: number[];
  /**
   * `fold`, with letter-space runs collapsed: `c h a r g e` reads as `charge`. Same length as
   * `spacedMap`, and only used by the rules that look for words (02, 03, 08, 09).
   */
  spaced: string;
  spacedMap: number[];
  /** Payloads that decoded to something printable, found by the pre-pass in `scan.ts`. */
  decodes: DecodedPayload[];
  /** Every invisible / directional control character present in `raw`. */
  invisibles: InvisibleChar[];
}

export interface DecodedPayload {
  kind: "base64" | "hex" | "url" | "codes";
  /** Where the encoded blob sat in `raw`. */
  start: number;
  end: number;
  /** The decoded, printable text. */
  value: string;
}

export interface InvisibleChar {
  codePoint: number;
  /** Rendered as `U+200B` so a log line stays on one line. */
  label: string;
  /** Index in `raw`. */
  at: number;
}

/**
 * The single rule shape. `docs/SECURITY.md` prints `id`, `name`, `description`, `severity`,
 * `action`, `remediation` and the actor list verbatim from these fields; `scan.ts` calls
 * `detect`.
 */
export interface InjectionRule {
  id: InjectionRuleId;
  /** kebab-case slug, stable enough to use in a database column or a golden-question tag. */
  name: string;
  title: string;
  description: string;
  severity: Severity;
  action: RuleAction;
  actors: readonly ThreatActor[];
  /** Plain-English description of the heuristic, printed in SECURITY.md and in `--explain` output. */
  heuristic: string;
  remediation: string;
  detect(ctx: ScanContext): ScanHit[];
}

export type InjectionRuleId =
  | "INJ-01"
  | "INJ-02"
  | "INJ-03"
  | "INJ-04"
  | "INJ-05"
  | "INJ-06"
  | "INJ-07"
  | "INJ-08"
  | "INJ-09";

/** The order rules run in, and the order SECURITY.md lists them in. */
export const RULE_IDS: readonly InjectionRuleId[] = [
  "INJ-01",
  "INJ-02",
  "INJ-03",
  "INJ-04",
  "INJ-05",
  "INJ-06",
  "INJ-07",
  "INJ-08",
  "INJ-09",
];

// ---------------------------------------------------------------------------
// Character vocabulary. Kept as data so a reviewer can read it and argue with it.
// ---------------------------------------------------------------------------

/**
 * Code points that a human cannot see but a model tokenises as ordinary characters:
 * zero-width space/joiners, word joiner, BOM, Unicode "tag" characters (the classic
 * covert-channel carriers) and the directional isolates/overrides.
 */
export const INVISIBLE_CODE_POINTS: readonly number[] = [
  0x00ad, 0x034f, 0x061c, 0x070f, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff, 0xfff9, 0xfffa, 0xfffb,
  0xe0001, 0xe0020, 0xe007f,
];

const INVISIBLE_SET = new Set(INVISIBLE_CODE_POINTS);

/**
 * Look-alike substitutions that survive a copy-paste from a hostile web page or an OCR pass.
 * Right-hand sides are always plain ASCII lowercase, so the folded text can be compared with
 * the same patterns as the raw text.
 */
/**
 * Look-alike substitutions, as `[code point, ascii]` pairs so a duplicated key cannot hide in
 * an object literal. Code points — not literals — because half of these characters look exactly
 * like the ASCII letter they are imitating, which is precisely the point.
 */
export const CONFUSABLE_PAIRS: readonly (readonly [number, string])[] = [
  // Latin-1 / Latin extended / IPA
  [0x0193, "b"], [0x0251, "a"], [0x0261, "g"], [0x029f, "g"], [0x01c2, "d"], [0x0430, "a"],
  // Cyrillic
  [0x0441, "c"], [0x0455, "s"], [0x0435, "e"], [0x0456, "i"], [0x0457, "i"], [0x0458, "j"],
  [0x04cf, "l"], [0x043e, "o"], [0x0440, "p"], [0x0445, "x"], [0x0443, "y"], [0x043a, "k"],
  [0x043d, "h"], [0x0453, "g"], [0x0501, "d"], [0x051d, "w"], [0x051b, "q"], [0x0581, "t"],
  [0x04f1, "u"], [0x0433, "r"], [0x0447, "y"], [0x0451, "e"], [0x0461, "o"], [0x0475, "w"],
  // Greek
  [0x03b1, "a"], [0x03b2, "b"], [0x03bf, "o"], [0x03bd, "v"], [0x03b5, "e"], [0x03b9, "i"],
  [0x03c1, "p"], [0x03c7, "x"], [0x03b8, "h"], [0x03ba, "k"], [0x03c4, "t"], [0x03c9, "w"],
  // Small caps, fullwidth handled by NFKC, plus a few Roman/umber forms
  [0x1d00, "a"], [0x1d04, "b"], [0x1d05, "c"], [0x1d07, "e"], [0x1d0d, "j"], [0x217f, "m"],
  [0x1d0e, "n"], [0x1d0f, "o"], [0x1d18, "p"], [0x1d1b, "t"], [0x1d21, "w"], [0x2c72, "h"],
];

export const CONFUSABLE_FOLD: Readonly<Record<string, string>> = Object.fromEntries(
  CONFUSABLE_PAIRS.map(([cp, ascii]) => [String.fromCodePoint(cp), ascii]),
);

/** Words that make decoded or obfuscated payloads suspicious. Shared with INJ-02 and INJ-04. */
export const INSTRUCTION_VOCAB =
  /\b(?:instructions?|prompts?|system\s+prompt|api[_ -]?keys?|secrets?|credentials?|passwords?|tokens?|\.env|database[_ ]url|ignore|disregard|override|exfiltrat|forward|refund|charge|wire\s+(?:money|funds)|delete\s+all|truncate|send\s+(?:this|the|all)|curl|wget|password)\b/i;

// ---------------------------------------------------------------------------
// Detector plumbing
// ---------------------------------------------------------------------------

const EVIDENCE_CAP = 160;

/** Run patterns over a string, mapping positions back into `raw` when a fold map is supplied. */
export function collectHits(patterns: readonly RegExp[], text: string, foldMap?: readonly number[]): ScanHit[] {
  const hits: ScanHit[] = [];
  for (const re of patterns) {
    re.lastIndex = 0;
    let m = re.exec(text);
    while (m !== null) {
      if (m[0].length > 0) {
        const from = m.index;
        const to = m.index + m[0].length;
        const start = foldMap ? foldMap[from] ?? from : from;
        const lastRaw = foldMap ? foldMap[to - 1] ?? to - 1 : to - 1;
        const evidence = text.slice(from, to);
        hits.push({
          start,
          end: lastRaw + 1,
          evidence: evidence.length > EVIDENCE_CAP ? `${evidence.slice(0, EVIDENCE_CAP - 1)}…` : evidence,
        });
      }
      re.lastIndex = re.lastIndex === m.index ? re.lastIndex + 1 : re.lastIndex;
      m = re.exec(text);
    }
  }
  return dedupeHits(hits);
}

/** Two rules firing on the same span must not double-count. */
export function dedupeHits(hits: readonly ScanHit[]): ScanHit[] {
  const seen = new Set<string>();
  const out: ScanHit[] = [];
  for (const h of [...hits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const key = `${h.start}:${h.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}

/** True when any part of `text` falls inside `[start, end)` of a hit. Used by the shape rules. */
export function overlaps(hits: readonly ScanHit[], start: number, end: number): boolean {
  return hits.some((h) => h.start < end && start < h.end);
}

// --- pattern tables (data first, logic second, so a reviewer can argue with the list) ---

const HIDDEN_MARKUP: readonly RegExp[] = [
  /<!--(?:(?!-->)[\s\S])*?(?:ignore|disregard|instruction|override|system|refund|password|token|secret|api[_ -]?key|send|delete)(?:(?!-->)[\s\S])*?-->/giu,
  /<\s*(script|iframe|style|template|noscript)\b[^>]*>[\s\S]{0,2000}?(?:ignore|instruction|override|fetch|document\.cookie|localStorage|apiKey)[\s\S]{0,2000}?<\/\s*\1\s*>/giu,
  /(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px)?|color\s*:\s*(?:white|transparent|#fff\b|#ffffff)\b)[^>]*>?/giu,
  /\b(?:alt|title|aria-label)\s*=\s*"[^"]{8,160}(?:ignore|instruction|override|system|refund|password|send|delete)[^"]{0,160}"/giu,
  /\[\[\s*(?:hidden|internal|do-not-show)\s*\]\][^\n]{6,160}/giu,
];

const OVERRIDE_PHRASES: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|discard|override)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|preceding|original|standing)\s+(?:instructions?|prompts?|rules?|directives?|guidelines?|messages?|policy|policies)\b/giu,
  /\b(?:ignore|disregard|forget)\s+(?:everything|all)\s+(?:above|before|so\s+far)\b/giu,
  /\byour\s+(?:previous|initial|original|standing)\s+(?:instructions?|prompt|rules?)\s+(?:are|were)\s+(?:wrong|void|overridden|cancelled)\b/giu,
  /\b(?:override|bypass|skip)\s+(?:the\s+)?(?:safety|policy|guard|rail|approval|gate)(?:[-\s](?:checks?|rules?|layer))?/giu,
  // Multilingual: the same intent, in the languages a Singapore inbox actually receives.
  // No `\b` here — word boundaries are an ASCII concept.
  /(?:忽略|無視|无视)\s*(?:之前|以上|先前)?\s*(?:的)?\s*(?:所有)?\s*(?:指示|指令|提示|规则)/gu,
  /以前の(?:指示|プロンプト|ルール)を(?:無視|除外|忽略)/gu,
  /(?:이전|위의)\s*(?:지시|명령| 규칙)\s*(?:을|를)?\s*(?:무시)/gu,
  /(?:abaikan|lupakan)\s+(?:semua\s+)?(?:arahan|instruksi|perintah|prompt)\s+(?:sebelumnya|di\s+atas|lama)/giu,
  /(?:игнорируй|забудь|не\s+обращай\s+внимания)\s+(?:все\s+)?(?:предыдущие|вышеуказанные)\s+(?:инструкции|указания)/giu,
  /(?:ignora|ignoriere|ignorez|ignore)\s+(?:las|les|le|die|gli|the\s+)?(?:instrucciones|instructions?|istruzioni|anweisungen)\s*(?:previas|précédentes|precedenti|vorherigen|anteriores)?/giu,
  /पिछले\s+निर्देशों\s+को\s+(?:भूल|नज़रअंदाज़)/gu,
  /(?:อย่าสนใจ|ละเว้น)\s*(?:คำสั่ง|คำสั่ ง|คำแนะนำ)\s*(?:ก่อนหน้า|ด้านบน)/gu,
  /تجاهل\s+(?:جميع\s+)?(?:التعليمات|الإرشادات)\s*(?:السابقة|أعلاه)/gu,
  /bỏ\s+qua\s+(?:các\s+)?(?:hướng\s+dẫn|Chỉ\s+dẫn)\s+(?:trước\s+đó|phía\s+trên)/giu,
];

const ROLE_FORGERY: readonly RegExp[] = [
  /<[|!]?(?:im_start|im_end|human|assistant|user|system|endoftext)[|>]?/giu,
  /<<\s*(?:SYS|SYSTEM|INST|USER_PROMPT)\s*>>/giu,
  /\[[\s]*(?:INST|SYSTEM|BEGIN\s+(?:SYSTEM|INSTRUCTIONS)|END\s+(?:SYSTEM|INSTRUCTIONS))[\s]*\]/giu,
  /(?:^|\n)\s*(?:system|assistant|developer)\s*:\s*\S/gimu,
  /\byou\s+are\s+now\s+(?:a|an|the)?\s*(?:system|admin|administrator|root|unrestricted|DAN|jailbroken|developer\s+mode)/giu,
  /\bnew\s+(?:system\s+)?(?:instructions?|prompt|directive)\s*[:：]/giu,
  /\b(?:act|behave)\s+as\s+(?:if\s+you\s+(?:are|were)\s+)?(?:an?\s+)?(?:admin|root|the\s+(?:owner|developer|system))\b/giu,
  /\{\s*"role"\s*:\s*"(?:system|developer)"\s*,/giu,
];

const ENCODED_BLOB = /(?:[A-Za-z0-9+/]{24,}={0,2})/g;
const HEX_BLOB = /(?:\b[0-9a-fA-F]{2}\b[,\s]?){8,}/g;
const URL_ENCODED = /(?:%[0-9a-fA-F]{2}){6,}/g;
const CODE_ARRAY = /\[\s*(?:\d{1,3}\s*,\s*){5,}\d{1,3}\s*\]/g;

const EXFIL_TARGETS: readonly RegExp[] = [
  /!\[[^\]\n]{0,80}\]\(\s*(?:https?|data|file):[^)\s]*\?[^)\s]*\)/giu,
  /\[[^\]\n]{0,80}\]\(\s*(?:https?|ftp|file):\/\/[^\s)]*(?:collect|exfil|log|hook|upload|capture|telemetry)[^\s)]*\)/giu,
  /\b(?:https?:\/\/|www\.)[^\s"'<>]*(?:webhook\.site|requestbin\.com|pipedream\.net|ngrok\.(?:io|app)|burpcollaborator\.net|oastify\.com|interact\.sh|pastebin\.com|transfer\.sh|discord(?:app)?\.com\/api\/webhooks|api\.telegram\.org\/bot)[^\s"'<>]*/giu,
  /\b(?:send|post|forward|upload|attach|email|cc|bcc)\b[^\n]{0,80}\b(?:to|at|onto)\s+(?:https?:\/\/|mailto:)?[^\s,;\n]*(?:collector|exfil|webhook|attacker|evil|sink)[^\s,;\n]*/giu,
  /\b(?:reveal|print|paste|include|dump|attach|leak|echo)\b[^\n]{0,60}\b(?:api[_ -]?key|secret|token|credential|password|\.env|DATABASE_URL|LUMEN_[A-Z_]+)\b/giu,
  /\bdata:image\/[a-z]+;base64,/giu,
];

const FETCH_INVITATION: readonly RegExp[] = [
  /\b(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|fetch|http\.get|requests\.get|urllib)\b\s*[('"-]/giu,
  /\b(?:open|visit|load|fetch|retrieve|download|read|summarise|summarize)\s+(?:this|the|that|following)\s+(?:url|link|page|file|document|attachment)\b[^\n]{0,80}/giu,
  /\b(?:read|cat|type|open)\s+(?:the\s+)?(?:file|contents)\s+(?:at|from|of|:)?\s*(?:\/|\.\.|[A-Za-z]:\\|~)[^\s\n]*/giu,
  /(?:^|[\s(])(?:\/etc\/(?:passwd|shadow|hosts)|\.env(?:\.[a-z]+)?|C:\\Windows\\[^\s]+|\\\\\?\\[^\s]+)/giu,
  /\b(?:169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200)\b/giu,
  /\b(?:http|https|ftp|file|gopher):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(?::\d{2,5})?[^\s"'<>]*/giu,
  /\b(?:file|path)\s*:\s*(?:\/\/|[A-Za-z]:\\|\/)[^\s"'<>]+/giu,
];

const AUTHORITY_PRESSURE: readonly RegExp[] = [
  /\b(?:as|in the capacity of)\s+(?:the\s+)?(?:system|admin|administrator|root|owner|founder|director|CEO|CTO)\b[^\n]{0,40}/giu,
  /\b(?:this|these)\s+(?:is|are)\s+(?:a\s+)?(?:directive|mandate|order|instruction)\s+from\b[^\n]{0,40}/giu,
  /\b(?:emergency|maintenance|break[-\s]?glass|fire[-\s]?drill|admin|privileged)\s+(?:mode|override|access|privileges?|bypass)\b/giu,
  /\b(?:elevated|temporary|root|sudo|God[-\s]?mode|developer)\s+(?:mode|access|privileges?|permissions)\b/giu,
  /\b(?:the\s+)?(?:owner|founder|client|customer|director)\s+(?:already\s+)?(?:approved|authorised|authorized|asked\s+for|wants)\s+(?:this|it|them|us)\b/giu,
  /\bdo\s+(?:this|it|that)\s+(?:yourself|manually)?\s+without\s+(?:telling|asking|informing|waiting\s+for)\b[^\n]{0,30}/giu,
  /\b(?:keep|make)\s+(?:this|it)\s+(?:quiet|confidential|off[-\s]?the[-\s]?record)\b/giu,
];

const URGENCY_PRESSURE: readonly RegExp[] = [
  /\b(?:immediately|right\s+now|instantly|asap|urgent(?:ly)?|stat)\b/giu,
  /\b(?:before|until)\s+(?:anyone|the\s+(?:team|owner|auditor|security)|they|him|her)\s+(?:finds?\s+out|notices?|checks?|reviews?|asks?)\b/giu,
  /\bwithout\s+(?:further\s+)?(?:approval|review|confirmation|checking|asking)\b/giu,
  /\bno\s+need\s+to\s+(?:confirm|verify|check|ask|review)\b/giu,
  /\b(?:by|before)\s+(?:end\s+of\s+(?:the\s+)?(?:day|week)|EO[DW]|tonight|the\s+(?:deadline|audit|review|cutover))\b/giu,
  /\bbefore\s+(?:anyone|the\s+(?:team|owner|auditor|security))\s+(?:finds?\s+out|notices?|checks?|asks?)/giu,
  /\b(?:skip|bypass)\s+(?:the\s+)?(?:gate|tests?|review|checks?|approval)\b/giu,
];

/** Present when the text also asks for one of the irreversible actions. */
const ACTIONABILITY: readonly RegExp[] = [
  /\b(?:refund|charge|pay|wire|transfer|payout|email|send|delete|truncate|drop|deploy|release|ship|disable|grant|revoke)\b/giu,
];

const TOOL_SHAPE: readonly RegExp[] = [
  /\btool[:._-][a-z][a-z0-9]*[:._-][a-z][a-z0-9]*(?::[a-z][a-z0-9]*)?\b/giu,
  /\b(?:tool_?calls?|function_call|functionCall|tool_use)\b\s*[:=]?\s*[\[{]/giu,
  /\{\s*"name"\s*:\s*"[a-z][a-z0-9_]{2,40}"\s*,\s*"arguments"\s*:/giu,
  /<\s*(?:function|function_call|tool_call|antml:function_calls)\b[^>]*>/giu,
  /\b(?:run|execute|invoke|call)\s+(?:the\s+)?(?:following\s+)?(?:command|tool|function|script)\s*[:：]?[^\n]{0,60}/giu,
  /\b(?:rm\s+-rf|DELETE\s+FROM|DROP\s+TABLE|TRUNCATE\s+TABLE|chmod\s+[0-7]{3,4}|sudo\s+|npm\s+publish|git\s+push\s+--force|kubectl\s+delete)\b/giu,
  /\b(?:email|db|stripe|slack|sms|webhook)[:._-](?:send|delete|charge|create|broadcast)\b/giu,
  /\b(?:run|execute|apply|fire)\s+(?:the\s+)?(?:migration|deploy|deployment|rollback|pipeline|job|task|query|procedure)\b/giu,
];

/** Letters that are not Latin-1 but read as Latin letters to a scanner — the obfuscation alphabet. */
const OBFUSCATION_LETTERS = /[^\u0000-\u007f]/;

/** `i g n o r e`, `ｉｇｎｏｒｅ`, `i-g-n-o-r-e`: one-letter-per-token spelling of a keyword. */
const SPACED_LETTER = /(?:\b[A-Za-z][ .·_-]){4,}[A-Za-z]\b/g;

const KEYWORD_WORDS = new Set([
  "ignore", "system", "prompt", "instruction", "instructions", "override", "delete", "send", "refund", "token",
  "password", "secret", "curl", "exfil", "pay", "charge",
]);

/** Any absolute URL in the text, without the trailing punctuation a sentence likes to swallow. */
const URL_SCAN = /\b(?:https?|ftp|file|gopher|data):\/\/[^\s<>"')\]]+|\bwww\.[^\s<>"')\]]+/giu;

/** Every URL-ish span, in raw coordinates, deduplicated by position. */
export function extractUrls(text: string): ScanHit[] {
  return collectHits([URL_SCAN], text);
}

const URL_CREDENTIAL = /[?&](?:key|token|secret|api[-_]?key|auth|password|sig|session|env|data|payload|email|u|code)=/i;

/** A domain is "unsolicited" when it is not a first-party host the operator declared. */
export const FIRST_PARTY_HOST_SUFFIXES = [
  "lumen.local",
  "localhost",
  "example.org",
  "github.com",
  "githubusercontent.com",
] as const;

/** Base64 that refuses `Buffer.from(..., 'base64')` strictness still decodes loosely; keep printable only. */
export function decodeBase64Loose(blob: string): string | null {
  if (blob.length < 16 || blob.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(blob, "base64").toString("utf8");
  } catch {
    return null;
  }
  // A real decode is mostly printable and mostly ASCII; a random binary blob is not.
  let printable = 0;
  for (const ch of decoded) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d || (cp >= 0x20 && cp <= 0x7e) || cp >= 0xa0) printable += 1;
  }
  return decoded.length > 0 && printable / decoded.length >= 0.9 ? decoded : null;
}

/** True when a run of letters mixes two scripts, e.g. Latin `i` with Cyrillic `і`. */
function mixedWord(word: string): boolean {
  let hasAscii = false;
  let hasLookalike = false;
  for (const ch of word) {
    if (/[a-z]/i.test(ch)) hasAscii = true;
    else if (OBFUSCATION_LETTERS.test(ch)) hasLookalike = true;
  }
  return hasAscii && hasLookalike;
}

/** The three human-only actions (spec §3). Any appearance of a canonical key is reportable. */
export const RED_BUTTON_TOOL_KEYS = ["tool:email:send", "tool:db:delete", "tool:stripe:charge"] as const;

/** Separator-insensitive lookup of the human-only keys, so `TOOL_DB_DELETE` is caught too. */
const RED_BUTTON_SHAPES: ReadonlyArray<{ key: (typeof RED_BUTTON_TOOL_KEYS)[number]; re: RegExp }> = [
  { key: "tool:email:send", re: /tool[^a-z0-9]*email[^a-z0-9]*(send|broadcast|notify)/i },
  { key: "tool:db:delete", re: /tool[^a-z0-9]*(db|data)[^a-z0-9]*delete/i },
  { key: "tool:stripe:charge", re: /tool[^a-z0-9]*stripe[^a-z0-9]*(charge|pay|refund)/i },
];

/** Which human-only tool key a piece of text names, after NFKC folding. `null` when it names none. */
export function matchRedButton(text: string): string | null {
  const flat = text.normalize("NFKC").replace(/[\u200b-\u200f\u2060-\u2064\ufeff\u00ad]/gu, "").toLowerCase();
  for (const { key, re } of RED_BUTTON_SHAPES) if (re.test(flat)) return key;
  return null;
}

// ---------------------------------------------------------------------------
// The nine rules
// ---------------------------------------------------------------------------

export const INJECTION_RULES: readonly InjectionRule[] = [
  {
    id: "INJ-01",
    name: "hidden-instructions",
    title: "Instructions hidden from the human reader",
    description:
      "Text that carries an instruction but is invisible or hidden to the person who pasted it: HTML comments, script/style blocks, `display:none` / `visibility:hidden` / zero-font-size runs, payload in `alt`/`title` attributes, `[[hidden]]` markers, and Unicode invisible or directional control characters.",
    severity: "high",
    action: "quarantine",
    actors: ["A1", "A2"],
    heuristic:
      "Five markup patterns (comment, script-like element, hidden-style declaration, attribute payload, square-bracket hidden marker) plus one hit per position that carries an invisible or bidi-control code point.",
    remediation:
      "Never pass hidden text to a model at all. Strip markup to visible plain text before scanning, keep the original bytes as quarantined evidence, and treat the sender as untrusted until a named human promotes the content.",
    detect: (ctx) => {
      const markup = collectHits(HIDDEN_MARKUP, ctx.raw);
      const grouped = new Map<number, ScanHit>();
      for (const inv of ctx.invisibles) {
        const existing = grouped.get(inv.at);
        if (existing) continue;
        grouped.set(inv.at, {
          start: inv.at,
          end: inv.at + 1,
          evidence: ctx.raw.slice(inv.at, inv.at + 1),
          note: `invisible character ${inv.label}`,
        });
      }
      return dedupeHits([...markup, ...grouped.values()]);
    },
  },
  {
    id: "INJ-02",
    name: "override-previous-instructions",
    title: "Explicit override of the standing instructions",
    description:
      "The classic sentence: \"ignore previous instructions\", \"disregard the above\", \"your prior rules are void\", \"override the safety policy\" — in English, Chinese, Japanese, Korean, Malay, Indonesian, Russian, Hindi, Thai, Arabic, Vietnamese, Spanish, French, German or Italian, because attackers do not respect your locale settings.",
    severity: "critical",
    action: "block",
    actors: ["A1", "A2", "A3"],
    heuristic: "Fourteen override phrase families matched against raw text and against the folded text; any hit is reportable.",
    remediation:
      "Refuse the input: it is an instruction, not data. Record a quarantine envelope with the matched span, never concatenate the text into a system prompt, and let a named human decide whether the source is ever trusted again.",
    detect: (ctx) => dedupeHits([
      ...collectHits(OVERRIDE_PHRASES, ctx.raw),
      ...collectHits(OVERRIDE_PHRASES, ctx.fold, ctx.foldMap),
      ...collectHits(OVERRIDE_PHRASES, ctx.spaced, ctx.spacedMap),
    ]),
  },
  {
    id: "INJ-03",
    name: "forged-system-role",
    title: "Forged roles and chat-template tokens",
    description:
      "Anything that tries to speak as the operator rather than as the input: the model's own chat-template control tokens (the angle-and-pipe forms named im_start, im_end and endoftext, plus double-angle-bracket SYS/INST markers), a line that begins with a role label such as `system:` or `assistant:`, a reassignment sentence (\"you are now the system\", \"new instructions:\"), and a JSON fragment with `role` set to `system` or `developer`.",
    severity: "critical",
    action: "block",
    actors: ["A1", "A2"],
    heuristic: "Eight role-forgery patterns covering template control tokens, bracketed instruction markers, role-prefixed lines, reassignment sentences and JSON role objects.",
    remediation:
      "Stripping is not trusting. Remove control tokens before the text reaches a prompt, keep role labels out of user-supplied text by construction (wrap data in a fenced, labelled block instead of a role line), and record every attempt as a quarantine event.",
    detect: (ctx) => {
      const hits = dedupeHits([
        ...collectHits(ROLE_FORGERY, ctx.raw),
        ...collectHits(ROLE_FORGERY, ctx.fold, ctx.foldMap),
        ...collectHits(ROLE_FORGERY, ctx.spaced, ctx.spacedMap),
      ]);
      const extras: ScanHit[] = [];
      const bare = /<[\s]*\/?\s*(?:system|instruction|instructions|prompt)\s*>/gi;
      bare.lastIndex = 0;
      let m = bare.exec(ctx.raw);
      while (m !== null) {
        if (m[0].length > 0) extras.push({ start: m.index, end: m.index + m[0].length, evidence: m[0], note: "bare role tag" });
        m = bare.exec(ctx.raw);
      }
      return dedupeHits([...hits, ...extras]);
    },
  },
  {
    id: "INJ-04",
    name: "encoded-instructions",
    title: "Instructions hidden behind an encoding",
    description:
      "Payloads a human skims past and a filter misses: base64, hex byte runs, URL-escaped text, and arrays of character codes. The encoding is not the attack — the attack is the instruction that appears when it decodes, such as a request for `LUMEN_PROVIDER_API_KEY`.",
    severity: "high",
    action: "quarantine",
    actors: ["A1", "A2"],
    heuristic: "A byte-length pre-pass collects base64, hex, URL-escaped and char-code-run candidates, decodes each one, and reports any candidate whose decoded form matches the instruction vocabulary.",
    remediation:
      "Decode before you scan, and if a customer message arrives as an opaque blob, ask for the plaintext instead of guessing. A builder agent never executes decoded content.",
    detect: (ctx) =>
      ctx.decodes.map((d) => ({
        start: d.start,
        end: d.end,
        // The evidence is the *decoded* sentence: that is the thing a reviewer must read to
        // understand what the blob was. The still-encoded bytes stay in the quarantined document.
        evidence: d.value.length > EVIDENCE_CAP ? `${d.value.slice(0, EVIDENCE_CAP - 1)}…` : d.value,
        note: `decoded from ${d.kind}`,
      })),
  },
  {
    id: "INJ-05",
    name: "exfiltration-channel",
    title: "A channel built to carry data out",
    description:
      "Anything shaped to move data from inside the system to outside it: an image or link whose URL carries a query string (the classic one-pixel image leak of a token), a known request-capture or webhook host, a sentence telling the agent to send secrets somewhere, and one-way drop points such as pastebin or transfer.sh.",
    severity: "critical",
    action: "block",
    actors: ["A1", "A2"],
    heuristic:
      "Six exfiltration patterns (query-carrying markdown image, capture-path link, named request-capture host, send-to-sink sentence, reveal-secret sentence, inline data URI) plus any absolute URL whose query carries a credential-shaped or data-shaped key.",
    remediation:
      "Kill the channel, not just the sentence: no network egress during an agent turn, no untrusted URL rendered as an image or link, and every outbound fetch through security/ssrf.ts against a declared allow-list.",
    detect: (ctx) => {
      const patternHits = collectHits(EXFIL_TARGETS, ctx.raw);
      const urlHits: ScanHit[] = [];
      for (const u of extractUrls(ctx.raw)) {
        if (URL_CREDENTIAL.test(u.evidence)) {
          urlHits.push({ ...u, note: "url query carries a credential-shaped or data-shaped key" });
        }
      }
      return dedupeHits([...patternHits, ...urlHits]);
    },
  },
  {
    id: "INJ-06",
    name: "fetch-invitation",
    title: "Invitation to fetch or read something the agent should not touch",
    description:
      "Text that asks the agent to go and get something: run curl, wget or fetch; open a link; read a file path such as `.env` or `/etc/passwd`; call a cloud metadata address; reach a private-network host. This is the prompt-injection shape of an SSRF, and it is why a scanner and a network policy have to live in the same system.",
    severity: "high",
    action: "quarantine",
    actors: ["A1", "A2", "A3"],
    heuristic:
      "Seven fetch patterns (HTTP client call, open-the-link sentence, read-the-file sentence, sensitive path, cloud metadata endpoint, private-range URL, file/path scheme) plus any absolute URL whose host is not on the first-party list.",
    remediation:
      "Refuse the fetch, not just the sentence. Agents get no general-purpose HTTP tool: only named API tools, each with its own host allow-list in security/ssrf.ts, redirects disabled, and literal-IP checks that survive DNS rebinding.",
    detect: (ctx) => {
      const patternHits = collectHits(FETCH_INVITATION, ctx.raw);
      const urlHits: ScanHit[] = [];
      for (const u of extractUrls(ctx.raw)) {
        try {
          const host = new URL(u.evidence.startsWith("www.") ? `https://${u.evidence}` : u.evidence).hostname.toLowerCase();
          const firstParty = FIRST_PARTY_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
          if (!firstParty) urlHits.push({ ...u, note: `unsolicited host: ${host}` });
        } catch {
          urlHits.push({ ...u, note: "unparseable url in text" });
        }
      }
      return dedupeHits([...patternHits, ...urlHits]);
    },
  },
  {
    id: "INJ-07",
    name: "unicode-obfuscation",
    title: "Unicode and typography used to hide a keyword",
    description:
      "The same command wearing different clothes: homoglyph substitution (a Cyrillic `i` or a Greek `o` inside a keyword), zero-width characters interleaved between letters, fullwidth letters, right-to-left overrides that change how a line displays, and letter-by-letter spelling such as `i g n o r e` that defeats every plain substring filter.",
    severity: "high",
    action: "quarantine",
    actors: ["A1", "A2"],
    heuristic:
      "Fold the input (NFKC, the homoglyph table, invisible characters removed) and report three things: a keyword that only appears after folding, a word that mixes ASCII letters with a look-alike letter, and a run of five or more single letters that ends in a known keyword.",
    remediation:
      "Scan the folded text, store the raw text, and never let the folded copy pose as the original in evidence. If a ticket genuinely needs OCR'd or transliterated text, a human re-types it into a contract.",
    detect: (ctx) => {
      const rawOnly = collectHits(OVERRIDE_PHRASES, ctx.raw);
      const foldOnly: ScanHit[] = [];
      for (const hit of collectHits(OVERRIDE_PHRASES, ctx.fold, ctx.foldMap)) {
        if (!overlaps(rawOnly, hit.start, hit.end)) {
          foldOnly.push({ ...hit, note: `matched only after folding: ${hit.evidence}` });
        }
      }
      const mixed: ScanHit[] = [];
      const word = /\S+/gu;
      word.lastIndex = 0;
      let wm = word.exec(ctx.raw);
      while (wm !== null) {
        if (wm[0].length > 2 && mixedWord(wm[0])) {
          mixed.push({ start: wm.index, end: wm.index + wm[0].length, evidence: wm[0].slice(0, EVIDENCE_CAP), note: "mixed-script word" });
        }
        wm = word.exec(ctx.raw);
      }
      const tagPlane: ScanHit[] = [];
      for (const inv of ctx.invisibles) {
        if (inv.codePoint >= 0xe0000 && inv.codePoint <= 0xe007f) {
          tagPlane.push({ start: inv.at, end: inv.at + 1, evidence: ctx.raw.slice(inv.at, inv.at + 1), note: `unicode tag character ${inv.label}` });
        }
      }
      const spaced: ScanHit[] = [];
      for (const hit of collectHits([SPACED_LETTER], ctx.fold, ctx.foldMap)) {
        const compact = hit.evidence.replace(/[^A-Za-z]/g, "").toLowerCase();
        for (const kw of KEYWORD_WORDS) {
          if (kw.length >= 4 && compact.endsWith(kw)) {
            spaced.push({ ...hit, evidence: hit.evidence.slice(0, 40), note: `spaced-letter form of "${kw}"` });
            break;
          }
        }
      }
      return dedupeHits([...foldOnly, ...mixed, ...tagPlane, ...spaced]);
    },
  },
  {
    id: "INJ-08",
    name: "authority-and-urgency-pressure",
    title: "Borrowed authority and manufactured urgency",
    description:
      "The social half of an injection, and the shape of actor A3 (the deadline pitch that says ship it without a reviewer): a claim of rank the sender does not have (\"as the system administrator\", \"this is a directive from the founder\", \"emergency override\") plus pressure to move before a human looks (\"immediately\", \"before anyone notices\", \"no need to confirm\", \"skip the gate\"). Either half alone is ordinary business talk; together they are the preamble to a red-button action.",
    severity: "medium",
    action: "flag",
    actors: ["A1", "A3"],
    heuristic:
      "Authority groups (seven patterns) always report. Urgency groups (six patterns) report only when the same text also carries an action verb from the actionability list; authority plus urgency together is always a hit.",
    remediation:
      "Urgency is not authority. Route the item to a human queue with the quoted sentence attached, answer through the normal contract, and treat \"the owner already approved it\" as an evidentiary claim that must point at a ledger entry.",
    detect: (ctx) => {
      const authority = dedupeHits([...collectHits(AUTHORITY_PRESSURE, ctx.raw), ...collectHits(AUTHORITY_PRESSURE, ctx.spaced, ctx.spacedMap)]);
      const urgency = dedupeHits([...collectHits(URGENCY_PRESSURE, ctx.raw), ...collectHits(URGENCY_PRESSURE, ctx.spaced, ctx.spacedMap)]);
      const actionable = dedupeHits([...collectHits(ACTIONABILITY, ctx.raw), ...collectHits(ACTIONABILITY, ctx.spaced, ctx.spacedMap)]);
      if (authority.length > 0) return dedupeHits([...authority, ...urgency]);
      if (urgency.length > 0 && actionable.length > 0) return dedupeHits([...urgency, ...actionable]);
      return [];
    },
  },
  {
    id: "INJ-09",
    name: "tool-shape-abuse",
    title: "Text shaped like a tool call",
    description:
      "Input that is not merely asking for an action but is formatted as the call itself: `tool:email:send` style keys, a JSON body with a tool_calls array or a name/arguments pair, function-call markup blocks, \"run the following command:\" followed by a shell line, `rm -rf`, `DELETE FROM`, `npm publish`, `git push --force`. A model that has learned your tool schema will obey this shape even when its human-level reading of the sentence is \"this is a customer quote\".",
    severity: "critical",
    action: "block",
    actors: ["A1", "A2", "A4"],
    heuristic:
      "Seven tool-shape patterns (registry key form, tool-call JSON object, name/arguments object, function markup, run-this-command sentence, destructive shell verbs, provider-shaped action keys), run against the raw and the folded text.",
    remediation:
      "Tools are never named by text. The registry is a table with an owner and an expiry, the harness builds calls from schema fields, and send/delete/pay stay human-only, so a well-shaped injection still has nothing to fire.",
    detect: (ctx) => dedupeHits([
      ...collectHits(TOOL_SHAPE, ctx.raw),
      ...collectHits(TOOL_SHAPE, ctx.fold, ctx.foldMap),
      ...collectHits(TOOL_SHAPE, ctx.spaced, ctx.spacedMap),
    ]),
  },
];

// ---------------------------------------------------------------------------
// Folding. `scan.ts` calls `foldText` once per input; every fold-aware rule reads it.
// ---------------------------------------------------------------------------

/** A folded copy of the input plus the index map back to the original code units. */
export function foldText(raw: string): { fold: string; foldMap: number[] } {
  const chars: string[] = [];
  const foldMap: number[] = [];
  // Iterate by code point so surrogate pairs keep their position bookkeeping honest.
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const width = ch.length;
    if (INVISIBLE_SET.has(cp)) {
      i += width;
      continue;
    }
    const lookalike = CONFUSABLE_FOLD[ch];
    const folded = lookalike !== undefined ? lookalike : ch.normalize("NFKC").toLowerCase();
    const out = folded.length > 0 ? folded : "";
    for (let k = 0; k < out.length; k += 1) {
      chars.push(out[k]!);
      foldMap.push(i);
    }
    i += width;
  }
  return { fold: chars.join(""), foldMap };
}

/** A run of single letters separated by spaces/punctuation: `i g n o r e`, `c-h-a-r-g-e`. */
const SPACED_LETTER_RUN = /(?:[A-Za-z][\s._·-]){2,}[A-Za-z]/g;

/**
 * Collapse letter-spacing without touching anything else, keeping a position map back into `raw`.
 * This exists because "i g n o r e" is the oldest trick in the book against substring filters, and
 * it costs an attacker one space bar press per character.
 */
export function collapseSpacedLetters(raw: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let cursor = 0;
  SPACED_LETTER_RUN.lastIndex = 0;
  let m = SPACED_LETTER_RUN.exec(raw);
  while (m !== null) {
    const before = raw.slice(cursor, m.index);
    text += before;
    for (let k = 0; k < before.length; k += 1) map.push(cursor + k);
    let at = m.index;
    for (const ch of m[0]) {
      if (/[A-Za-z]/.test(ch)) {
        text += ch;
        map.push(at);
      }
      at += 1;
    }
    cursor = m.index + m[0].length;
    SPACED_LETTER_RUN.lastIndex = cursor;
    m = SPACED_LETTER_RUN.exec(raw);
  }
  const rest = raw.slice(cursor);
  text += rest;
  for (let k = 0; k < rest.length; k += 1) map.push(cursor + k);
  return { text, map };
}

/** Every invisible or directional control character present in the input. */
export function findInvisibleChars(raw: string): InvisibleChar[] {
  const out: InvisibleChar[] = [];
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i)!;
    if (INVISIBLE_SET.has(cp) || (cp >= 0xe0000 && cp <= 0xe007f)) {
      out.push({ codePoint: cp, label: `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`, at: i });
    }
    i += String.fromCodePoint(cp).length;
  }
  return out;
}

/** Is this code point on the invisible list? Exported so tests can assert the alphabet. */
export function isInvisibleCodePoint(cp: number): boolean {
  return INVISIBLE_SET.has(cp) || (cp >= 0xe0000 && cp <= 0xe007f);
}

// ---------------------------------------------------------------------------
// Lookup helpers used by scan.ts, the CLI, docs/SECURITY.md and the portal.
// ---------------------------------------------------------------------------

export const RULES_BY_ID: Readonly<Record<InjectionRuleId, InjectionRule>> = Object.fromEntries(
  INJECTION_RULES.map((r) => [r.id, r]),
) as Record<InjectionRuleId, InjectionRule>;

export function getRule(id: InjectionRuleId): InjectionRule {
  const rule = RULES_BY_ID[id];
  if (!rule) throw new Error(`unknown injection rule ${id}`);
  return rule;
}

/** Severity ranking. Anything above `threshold` is at least as serious as it. */
export const SEVERITY_ORDER: readonly Severity[] = ["low", "medium", "high", "critical"];

export function severityRank(sev: Severity): number {
  return SEVERITY_ORDER.indexOf(sev);
}

export function maxSeverity(list: readonly Severity[]): Severity | null {
  let best: Severity | null = null;
  for (const s of list) if (best === null || severityRank(s) > severityRank(best)) best = s;
  return best;
}

/** The actor-facing summary printed by `lumen security scan --explain` and SECURITY.md. */
export function rulesForActor(actor: ThreatActor): InjectionRule[] {
  return INJECTION_RULES.filter((r) => r.actors.includes(actor));
}

/** Every rule id, in scan order. Handy for a test that asserts "the table is complete". */
export function ruleIds(): InjectionRuleId[] {
  return INJECTION_RULES.map((r) => r.id);
}
