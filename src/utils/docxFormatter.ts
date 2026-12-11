import JSZip from 'jszip';
import {
  parseScriptsOutsideDollar,
  ScriptAlign,
  segmentMathText,
} from './mathTypography';

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export type TriStateToggle = 'keep' | 'on' | 'off';

export interface FindReplaceRule {
  id: string;
  enabled: boolean;
  findText: string;
  replaceText: string;
  keepOriginalText: boolean;
  caseSensitive: boolean;
  useRegex: boolean;
  fontFamily: string; // '' means unchanged; otherwise sets ascii/hAnsi/cs/eastAsia
  fontSizePt: number | null; // null means unchanged
  fontColor: string; // '' means unchanged, otherwise #RRGGBB
  bold: TriStateToggle;
  italic: TriStateToggle;
}

export interface DocxFormatConfig {
  applyFonts: boolean; // 標楷體 + Times New Roman
  applyFontSize: boolean;
  fontSizePt: number;
  applyFontColor: boolean;
  fontColor: string; // #FF0000
  applyItalicMath: boolean;
  convertScripts: boolean; // Convert outside-$...$ ^{}, _{}, ^2, _1 to Word native sup/sub
  findReplaceRules: FindReplaceRule[];
}

export interface DocxFormatResult {
  blob: Blob;
  runsProcessed: number;
  replacementsCount: number;
  scriptsConvertedCount: number;
  xmlFilesProcessed: number;
}

interface StyleOverride {
  fontFamily?: string;
  fontSizePt?: number;
  fontColor?: string;
  bold?: boolean;
  italic?: boolean;
  script?: ScriptAlign;
}

interface StyledCharToken {
  ch: string;
  baseRPr: Element | null;
  isCJKFont: boolean;
  baseItalic?: boolean;
  script: ScriptAlign;
  override: StyleOverride;
}

function isInsideMathElement(node: Element): boolean {
  let curr: Node | null = node.parentNode;
  while (curr && curr.nodeType === Node.ELEMENT_NODE) {
    const el = curr as Element;
    if (el.localName === 'oMath' || el.localName === 'oMathPara' || el.prefix === 'm') {
      return true;
    }
    curr = curr.parentNode;
  }
  return false;
}

function findDirectChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === Node.ELEMENT_NODE && (child as Element).localName === localName) {
      return child as Element;
    }
  }
  return null;
}

function isPureTextRun(el: Element): boolean {
  if (el.localName !== 'r') return false;
  let hasText = false;
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const childEl = child as Element;
    if (childEl.localName === 't') {
      hasText = true;
    } else if (childEl.localName !== 'rPr') {
      return false;
    }
  }
  return hasText;
}

function extractRunText(runEl: Element): string {
  let out = '';
  for (let i = 0; i < runEl.childNodes.length; i++) {
    const child = runEl.childNodes[i];
    if (child.nodeType === Node.ELEMENT_NODE && (child as Element).localName === 't') {
      out += child.textContent || '';
    }
  }
  return out;
}

function setFontAttrs(rFonts: Element, asciiFont: string, eastAsiaFont: string) {
  rFonts.setAttributeNS(WORD_NS, 'w:ascii', asciiFont);
  rFonts.setAttributeNS(WORD_NS, 'w:hAnsi', asciiFont);
  rFonts.setAttributeNS(WORD_NS, 'w:cs', asciiFont);
  rFonts.setAttributeNS(WORD_NS, 'w:eastAsia', eastAsiaFont);
  rFonts.removeAttributeNS(WORD_NS, 'asciiTheme');
  rFonts.removeAttributeNS(WORD_NS, 'hAnsiTheme');
  rFonts.removeAttributeNS(WORD_NS, 'eastAsiaTheme');
  rFonts.removeAttributeNS(WORD_NS, 'cstheme');
}

function setSizeAttrs(xmlDoc: Document, rPr: Element, fontSizePt: number) {
  const halfPts = String(Math.round(fontSizePt * 2));
  let sz = findDirectChild(rPr, 'sz');
  if (!sz) {
    sz = xmlDoc.createElementNS(WORD_NS, 'w:sz');
    rPr.appendChild(sz);
  }
  sz.setAttributeNS(WORD_NS, 'w:val', halfPts);

  let szCs = findDirectChild(rPr, 'szCs');
  if (!szCs) {
    szCs = xmlDoc.createElementNS(WORD_NS, 'w:szCs');
    rPr.appendChild(szCs);
  }
  szCs.setAttributeNS(WORD_NS, 'w:val', halfPts);
}

