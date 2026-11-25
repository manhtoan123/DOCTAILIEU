export const REGEX_CONTEXT_CHARS = 4096;

export interface LineRegexMatch {
  index: number;
  text: string;
}

/** Retains a bounded lookbehind tail without splitting UTF-16 surrogate pairs. */
export function appendRegexContext(prev: string, chunk: string, limit = REGEX_CONTEXT_CHARS): string {
  const combined = prev + chunk;
  if (combined.length <= limit) return combined;
  const sliced = combined.slice(combined.length - limit);
  const first = sliced.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff ? sliced.slice(1) : sliced;
}

/** Compiles a user pattern; plain patterns default to imu with ES2024 imv fallback, and /pattern/flags are supported. */
export function compileCustomRegex(pattern: string): RegExp | undefined {
  if (!pattern) return undefined;
  const literal = /^\/((?:\\.|[^\\\r\n/])+)\/([a-z]*)$/.exec(pattern);
  if (literal) {
    const [, source, rawFlags] = literal;
    new RegExp(source, rawFlags);
    return new RegExp(source, rawFlags.replace(/[gy]/g, ''));
  }
  try {
    return new RegExp(pattern, 'imu');
  } catch (error) {
    if (error instanceof SyntaxError) {
      try {
        return new RegExp(pattern, 'imv');
      } catch {
        throw error;
      }
    }
    throw error;
  }
}

/** Returns a fresh RegExp configured for bounded multi-line scanning with m and g flags. */
export function ensureScannerRegex(regex: RegExp): RegExp {
  const flags = Array.from(new Set((regex.flags.replace(/y/g, '') + 'mg').split(''))).join('');
  return new RegExp(regex.source, flags);
}

/** Finds all matches starting inside `line` while letting lookbehinds inspect `prevContext`. */
export function findLineCustomMatches(scanner: RegExp, prevContext: string, line: string): LineRegexMatch[] {
  const hasNewline = line.endsWith('\n');
  const lineBody = hasNewline ? line.slice(0, -1) : line;
  if (!lineBody.trim()) return [];
  const windowText = prevContext + line;
  const lineStart = prevContext.length;
  const lineEnd = lineStart + lineBody.length;
  const matches: LineRegexMatch[] = [];
  scanner.lastIndex = lineStart;
  while (scanner.lastIndex < lineEnd && matches.length < 256) {
    const match = scanner.exec(windowText);
    if (!match || match.index >= lineEnd) break;
    const relIndex = match.index - lineStart;
    if (matches.length === 0 || matches[matches.length - 1].index < relIndex) {
      matches.push({ index: relIndex, text: match[0] });
    }
    if (match[0].length === 0) {
      const hi = windowText.charCodeAt(match.index);
      const lo = windowText.charCodeAt(match.index + 1);
      scanner.lastIndex = match.index + (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff ? 2 : 1);
    } else if (scanner.lastIndex <= match.index) {
      scanner.lastIndex = match.index + match[0].length;
    }
  }
  if (matches.length === 0 && !/\(\?<[=!]/.test(scanner.source)) {
    const trimmedStart = lineBody.trimStart();
    if (trimmedStart.length > 0 && trimmedStart.length < lineBody.length) {
      const candidate = trimmedStart.trimEnd();
      scanner.lastIndex = 0;
      const m = scanner.exec(candidate);
      if (m && m.index === 0) return [{ index: 0, text: m[0] }];
    }
  }
  return matches;
}
