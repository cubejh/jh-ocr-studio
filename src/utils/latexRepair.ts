/**
 * Preserves exact LaTeX backslash counts across JSON and plain-text OCR responses:
 * - Single-backslash LaTeX commands (\frac, \lim, \sqrt, \alpha, \tan, \beta, \right, \neq) stay single `\`.
 * - Genuine double-backslash LaTeX line breaks (\\ in cases/matrix/aligned) stay double `\\`.
 * - Recovers LaTeX commands corrupted into control characters (\x0C, \x08, \t, \r) by bad JSON escaping.
 * - Normalizes over-escaped `\\frac` / `\\lim` (exact 2 backslashes before a known LaTeX command) back to `\frac` / `\lim`,
 *   without touching `\\ `, `\\\n`, `\\[4pt]`, `\\x`, or 3-backslash `\\\frac`.
 */

const TAB_LATEX_TAILS =
  /^(an|heta|imes|riangle|ext|o\b|op\b|au\b|ilde|frac|iny|hicksim|riangleleft|riangleright|herefore)/;

const CR_LATEX_TAILS =
  /^(ight|ho\b|angle|ceil|floor|ightarrow|ightharpoonup|m\b|eal)/;

const NL_LATEX_TAILS =
  /^(eq\b|eqv\b|abla\b|ot\b|u\b|i\b|mid\b|parallel\b|subset|supset|leq|geq|exists|less|gtr|sim|cong)/;

// Known LaTeX command names (2+ letters) that take a single leading backslash.
// Using an explicit allowlist guarantees we NEVER collapse a genuine `\\` line break
// followed by a variable (e.g. `\begin{cases} y=1 \\x=2 \end{cases}`) or spacing `\\ `.
const KNOWN_LATEX_COMMANDS = [
  'frac', 'dfrac', 'tfrac', 'cfrac', 'sqrt', 'overline', 'underline', 'overrightarrow',
  'overleftarrow', 'overbrace', 'underbrace', 'vec', 'hat', 'bar', 'tilde', 'dot', 'ddot',
  'lim', 'limsup', 'liminf', 'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp',
  'max', 'min', 'sup', 'inf', 'det', 'gcd', 'lcm', 'mod', 'bmod', 'pmod', 'deg', 'arg', 'dim',
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta',
  'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'varpi', 'rho', 'varrho',
  'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega',
  'times', 'div', 'pm', 'mp', 'cdot', 'cdots', 'ldots', 'vdots', 'ddots', 'ast', 'star', 'circ',
  'leq', 'le', 'geq', 'ge', 'neq', 'ne', 'approx', 'equiv', 'sim', 'simeq', 'cong', 'propto',
  'angle', 'measuredangle', 'triangle', 'perp', 'parallel', 'therefore', 'because',
  'Rightarrow', 'Leftarrow', 'Leftrightarrow', 'rightarrow', 'leftarrow', 'leftrightarrow',
  'mapsto', 'to', 'implies', 'iff', 'infty', 'partial', 'nabla', 'forall', 'exists', 'nexists',
  'in', 'notin', 'ni', 'subset', 'subseteq', 'supset', 'supseteq', 'cup', 'cap', 'setminus',
  'emptyset', 'varnothing', 'not', 'mid', 'nmid', 'nparallel',
  'sum', 'prod', 'int', 'iint', 'iiint', 'oint', 'binom', 'dbinom', 'tbinom', 'choose',
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'langle', 'rangle', 'lfloor', 'rfloor',
  'lceil', 'rceil', 'lvert', 'rvert', 'lVert', 'rVert',
  'begin', 'end', 'text', 'textbf', 'textit', 'textrm', 'mathrm', 'mathbf', 'mathit',
  'mathbb', 'mathcal', 'mathfrak', 'boldsymbol', 'bm', 'boxed', 'color', 'phantom',
  'quad', 'qquad', 'hspace', 'vspace', 'displaystyle', 'textstyle', 'scriptstyle',
  'flat', 'sharp', 'natural', 'bot', 'top', 'prime', 'Re', 'Im', 'Pr', 'ell',
];

const OVER_ESCAPED_LATEX_REGEX = new RegExp(
  `(?<!\\\\)\\\\\\\\(?=(?:${KNOWN_LATEX_COMMANDS.join('|')})(?![a-zA-Z]))`,
  'g'
);

const RAW_JSON_CONTROL_LATEX_TAILS =
  /^(?:frac|forall|flat|beta|bar|binom|begin|bot|boxed|big|boldsymbol|tan|theta|times|triangle|text|to\b|top\b|tau\b|tilde|tfrac|therefore|right|rho\b|rangle|rceil|rfloor|rightarrow|Rightarrow|neq\b|nabla\b|not\b|nu\b|ni\b|nmid\b|nparallel)/;

