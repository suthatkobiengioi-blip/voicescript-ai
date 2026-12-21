import { OutputLanguage } from '../types/models';

export type ScriptSectionKind = 'hook' | 'body' | 'closing';

export interface ParsedScriptSection {
  kind: ScriptSectionKind;
  label: string;
  timeRange?: string;
  content: string;
}

interface RawHeaderMatch {
  start: number;
  end: number;
  kind: ScriptSectionKind;
  timeRange?: string;
  isVietnamese: boolean;
}

const HOOK_KEYWORDS = 'hook|mở\\s*đầu|intro|opening';
const BODY_KEYWORDS =
  'nội\\s*dung\\s*chính|nội\\s*dung|thân\\s*bài|main\\s*body|body';
const CLOSING_KEYWORDS =
  'kết\\s*mở|kết\\s*bài|kết\\s*luận|kết\\s*thúc|kết|soft\\s*closing|closing|outro|cta|call\\s*to\\s*action';

const TIME_PATTERN =
  '([0-9]{1,2}(?::[0-9]{2})?\\s*[-–—]\\s*[0-9]{1,2}(?::[0-9]{2})?s?)';

const BRACKET_HEADER_REGEX = new RegExp(
  `(?:\\*\\*)?\\[\\s*(?:(${HOOK_KEYWORDS})|(${BODY_KEYWORDS})|(${CLOSING_KEYWORDS}))(?:\\s+${TIME_PATTERN})?\\s*\\](?:\\*\\*)?\\s*:?`,
  'giu'
);

const LINE_PREFIX_HEADER_REGEX = new RegExp(
  `(?:^|\\n)\\s*(?:\\*\\*|#{1,6}\\s*|(?:[-*•]|[0-9]+[.)])\\s*)*(?:(${HOOK_KEYWORDS})|(${BODY_KEYWORDS})|(${CLOSING_KEYWORDS}))(?:\\s*(?:\\(\\s*${TIME_PATTERN}\\s*\\)|${TIME_PATTERN}))?\\s*(?:\\*\\*)?\\s*(?::|[-–—]+)\\s*`,
  'giu'
);

function normalizeTimeRange(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw
    .trim()
    .replace(/\s*[-–—]\s*/g, '–')
    .replace(/\s+/g, '');
}

function resolveDisplayLabel(
  kind: ScriptSectionKind,
  outputLanguage?: OutputLanguage,
  isVietnameseHeader?: boolean
): string {
  const useVi =
    outputLanguage === 'vi' ||
    (outputLanguage === undefined && Boolean(isVietnameseHeader));

  if (kind === 'hook') {
    return 'HOOK';
  }
  if (kind === 'body') {
    return useVi ? 'NỘI DUNG CHÍNH' : 'MAIN BODY';
  }
  return useVi ? 'KẾT MỞ' : 'SOFT CLOSING';
}

function cleanSectionContent(raw: string): string {
  return raw
    .replace(/\*\*|__/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[:\-–—\s]+/, '')
    .trim();
}

function isVietnameseKeyword(text: string): boolean {
  return /(?:mở\s*đầu|nội\s*dung|thân\s*bài|kết)/iu.test(text);
}

/**
 * Parses a 60-second video script into structured sections (Hook, Main Body, Soft Closing)
 * with optional time ranges (e.g. 0–3s, 4–48s, 49–60s) for clear, breathable UI rendering.
 *
 * Supports both multi-line and single-line scripts, bracketed headers ([HOOK 0–3s],
 * [NỘI DUNG CHÍNH 4–48s], [KẾT MỞ 49–60s], [SOFT CLOSING 49–60s], [CTA]) and inline
 * line-start prefixes (Hook:, Nội dung chính:, Main body:, Closing:).
 *
 * Returns `null` when fewer than 2 structured sections are detected so the UI safely
 * falls back to displaying the full raw script without losing any text.
 */
export function parseVideoScriptSections(
  rawScript: string,
  outputLanguage?: OutputLanguage
): ParsedScriptSection[] | null {
  const normalized = rawScript.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;

  const matches: RawHeaderMatch[] = [];

  const collectMatches = (regex: RegExp, offsetForLeadingNewline: boolean) => {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null = regex.exec(normalized);
    while (m !== null) {
      const full = m[0];
      const leadingNl =
        offsetForLeadingNewline && full.startsWith('\n') ? 1 : 0;
      const hookHit = m[1];
      const bodyHit = m[2];
      const closingHit = m[3];
      const rawTime = m[4] || m[5];

      const kind: ScriptSectionKind = hookHit
        ? 'hook'
        : bodyHit
          ? 'body'
          : 'closing';
      const matchedKeyword = hookHit || bodyHit || closingHit || '';

      matches.push({
        start: m.index + leadingNl,
        end: m.index + full.length,
        kind,
        timeRange: normalizeTimeRange(rawTime),
        isVietnamese: isVietnameseKeyword(matchedKeyword)
      });

      m = regex.exec(normalized);
    }
  };

  collectMatches(BRACKET_HEADER_REGEX, false);
  if (matches.length < 2) {
    matches.length = 0;
    collectMatches(LINE_PREFIX_HEADER_REGEX, true);
  }

  if (matches.length < 2) {
    return null;
  }

  matches.sort((a, b) => a.start - b.start);

  // If substantial untagged text appears before the first header, fall back to raw text
  // so no content is ever hidden or misplaced.
  const leadingPreamble = cleanSectionContent(
    normalized.slice(0, matches[0].start)
  );
  if (leadingPreamble.length > 0) {
    return null;
  }

  const sections: ParsedScriptSection[] = [];
  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const nextStart =
      i + 1 < matches.length ? matches[i + 1].start : normalized.length;
    const rawSlice = normalized.slice(current.end, nextStart);
    const content = cleanSectionContent(rawSlice);

    if (!content) {
      continue;
    }

    sections.push({
      kind: current.kind,
      label: resolveDisplayLabel(
        current.kind,
        outputLanguage,
        current.isVietnamese
      ),
      timeRange: current.timeRange,
      content
    });
  }

  if (sections.length < 2) {
    return null;
  }

  return sections;
}
