/**
 * Repairs LaTeX commands corrupted by JSON string escaping (e.g. \frac -> \x0Crac,
 * \beta -> \x08eta, \tan -> \tan, \right -> \right, \lim -> invalid escape \l)
 * and strips remaining illegal XML 1.0 control characters before Word export.
 */

const TAB_LATEX_TAILS =
  /^(an|heta|imes|riangle|ext|o\b|op\b|au\b|ilde|frac|iny|hicksim|riangleleft|riangleright|herefore)/;

const CR_LATEX_TAILS =
  /^(ight|ho\b|angle|ceil|floor|ightarrow|ightharpoonup|m\b|eal)/;

const NL_LATEX_TAILS =
  /^(eq\b|eqv\b|abla\b|ot\b|u\b|i\b|mid\b|parallel\b|subset|supset|leq|geq|exists|less|gtr|sim|cong)/;

// Known LaTeX command suffixes that follow \f, \b, \t, \r, \n in raw JSON strings
const RAW_JSON_LATEX_ESCAPE_REGEX =
  /(^|[^\\])\\(?=(?:frac|forall|flat|beta|bar|binom|begin|bot|boxed|big|boldsymbol|tan|theta|times|triangle|text|to\b|top\b|tau\b|tilde|tfrac|therefore|right|rho\b|rangle|rceil|rfloor|rightarrow|Rightarrow|neq\b|nabla\b|not\b|nu\b|ni\b|nmid\b|nparallel|[^"\\/bfnrtu]))/g;

/**
 * Repairs unescaped LaTeX backslashes inside a raw JSON string before JSON.parse().
 * Leaves valid JSON structural escapes (\", \\, \/, \n for line breaks, \uXXXX) intact.
 */
export function repairRawJsonLatexEscapes(rawJson: string): string {
  return rawJson.replace(RAW_JSON_LATEX_ESCAPE_REGEX, '$1\\\\');
}

/**
 * Restores LaTeX commands that were turned into ASCII control characters by JSON.parse()
 * (such as \x0C -> \f in \frac, \x08 -> \b in \beta, \t -> \t in \tan/\theta inside $...$,
 * bare \r -> \r in \right, and \n -> \n in \neq inside $...$).
 */
export function repairCorruptedLatexEscapes(text: string): string {
  if (!text) return text;

  // 1. \x0C (form feed) and \x08 (backspace) never appear legitimately in exam OCR text.
  //    When followed by a letter, they are almost certainly corrupted \f... (\frac) or \b... (\beta, \bar, \begin).
  let fixed = text
    .replace(/\u000C([a-zA-Z]+)/g, '\\f$1')
    .replace(/\u0008([a-zA-Z]+)/g, '\\b$1');

  // 2. Bare \r (not part of \r\n) followed by LaTeX command tail (\right, \rho, \rangle...)
  fixed = fixed.replace(/\r(?!\n)([a-zA-Z]+)/g, (match, tail: string) =>
    CR_LATEX_TAILS.test(tail) ? `\\r${tail}` : match
  );

  // 3. Tab (\t) followed by known LaTeX command tail (\tan, \theta, \times, \triangle, \text...)
  fixed = fixed.replace(/\t([a-zA-Z]+)/g, (match, tail: string) =>
    TAB_LATEX_TAILS.test(tail) ? `\\t${tail}` : match
  );

  // 4. Inside $...$ spans only, recover \n followed by LaTeX command tail (\neq, \nabla, \nu...)
  fixed = fixed.replace(/\$[^$]+\$/g, (mathSpan) =>
    mathSpan.replace(/\n([a-zA-Z]+)/g, (match, tail: string) =>
      NL_LATEX_TAILS.test(tail) ? `\\n${tail}` : match
    )
  );

  // 5. Strip any remaining illegal XML 1.0 control characters (keep \t, \n, \r)
  fixed = fixed.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  return fixed;
}

/**
 * Parses Gemini JSON OCR response safely while preserving LaTeX backslashes.
 */
export function parseOcrJsonResponse<T>(rawJson: string): T | null {
  // First repair unescaped LaTeX backslashes in raw JSON so \frac, \lim, \tan, \beta, \right
  // are never turned into control characters or JSON syntax errors.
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
