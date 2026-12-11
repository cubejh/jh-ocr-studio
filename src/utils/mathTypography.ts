export type ScriptAlign = 'baseline' | 'superscript' | 'subscript';

export interface StyledSegment {
  text: string;
  isCJK: boolean;
  italic: boolean;
  script: ScriptAlign;
}

export interface ScriptChunk {
  text: string;
  script: ScriptAlign;
  insideMathDollar: boolean;
}

/**
 * Standard upright mathematical function names that MUST NOT be italicized.
 * Sorted longest-first so multi-char names match before shorter prefixes.
 */
const UPRIGHT_MATH_FUNCTIONS = [
  'arcsin',
  'arccos',
  'arctan',
  'arccot',
  'arcsec',
  'arccsc',
  'sinh',
  'cosh',
  'tanh',
  'coth',
  'sech',
  'csch',
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'log',
  'ln',
  'lg',
  'exp',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'gcd',
  'lcm',
  'mod',
  'deg',
  'arg',
  'dim',
  'ker',
  'sgn',
  'rank',
  'tr',
  'Pr',
  'Re',
  'Im',
];

const UPRIGHT_FUNC_REGEX = new RegExp(`^(${UPRIGHT_MATH_FUNCTIONS.join('|')})(?![a-zA-Z])`);