function setColorAttr(xmlDoc: Document, rPr: Element, hexColor: string) {
  const hex = hexColor.replace('#', '').toUpperCase();
  let color = findDirectChild(rPr, 'color');
  if (!color) {
    color = xmlDoc.createElementNS(WORD_NS, 'w:color');
    rPr.appendChild(color);
  }
  color.setAttributeNS(WORD_NS, 'w:val', hex);
  color.removeAttributeNS(WORD_NS, 'themeColor');
}

function setBoolProp(
  xmlDoc: Document,
  rPr: Element,
  tagName: 'i' | 'b',
  csTagName: 'iCs' | 'bCs',
  val: boolean
) {
  let el = findDirectChild(rPr, tagName);
  if (!el) {
    el = xmlDoc.createElementNS(WORD_NS, `w:${tagName}`);
    rPr.appendChild(el);
  }
  el.setAttributeNS(WORD_NS, 'w:val', val ? '1' : '0');

  let csEl = findDirectChild(rPr, csTagName);
  if (!csEl) {
    csEl = xmlDoc.createElementNS(WORD_NS, `w:${csTagName}`);
    rPr.appendChild(csEl);
  }
  csEl.setAttributeNS(WORD_NS, 'w:val', val ? '1' : '0');
}

function setVertAlign(xmlDoc: Document, rPr: Element, script: ScriptAlign) {
  if (script === 'baseline') return;
  let va = findDirectChild(rPr, 'vertAlign');
  if (!va) {
    va = xmlDoc.createElementNS(WORD_NS, 'w:vertAlign');
    rPr.appendChild(va);
  }
  va.setAttributeNS(WORD_NS, 'w:val', script);
}