/**
 * Character-by-character JSON string scanner that escapes ONLY single unescaped
 * LaTeX backslashes (e.g. `\lim`, `\sqrt`, `\frac`) inside JSON string literals,
 * while leaving already-escaped `\\` sequences completely untouched.
 */
export function repairRawJsonLatexEscapes(rawJson: string): string {
  let out = '';
  let inString = false;
  let i = 0;

  while (i < rawJson.length) {
    const ch = rawJson[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = false;
      out += ch;
      i++;
      continue;
    }

    if (ch === '\\') {
      // Count consecutive backslashes accurately so even/odd escaping is never misread
      let bsCount = 0;
      while (i + bsCount < rawJson.length && rawJson[i + bsCount] === '\\') {
        bsCount++;
      }
      const nextIdx = i + bsCount;
      const nextChar = rawJson[nextIdx] ?? '';

      if (bsCount % 2 === 0) {
        // Even number of backslashes: every backslash is already paired/valid in JSON
        out += rawJson.slice(i, nextIdx);
        i = nextIdx;
        continue;
      }

      // Odd number of backslashes: the trailing single `\` escapes `nextChar`
      const prefixPairs = rawJson.slice(i, nextIdx - 1);
      const isValidJsonEscapeChar =
        nextChar === '"' ||
        nextChar === '/' ||
        nextChar === 'u' ||
        nextChar === 'b' ||
        nextChar === 'f' ||
        nextChar === 'n' ||
        nextChar === 'r' ||
        nextChar === 't';

      if (!isValidJsonEscapeChar) {
        // e.g. `\lim`, `\sqrt`, `\alpha`, `\overline` -> invalid JSON escape, make it `\\`
        out += prefixPairs + '\\\\';
        i = nextIdx;
        continue;
      }

      if (
        (nextChar === 'f' ||
          nextChar === 'b' ||
          nextChar === 't' ||
          nextChar === 'r' ||
          nextChar === 'n') &&
        RAW_JSON_CONTROL_LATEX_TAILS.test(rawJson.slice(nextIdx, nextIdx + 16))
      ) {
        // Single `\f` in `\frac`, `\b` in `\beta`, `\t` in `\tan`, `\r` in `\right`, `\n` in `\neq`
        out += prefixPairs + '\\\\';
        i = nextIdx;
        continue;
      }

      // Legitimate JSON escape (`\"`, `\n`, `\t`, `\uXXXX`, etc.)
      out += prefixPairs + '\\' + nextChar;
      i = nextIdx + 1;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Restores LaTeX commands corrupted into ASCII control characters AND collapses
 * over-escaped `\\frac` / `\\lim` back to single `\frac` / `\lim`, while preserving
 * genuine double-backslash line breaks `\\` (e.g. inside cases/matrix).
 */
export function repairCorruptedLatexEscapes(text: string): string {
  if (!text) return text;

  // 1. Recover control chars \x0C (\f) and \x08 (\b) before letters
  let fixed = text
    .replace(/\u000C([a-zA-Z]+)/g, '\\f$1')
    .replace(/\u0008([a-zA-Z]+)/g, '\\b$1');

  // 2. Recover bare \r (not \r\n) followed by LaTeX command tail (\right, \rho...)
  fixed = fixed.replace(/\r(?!\n)([a-zA-Z]+)/g, (match, tail: string) =>
    CR_LATEX_TAILS.test(tail) ? `\\r${tail}` : match
  );

  // 3. Recover \t followed by known LaTeX command tail (\tan, \theta, \times...)
  fixed = fixed.replace(/\t([a-zA-Z]+)/g, (match, tail: string) =>
    TAB_LATEX_TAILS.test(tail) ? `\\t${tail}` : match
  );

  // 4. Inside $...$ spans only, recover \n followed by LaTeX command tail (\neq, \nabla...)
  fixed = fixed.replace(/\$[^$]+\$/g, (mathSpan) =>
    mathSpan.replace(/\n([a-zA-Z]+)/g, (match, tail: string) =>
      NL_LATEX_TAILS.test(tail) ? `\\n${tail}` : match
    )
  );

  // 5. Collapse over-escaped exact 2 backslashes before known LaTeX commands (`\\frac` -> `\frac`)
  //    Never touches `\\ `, `\\\n`, `\\[4pt]`, `\\x`, or 3-backslash `\\\frac`.
  fixed = fixed.replace(OVER_ESCAPED_LATEX_REGEX, '\\');

  // 6. Strip any remaining illegal XML 1.0 control characters (keep \t, \n, \r)
  fixed = fixed.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  return fixed;
}

/**
 * Parses Gemini JSON OCR response safely while preserving exact LaTeX backslashes.
 */
export function parseOcrJsonResponse<T>(rawJson: string): T | null {
  const repaired = repairRawJsonLatexEscapes(rawJson);
  try {
    return JSON.parse(repaired) as T;
  } catch {
    try {
      return JSON.parse(rawJson) as T;
    } catch {
      return null;
    }
  }
}
