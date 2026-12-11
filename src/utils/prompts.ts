import { OcrPromptFlags } from '../types';

export const BASE_OCR_PROMPT = `你是一位專精於台灣國高中與大學數學考卷、講義及詳解的高精度 OCR 文字擷取工具。請將提供的檔案或圖片內容完整轉換為「純文字」，並嚴格遵守下列每一項規範：

【基本輸出規則】
1. 完整保留原始文字、題號、選項 (A)(B)(C)(D) 或 (1)(2)(3)(4) 與標點符號，不可自行改寫、摘要或省略任何條件。
2. 自動忽略每頁最上方頁首與最下方頁碼（例如「第 1 頁」、「- 3 -」等無關考試內容之頁次）。
3. 嚴禁使用任何 Markdown 語法（不可輸出 **粗體**、# 標題、\`\`\` 程式碼區塊或項目符號 *），輸出必須是乾淨的純文字。
4. 題目與題目之間保留一行空行，排版整齊易讀。

【數學式與 LaTeX 最小化規則】
5. 僅在遇到複雜數學結構時，才使用標準 LaTeX 語法並以 $...$ 包住，例如：
   - 分數：$\\frac{a}{b}$
   - 根號：$\\sqrt{3}$、$\\sqrt{\\frac{a}{3}}$、$\\sqrt[3]{x}$
   - 線段與向量：$\\overline{AB}$、$\\overrightarrow{AB}$、$\\vec{a}$
   - 矩陣、增廣矩陣、行列式、聯立方程式（cases）、定積分、極限、求和符號等。
6. 請「極力最小化 $...$ 的包覆範圍」，能放外面就放外面：
   6(a) 一般英文字母、未知數與簡單上標／下標「不需要」加 $...$，請直接書寫，並嚴格遵守上下標一致性格式（方便後續自動轉成 Word 上下標）：
        - 單一字元的上標或下標可直接書寫或以大括號包覆：x^2、b^4、a_1、a_n（或 x^{2}、a_{1}）
        - 超過一個字元的上標或下標「必須」使用大括號 ^{...} 或 _{...} 包覆：x^{10}、x^{-2}、2^{n+1}、a_{100}、log_{10}
        （若上下標位於分數、根號或矩陣內部，則依正常 LaTeX 語法寫在 $...$ 內。）
   6(b) 常見三角函數、對數函數與數學函數名稱「不需要」加 $...$，請直接書寫：
        sin, cos, tan, cot, sec, csc, log, log_{10}, ln, lim, max, min
   6(c) 關係運算子與邏輯箭頭盡量保留在 $...$ 外部，以縮短 LaTeX 片段：
        = , > , < , ≥ , ≤ , ≠ , ⇒ , ⇔

【符號使用規則】
7(a) 位於 $...$ 內部時，一律使用標準 LaTeX 指令：\\alpha, \\beta, \\theta, \\pi, \\times, \\angle, \\triangle, \\overline{AB}。
7(b) 位於 $...$ 外部時，一律直接使用 Unicode 符號字元：α, β, θ, π, ×, ÷, ±, △, ∠, ⊥, ∥, ∴, ∵, ≥, ≤, ≠, ⇒, °。

【標準輸出範例】
範例 (a)：x^3-2x^2+3x-2$\\sqrt{\\frac{a}{3}}$
範例 (b)：∴ △ABC面積 - △PQR面積為 -$\\frac{a}{b}$ ≥ -3 ⇒ 成立
範例 (c)：$\\overline{AB}$ > a > $\\overline{AC}$ > b
範例 (d)：log_{10}(x^{n+1}) + a_1 = 2^{-3}`;

export const FIGURE_PLACEHOLDER_RULE = `【輔助圖片處理規則（純文字佔位模式）】
若題目或詳解中含有幾何圖形、函數圖形、統計圖表或無法以純文字表達的輔助附圖，請在該附圖原本出現的位置獨立輸出以下佔位文字，且前後各保留一行空行：

[*********** 缺圖 ***********]`;