function buildRunKey(token: StyledCharToken): string {
  const o = token.override;
  const rPrXml = token.baseRPr ? new XMLSerializer().serializeToString(token.baseRPr) : '';
  return [
    rPrXml,
    token.isCJKFont ? '1' : '0',
    token.baseItalic === undefined ? 'u' : token.baseItalic ? '1' : '0',
    token.script,
    o.fontFamily || '',
    o.fontSizePt ?? '',
    o.fontColor || '',
    o.bold === undefined ? 'u' : o.bold ? '1' : '0',
    o.italic === undefined ? 'u' : o.italic ? '1' : '0',
  ].join('|');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function applySearchAndReplaceRules(
  tokens: StyledCharToken[],
  rules: FindReplaceRule[]
): { tokens: StyledCharToken[]; replacements: number } {
  let current = tokens;
  let totalReplacements = 0;

  for (const rule of rules) {
    if (!rule.enabled || !rule.findText) continue;

    let regex: RegExp;
    try {
      const pattern = rule.useRegex ? rule.findText : escapeRegExp(rule.findText);
      const flags = rule.caseSensitive ? 'g' : 'gi';
      regex = new RegExp(pattern, flags);
    } catch {
      continue;
    }

    const fullText = current.map((t) => t.ch).join('');
    if (!fullText) continue;

    const matches: Array<{ start: number; end: number; matched: string; replacement: string }> = [];
    let m: RegExpExecArray | null;
    while ((m = regex.exec(fullText)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      const matchedStr = m[0];
      let replacedStr = matchedStr;
      if (!rule.keepOriginalText) {
        if (rule.useRegex) {
          replacedStr = matchedStr.replace(
            new RegExp(rule.findText, rule.caseSensitive ? '' : 'i'),
            rule.replaceText
          );
        } else {
          replacedStr = rule.replaceText;
        }
      }
      matches.push({
        start: m.index,
        end: m.index + matchedStr.length,
        matched: matchedStr,
        replacement: replacedStr,
      });
    }

    if (matches.length === 0) continue;

    const nextTokens: StyledCharToken[] = [];
    let cursor = 0;

    for (const match of matches) {
      while (cursor < match.start) {
        nextTokens.push(current[cursor]);
        cursor++;
      }

      const templateToken = current[match.start] || current[0];
      const ruleOverride: StyleOverride = {
        ...templateToken.override,
      };
      if (rule.fontFamily.trim()) {
        ruleOverride.fontFamily = rule.fontFamily.trim();
      }
      if (rule.fontSizePt !== null && rule.fontSizePt >= 6 && rule.fontSizePt <= 72) {
        ruleOverride.fontSizePt = rule.fontSizePt;
      }
      if (rule.fontColor && /^#[0-9A-Fa-f]{6}$/.test(rule.fontColor)) {
        ruleOverride.fontColor = rule.fontColor.toUpperCase();
      }
      if (rule.bold === 'on') ruleOverride.bold = true;
      else if (rule.bold === 'off') ruleOverride.bold = false;

      if (rule.italic === 'on') ruleOverride.italic = true;
      else if (rule.italic === 'off') ruleOverride.italic = false;

      for (let i = 0; i < match.replacement.length; i++) {
        const srcIdx = Math.min(match.start + i, match.end - 1);
        const srcTok = current[srcIdx] || templateToken;
        nextTokens.push({
          ch: match.replacement[i],
          baseRPr: srcTok.baseRPr,
          isCJKFont: srcTok.isCJKFont,
          baseItalic: srcTok.baseItalic,
          script: srcTok.script,
          override: { ...ruleOverride },
        });
      }

      cursor = match.end;
      totalReplacements++;
    }

    while (cursor < current.length) {
      nextTokens.push(current[cursor]);
      cursor++;
    }

    current = nextTokens;
  }

  return { tokens: current, replacements: totalReplacements };
}

function processRunGroup(
  xmlDoc: Document,
  runGroup: Element[],
  config: DocxFormatConfig
): { runsProcessed: number; replacements: number; scriptsConverted: number } {
  const parent = runGroup[0]?.parentNode;
  if (!parent) return { runsProcessed: 0, replacements: 0, scriptsConverted: 0 };

  // Build initial character-to-rPr mapping across contiguous runs
  const charRPrList: Array<{ ch: string; rPr: Element | null }> = [];
  for (const runEl of runGroup) {
    const rPr = findDirectChild(runEl, 'rPr');
    const txt = extractRunText(runEl);
    for (let i = 0; i < txt.length; i++) {
      charRPrList.push({ ch: txt[i], rPr });
    }
  }

  if (charRPrList.length === 0) {
    return { runsProcessed: 0, replacements: 0, scriptsConverted: 0 };
  }

  const combinedText = charRPrList.map((c) => c.ch).join('');

  // Step 1: Parse scripts outside $...$ (if enabled) and build per-char StyledCharTokens
  let tokens: StyledCharToken[] = [];
  let scriptsConverted = 0;

  if (config.convertScripts) {
    const scriptChunks = parseScriptsOutsideDollar(combinedText);
    // Approximate source rPr mapping using first available rPr or proportional index
    const fallbackRPr = charRPrList[0]?.rPr ?? null;
    let srcPointer = 0;

    for (const chunk of scriptChunks) {
      if (chunk.script !== 'baseline') {
        scriptsConverted++;
      }
      const segs = segmentMathText(chunk.text, { convertScripts: false });
      for (const seg of segs) {
        for (let i = 0; i < seg.text.length; i++) {
          const ch = seg.text[i];
          // Advance pointer to matching char if found nearby to preserve local bold/rPr
          let matchedRPr = fallbackRPr;
          for (let look = srcPointer; look < Math.min(charRPrList.length, srcPointer + 6); look++) {
            if (charRPrList[look].ch === ch) {
              matchedRPr = charRPrList[look].rPr;
              srcPointer = look + 1;
              break;
            }
          }
          tokens.push({
            ch,
            baseRPr: matchedRPr,
            isCJKFont: seg.isCJK,
            baseItalic: config.applyItalicMath ? seg.italic : undefined,
            script: chunk.script,
            override: {},
          });
        }
      }
    }
  } else {
    const segs = segmentMathText(combinedText, { convertScripts: false });
    let idx = 0;
    for (const seg of segs) {
      for (let i = 0; i < seg.text.length; i++) {
        const src = charRPrList[idx] || charRPrList[charRPrList.length - 1];
        tokens.push({
          ch: seg.text[i],
          baseRPr: src?.rPr ?? null,
          isCJKFont: seg.isCJK,
          baseItalic: config.applyItalicMath ? seg.italic : undefined,
          script: 'baseline',
          override: {},
        });
        idx++;
      }
    }
  }

  // Step 2: Apply Advanced Search & Replace rules (text + font/style overrides)
  const activeRules = (config.findReplaceRules || []).filter(
    (r) => r.enabled && r.findText.length > 0
  );
  let replacements = 0;
  if (activeRules.length > 0) {
    const replaced = applySearchAndReplaceRules(tokens, activeRules);
    tokens = replaced.tokens;
    replacements = replaced.replacements;
  }

  // Step 3: Coalesce adjacent characters with identical styling into clean <w:r> elements
  const anchorNode = runGroup[0];
  let groupStart = 0;

  while (groupStart < tokens.length) {
    const firstTok = tokens[groupStart];
    const key = buildRunKey(firstTok);
    let groupEnd = groupStart + 1;
    let textChunk = firstTok.ch;

    while (groupEnd < tokens.length && buildRunKey(tokens[groupEnd]) === key) {
      textChunk += tokens[groupEnd].ch;
      groupEnd++;
    }

    const newRun = xmlDoc.createElementNS(WORD_NS, 'w:r');
    const rPr = firstTok.baseRPr
      ? (firstTok.baseRPr.cloneNode(true) as Element)
      : xmlDoc.createElementNS(WORD_NS, 'w:rPr');
    newRun.appendChild(rPr);

    // Apply base fonts or override font
    const override = firstTok.override;
    if (override.fontFamily) {
      let rFonts = findDirectChild(rPr, 'rFonts');
      if (!rFonts) {
        rFonts = xmlDoc.createElementNS(WORD_NS, 'w:rFonts');
        rPr.insertBefore(rFonts, rPr.firstChild);
      }
      setFontAttrs(rFonts, override.fontFamily, override.fontFamily);
    } else if (config.applyFonts) {
      let rFonts = findDirectChild(rPr, 'rFonts');
      if (!rFonts) {
        rFonts = xmlDoc.createElementNS(WORD_NS, 'w:rFonts');
        rPr.insertBefore(rFonts, rPr.firstChild);
      }
      setFontAttrs(rFonts, 'Times New Roman', '標楷體');
    }

    // Apply size
    if (override.fontSizePt !== undefined) {
      setSizeAttrs(xmlDoc, rPr, override.fontSizePt);
    } else if (config.applyFontSize) {
      setSizeAttrs(xmlDoc, rPr, config.fontSizePt);
    }

    // Apply color
    if (override.fontColor) {
      setColorAttr(xmlDoc, rPr, override.fontColor);
    } else if (config.applyFontColor) {
      setColorAttr(xmlDoc, rPr, config.fontColor);
    }

    // Apply bold override
    if (override.bold !== undefined) {
      setBoolProp(xmlDoc, rPr, 'b', 'bCs', override.bold);
    }

    // Apply italic (override wins over math-italic rule)
    if (override.italic !== undefined) {
      setBoolProp(xmlDoc, rPr, 'i', 'iCs', override.italic);
    } else if (firstTok.baseItalic !== undefined) {
      setBoolProp(xmlDoc, rPr, 'i', 'iCs', firstTok.baseItalic);
    }

    // Apply native Word superscript / subscript
    if (firstTok.script !== 'baseline') {
      setVertAlign(xmlDoc, rPr, firstTok.script);
    }

    const newT = xmlDoc.createElementNS(WORD_NS, 'w:t');
    newT.setAttributeNS(XML_NS, 'xml:space', 'preserve');
    newT.textContent = textChunk;
    newRun.appendChild(newT);

    parent.insertBefore(newRun, anchorNode);
    groupStart = groupEnd;
  }

  for (const oldRun of runGroup) {
    parent.removeChild(oldRun);
  }

  return {
    runsProcessed: runGroup.length,
    replacements,
    scriptsConverted,
  };
}

function processWordXml(
  xmlText: string,
  config: DocxFormatConfig
): { xml: string; runsProcessed: number; replacements: number; scriptsConverted: number } {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) {
    return { xml: xmlText, runsProcessed: 0, replacements: 0, scriptsConverted: 0 };
  }

  let runsProcessed = 0;
  let replacements = 0;
  let scriptsConverted = 0;

  // Walk every container (<w:p>, <w:hyperlink>, etc.) that directly contains <w:r> children
  const paragraphs = Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, 'p'));

  for (const pEl of paragraphs) {
    if (isInsideMathElement(pEl)) continue;

    // Collect direct children and group contiguous pure-text <w:r> runs
    const children = Array.from(pEl.childNodes);
    let currentGroup: Element[] = [];

    const flushGroup = () => {
      if (currentGroup.length === 0) return;
      const stats = processRunGroup(xmlDoc, currentGroup, config);
      runsProcessed += stats.runsProcessed;
      replacements += stats.replacements;
      scriptsConverted += stats.scriptsConverted;
      currentGroup = [];
    };

    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE && isPureTextRun(child as Element)) {
        currentGroup.push(child as Element);
      } else {
        flushGroup();
        // Also handle runs inside non-math wrappers like <w:hyperlink> or <w:sdtContent>
        if (child.nodeType === Node.ELEMENT_NODE) {
          const childEl = child as Element;
          if (childEl.localName === 'hyperlink') {
            const subChildren = Array.from(childEl.childNodes).filter(
              (n) => n.nodeType === Node.ELEMENT_NODE && isPureTextRun(n as Element)
            ) as Element[];
            if (subChildren.length > 0) {
              const stats = processRunGroup(xmlDoc, subChildren, config);
              runsProcessed += stats.runsProcessed;
              replacements += stats.replacements;
              scriptsConverted += stats.scriptsConverted;
            }
          }
        }
      }
    }
    flushGroup();
  }

  const serializer = new XMLSerializer();
  return {
    xml: serializer.serializeToString(xmlDoc),
    runsProcessed,
    replacements,
    scriptsConverted,
  };
}