// CJK Unified Ideographs, CJK Symbols & Punctuation, Fullwidth Forms, Bopomofo, Compatibility Ideographs
const CJK_CHAR_REGEX = /[\u2E80-\u2EFF\u3000-\u303F\u3100-\u312F\u3200-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/;

// Greek letters (uppercase Α-Ω and lowercase α-ω, plus extended mathematical Greek variants)
const GREEK_CHAR_REGEX = /[\u0370-\u03FF\u1F00-\u1FFF]/;

// Latin letters A-Z and a-z (both uppercase geometric/variable symbols and lowercase variables)
const LATIN_LETTER_REGEX = /[a-zA-Z]/;

// Multiple-choice option label inside halfwidth or fullwidth parentheses: (A), （B）, ( C )
const OPTION_LABEL_REGEX = /^([(\uFF08])(\s*)([A-Z])(\s*)([)\uFF09])/;

function isAsciiLetter(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isDigit(ch: string | undefined): boolean {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

/**
 * Splits a string into chunks outside `$...$` vs inside `$...$`.
 * Only unescaped `$` pairs delimit math spans; handles `$$...$$` as well.
 */
function splitByDollarMath(input: string): Array<{ text: string; insideDollar: boolean }> {
  const result: Array<{ text: string; insideDollar: boolean }> = [];
  let i = 0;
  let plainBuf = '';

  while (i < input.length) {
    if (input[i] === '$' && (i === 0 || input[i - 1] !== '\\')) {
      const isDouble = input[i + 1] === '$';
      const delim = isDouble ? '$$' : '$';
      const searchStart = i + delim.length;
      let closeIdx = -1;

      for (let j = searchStart; j < input.length; j++) {
        if (
          input.startsWith(delim, j) &&
          input[j - 1] !== '\\' &&
          (isDouble || input[j + 1] !== '$')
        ) {
          closeIdx = j;
          break;
        }
      }

      if (closeIdx !== -1) {
        if (plainBuf) {
          result.push({ text: plainBuf, insideDollar: false });
          plainBuf = '';
        }
        const mathSpan = input.slice(i, closeIdx + delim.length);
        result.push({ text: mathSpan, insideDollar: true });
        i = closeIdx + delim.length;
        continue;
      }
    }

    plainBuf += input[i];
    i++;
  }

  if (plainBuf) {
    result.push({ text: plainBuf, insideDollar: false });
  }

  return result;
}

/**
 * Parses outside-`$...$` superscript/subscript syntax into native Word script chunks:
 * 1. Braced syntax: `^{...}` and `_{...}` (supports nested braces cleanly)
 * 2. Single-token shorthand (consistency for outputs like `x^2`, `a_1`, `a_n`, `log_10`, `x_100`):
 *    - Multi-digit integer immediately following `^` or `_`: e.g. `log_10`, `x_100`, `x^12`
 *    - Single character (letter or Greek symbol) immediately following `^` or `_`:
 *      e.g. `x^n`, `a_i`, `e^x`, `x^α` (for `_`, skips snake_case like `my_var` when 2+ letters follow)
 *    - Never treats consecutive fill-in-the-blank underscores (`__`, `____`) as subscripts.
 */
export function parseScriptsOutsideDollar(input: string): ScriptChunk[] {
  const dollarParts = splitByDollarMath(input);
  const chunks: ScriptChunk[] = [];

  for (const part of dollarParts) {
    if (part.insideDollar) {
      chunks.push({
        text: part.text,
        script: 'baseline',
        insideMathDollar: true,
      });
      continue;
    }

    const s = part.text;
    let i = 0;
    let buf = '';

    const flushBuf = () => {
      if (buf) {
        chunks.push({ text: buf, script: 'baseline', insideMathDollar: false });
        buf = '';
      }
    };

    while (i < s.length) {
      const ch = s[i];
      const isCaret = ch === '^';
      const isUnderscore = ch === '_';

      if (isCaret || isUnderscore) {
        // Ignore consecutive underscores (exam blank lines like ______)
        if (
          isUnderscore &&
          ((i > 0 && s[i - 1] === '_') || (i + 1 < s.length && s[i + 1] === '_'))
        ) {
          buf += ch;
          i++;
          continue;
        }

        const scriptType: ScriptAlign = isCaret ? 'superscript' : 'subscript';
        const next = s[i + 1];

        // Case A: Braced ^{...} or _{...}
        if (next === '{') {
          let depth = 1;
          let j = i + 2;
          while (j < s.length && depth > 0) {
            if (s[j] === '{') depth++;
            else if (s[j] === '}') depth--;
            j++;
          }
          if (depth === 0) {
            const inner = s.slice(i + 2, j - 1);
            flushBuf();
            if (inner.length > 0) {
              chunks.push({
                text: inner,
                script: scriptType,
                insideMathDollar: false,
              });
            }
            i = j;
            continue;
          }
        }

        // Case B: Unbraced consecutive digits (e.g. x^2, a_1, log_10, x_100)
        if (isDigit(next)) {
          let j = i + 1;
          while (j < s.length && isDigit(s[j])) {
            j++;
          }
          flushBuf();
          chunks.push({
            text: s.slice(i + 1, j),
            script: scriptType,
            insideMathDollar: false,
          });
          i = j;
          continue;
        }

        // Case C: Single Greek letter (e.g. x^α, a_θ)
        if (next && GREEK_CHAR_REGEX.test(next)) {
          flushBuf();
          chunks.push({
            text: next,
            script: scriptType,
            insideMathDollar: false,
          });
          i += 2;
          continue;
        }

        // Case D: Single Latin letter (e.g. x^n, a_i, a_k, e^x)
        // For `_`, avoid breaking snake_case identifiers like `test_case` (where 2+ ASCII letters follow `_`)
        if (isAsciiLetter(next)) {
          const afterNext = s[i + 2];
          if (isCaret || !isAsciiLetter(afterNext)) {
            flushBuf();
            chunks.push({
              text: next,
              script: scriptType,
              insideMathDollar: false,
            });
            i += 2;
            continue;
          }
        }
      }

      buf += ch;
      i++;
    }

    flushBuf();
  }

  return chunks;
}

function segmentPlainMathRuns(input: string, script: ScriptAlign): StyledSegment[] {
  const rawSegments: StyledSegment[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    // 1. LaTeX command like \frac, \sqrt, \overline, \alpha -> upright Times New Roman
    if (ch === '\\' && i + 1 < len && isAsciiLetter(input[i + 1])) {
      let j = i + 1;
      while (j < len && isAsciiLetter(input[j])) {
        j++;
      }
      rawSegments.push({
        text: input.slice(i, j),
        isCJK: false,
        italic: false,
        script,
      });
      i = j;
      continue;
    }

    // 2. Multiple-choice option label like (A), (B), （A） -> keep letter upright
    //    Exclude function-argument patterns like P(A) or cos(A) where an ASCII letter precedes `(`.
    const prevChar = i > 0 ? input[i - 1] : undefined;
    if ((ch === '(' || ch === '\uFF08') && !isAsciiLetter(prevChar)) {
      const optMatch = OPTION_LABEL_REGEX.exec(input.slice(i));
      if (optMatch) {
        const [fullMatch, openParen, leadSpace, optLetter, trailSpace, closeParen] = optMatch;
        rawSegments.push({
          text: openParen,
          isCJK: openParen === '\uFF08',
          italic: false,
          script,
        });
        if (leadSpace) {
          rawSegments.push({ text: leadSpace, isCJK: false, italic: false, script });
        }
        rawSegments.push({
          text: optLetter,
          isCJK: false,
          italic: false,
          script,
        });
        if (trailSpace) {
          rawSegments.push({ text: trailSpace, isCJK: false, italic: false, script });
        }
        rawSegments.push({
          text: closeParen,
          isCJK: closeParen === '\uFF09',
          italic: false,
          script,
        });
        i += fullMatch.length;
        continue;
      }
    }

    // 3. Upright math function names (sin, cos, tan, log, ln, etc.)
    if (!isAsciiLetter(prevChar)) {
      const rest = input.slice(i);
      const funcMatch = UPRIGHT_FUNC_REGEX.exec(rest);
      if (funcMatch) {
        const fnName = funcMatch[1];
        rawSegments.push({
          text: fnName,
          isCJK: false,
          italic: false,
          script,
        });
        i += fnName.length;
        continue;
      }
    }

    // 4. CJK character -> 標楷體, upright
    if (CJK_CHAR_REGEX.test(ch)) {
      rawSegments.push({
        text: ch,
        isCJK: true,
        italic: false,
        script,
      });
      i++;
      continue;
    }

    // 5. Greek letter (uppercase or lowercase) -> Times New Roman, italic
    if (GREEK_CHAR_REGEX.test(ch)) {
      rawSegments.push({
        text: ch,
        isCJK: false,
        italic: true,
        script,
      });
      i++;
      continue;
    }

    // 6. Latin letter (uppercase A-Z & lowercase a-z) -> Times New Roman, italic
    if (LATIN_LETTER_REGEX.test(ch)) {
      rawSegments.push({
        text: ch,
        isCJK: false,
        italic: true,
        script,
      });
      i++;
      continue;
    }

    // 7. Everything else (digits, spaces, operators, punctuation, geometric symbols) -> upright
    rawSegments.push({
      text: ch,
      isCJK: false,
      italic: false,
      script,
    });
    i++;
  }

  return rawSegments;
}

/**
 * Segments input text into runs with exact font script, italic, and native Word super/subscript metadata.
 */
export function segmentMathText(
  input: string,
  options?: { convertScripts?: boolean }
): StyledSegment[] {
  const convertScripts = options?.convertScripts ?? false;
  const rawSegments: StyledSegment[] = [];

  if (convertScripts) {
    const scriptChunks = parseScriptsOutsideDollar(input);
    for (const chunk of scriptChunks) {
      rawSegments.push(...segmentPlainMathRuns(chunk.text, chunk.script));
    }
  } else {
    rawSegments.push(...segmentPlainMathRuns(input, 'baseline'));
  }

  // Merge adjacent segments with identical (isCJK, italic, script)
  const merged: StyledSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.isCJK === seg.isCJK &&
      prev.italic === seg.italic &&
      prev.script === seg.script
    ) {
      prev.text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  return merged;
}