export const FIGURE_EXTRACTION_RULE = `【輔助圖片自動擷取與精準定位規則（已啟用）】
1. 凡是題目或詳解中出現幾何圖形、函數圖、座標系、表格圖、統計圖或示意附圖時，請「不要」輸出 [*********** 缺圖 ***********]，而是直接在文字中該附圖對應的位置獨立成行放入標記 [[FIG:f1]]、[[FIG:f2]]（依出現順序命名為 f1, f2, f3...），標記前後各空一行。
2. 同時於 JSON 的 figures 陣列中，為每一個標記提供精準的邊界座標 (ymin, xmin, ymax, xmax，數值為 0 到 1000 的整數正規化座標) 與對應的 pageIndex（請完全對應輸入標示的 pageIndex 整數）。
3. 座標框請完整包覆圖形本體、座標軸刻度以及緊貼圖形旁的頂點字母（如 A, B, C, O）與邊長標註，但不要框入無關的題幹正文。若該批檔案沒有任何附圖，figures 回傳空陣列 [] 即可。`;

export const SUPPORT_PROMPTS = {
  markedOnly: {
    id: 'markedOnly',
    label: '僅選劃記題目',
    shortDesc: '只擷取有打勾、圈選或螢光筆劃記的題目；若該頁完全無劃記則整頁擷取',
    content: `【擴充條件：僅選劃記題目】
請仔細檢查每一頁或圖片上是否有人工劃記（例如打勾 ✓、圈選題號、星號 ★、底線或螢光筆標記）。
- 若該頁面／圖片中「存在」任何劃記，請「只擷取」被劃記標示的題目（完整包含該題的題幹、選項與附圖），忽略未劃記的題目。
- 若該單一頁面／圖片上「完全沒有」任何劃記，則將該頁全部題目完整擷取下來。`,
  },
  generateSolutions: {
    id: 'generateSolutions',
    label: '提供詳解',
    shortDesc: '於每道題目後方自動生成【簡答】與完整推導的【詳解】',
    content: `【擴充條件：自動生成詳解】
請在擷取出的每一道題目後方，立即提供正確解答與完整解題步驟。
詳解的數學式與符號格式必須完全遵守上述純文字與最小化 LaTeX 規範，並嚴格依照以下固定格式接在該題之後：
【簡答】...（填入最終答案或正確選項）
【詳解】...（填入條理清楚、步驟完整的數學推導過程）`,
  },
  mergeQA: {
    id: 'mergeQA',
    label: '自動整合題目答案',
    shortDesc: '題目與解答分散在不同頁面或圖片時，自動配對重組為「題目＋簡答＋詳解」',
    content: `【擴充條件：自動整合題目與詳解】
提供的檔案或圖片中同時包含「題目區」與「解答／詳解區」，且兩者可能分散在不同頁面或不同圖片中。
請根據題號與內容自動進行配對與重新整理，讓每一道題目後方緊接其對應的解答與詳解，不可重複輸出分離的解答頁，格式如下：
（對應的完整題目內容）
【簡答】...（對應的原始簡答）
【詳解】...（對應的原始詳解，若原檔僅有簡答則保留簡答即可）`,
  },
  ignoreHandwriting: {
    id: 'ignoreHandwriting',
    label: '忽略手寫筆跡',
    shortDesc: '過濾考卷上學生的手寫算式、筆記與作答痕跡，僅保留印刷題目',
    content: `【擴充條件：忽略手寫筆跡】
若考卷或圖片上留有手寫算式、驗算草稿、手寫作答選項、訂正筆記或塗鴉痕跡，請完全忽略這些手寫內容，只擷取原本印刷排版的題目正文（若同時勾選「僅選劃記題目」，仍須辨識題號旁的打勾或圈選記號以判斷要擷取哪些題目，但不要把手寫解題過程抄錄進文字中）。`,
  },
} as const;

export function buildComposedPrompt(
  flags: OcrPromptFlags,
  customAppend: string,
  basePromptOverride?: string
): string {
  const sections: string[] = [];

  const base = (basePromptOverride?.trim() || BASE_OCR_PROMPT).trim();
  sections.push(base);

  sections.push(flags.extractFigures ? FIGURE_EXTRACTION_RULE : FIGURE_PLACEHOLDER_RULE);

  if (flags.markedOnly) {
    sections.push(SUPPORT_PROMPTS.markedOnly.content);
  }
  if (flags.ignoreHandwriting) {
    sections.push(SUPPORT_PROMPTS.ignoreHandwriting.content);
  }
  if (flags.mergeQA) {
    sections.push(SUPPORT_PROMPTS.mergeQA.content);
  }
  if (flags.generateSolutions) {
    sections.push(SUPPORT_PROMPTS.generateSolutions.content);
  }

  const trimmedAppend = customAppend.trim();
  if (trimmedAppend.length > 0) {
    sections.push(`【使用者自訂補充指令】\n${trimmedAppend}`);
  }

  return sections.join('\n\n');
}