function processStylesXml(xmlText: string, config: DocxFormatConfig): string {
  if (!config.applyFonts) return xmlText;
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) return xmlText;

  const rFontsList = Array.from(xmlDoc.getElementsByTagNameNS(WORD_NS, 'rFonts'));
  for (const rFonts of rFontsList) {
    setFontAttrs(rFonts, 'Times New Roman', '標楷體');
  }

  const serializer = new XMLSerializer();
  return serializer.serializeToString(xmlDoc);
}

export async function reformatExistingDocx(
  file: File,
  config: DocxFormatConfig
): Promise<DocxFormatResult> {
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  let totalRuns = 0;
  let totalReplacements = 0;
  let totalScriptsConverted = 0;
  let xmlFilesProcessed = 0;

  const targetPaths = Object.keys(zip.files).filter((filePath) => {
    return (
      filePath === 'word/document.xml' ||
      /^word\/header\d*\.xml$/.test(filePath) ||
      /^word\/footer\d*\.xml$/.test(filePath) ||
      filePath === 'word/footnotes.xml' ||
      filePath === 'word/endnotes.xml'
    );
  });

  for (const xmlPath of targetPaths) {
    const zipEntry = zip.file(xmlPath);
    if (!zipEntry) continue;
    const xmlStr = await zipEntry.async('string');
    const res = processWordXml(xmlStr, config);
    zip.file(xmlPath, res.xml);
    totalRuns += res.runsProcessed;
    totalReplacements += res.replacements;
    totalScriptsConverted += res.scriptsConverted;
    xmlFilesProcessed++;
  }

  const stylesEntry = zip.file('word/styles.xml');
  if (stylesEntry && config.applyFonts) {
    const stylesXml = await stylesEntry.async('string');
    zip.file('word/styles.xml', processStylesXml(stylesXml, config));
    xmlFilesProcessed++;
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  return {
    blob,
    runsProcessed: totalRuns,
    replacementsCount: totalReplacements,
    scriptsConvertedCount: totalScriptsConverted,
    xmlFilesProcessed,
  };
}
