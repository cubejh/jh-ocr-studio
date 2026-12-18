import { GoogleGenAI, Type } from '@google/genai';
import { DetectedFigure, FreeModelOption } from '../types';
import { sanitizeSecretText, validateApiKeyFormat } from '../utils/keyCrypto';
import { parseOcrJsonResponse, repairCorruptedLatexEscapes } from '../utils/latexRepair';

export class OcrApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'OcrApiError';
    this.code = code;
    this.status = status;
  }
}

export interface AnalyzeOcrRequest {
  model: string;
  prompt: string;
  pages: Array<{
    pageIndex: number;
    mimeType: string;
    data: string;
  }>;
  extractFigures: boolean;
}

export interface AnalyzeOcrResponse {
  text: string;
  figures: DetectedFigure[];
}

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/pdf',
]);

const DEPRECATED_EXACT_MODELS = new Set([
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-3.5-flash',
  'gemini-3.7-flash',
  'gemini-3.1-flash-lite-preview',
  'gemini-4-argon',
  'gemini-decision-1',
]);

const DEPRECATED_OR_NON_OCR_PATTERNS = [
  'gemini-1.5-',
  'gemini-1.0-',
  'gemini-2.0-',
  'gemini-pro',
  'gemma-2-',
  'gemma-3-1b',
  '-image',
  'nano-banana',
  'omni-',
  'embedding',
  'imagen',
  'veo',
  'lyria',
  'tts',
  'transcribe',
  'live',
  'aqa',
  'bisheng',
];

function isDiscoverableOcrModel(rawName: string): boolean {
  const lower = rawName.toLowerCase();
  return (
    lower.startsWith('gemini-') ||
    lower.startsWith('gemma-4-') ||
    lower.startsWith('gemma-3-')
  );
}

function supportsStructuredJsonSchema(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  // Gemma 3 on Gemini API does not support responseMimeType/responseSchema; Gemma 4 and Gemini do.
  return !lower.startsWith('gemma-3-');
}

function createUserGeminiClient(apiKey: string): GoogleGenAI {
  const check = validateApiKeyFormat(apiKey);
  if (!check.valid) {
    throw new OcrApiError(
      '尚未設定您的 Gemini API 金鑰，請先輸入您自己的金鑰（或登入 Google 解鎖先前儲存的金鑰）。',
      'MISSING_API_KEY',
      401
    );
  }

  // Strictly instantiated with the end-user's own key; never reads server/env keys.
  return new GoogleGenAI({ apiKey: check.cleaned });
}

function classifyGeminiError(err: unknown, apiKey?: string): OcrApiError {
  if (err instanceof OcrApiError) {
    return err;
  }

  const rawMessage = sanitizeSecretText(
    err instanceof Error ? err.message : String(err),
    apiKey
  );
  const lower = rawMessage.toLowerCase();

  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return new OcrApiError(
      '您目前金鑰在此模型的 API 額度已達上限或免費層不支援此模型，請從下拉選單更換其他模型或稍後再試。',
      'QUOTA_EXCEEDED',
      429
    );
  }

  if (lower.includes('404') || lower.includes('not_found') || lower.includes('is not found')) {
    return new OcrApiError(
      `找不到指定的模型或您的金鑰無權存取該模型，請改選其他模型。(${rawMessage})`,
      'MODEL_NOT_FOUND',
      404
    );
  }

  if (
    lower.includes('403') ||
    lower.includes('401') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('unauthenticated')
  ) {
    return new OcrApiError(
      '您輸入的 Gemini API 金鑰無效、已停用或權限不足，請檢查金鑰是否正確。',
      'API_KEY_ERROR',
      403
    );
  }

  return new OcrApiError(
    rawMessage || '呼叫 Gemini 模型時發生未知錯誤。',
    'OCR_ERROR',
    500
  );
}

export async function fetchAvailableModels(apiKey: string): Promise<FreeModelOption[]> {
  try {
    const ai = createUserGeminiClient(apiKey);
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const discovered: FreeModelOption[] = [];

    for await (const m of pager) {
      const rawName = (m.name || '').replace(/^models\//, '');
      if (!rawName || !isDiscoverableOcrModel(rawName)) continue;

      const lower = rawName.toLowerCase();
      if (DEPRECATED_EXACT_MODELS.has(lower)) continue;
      if (DEPRECATED_OR_NON_OCR_PATTERNS.some((p) => lower.includes(p))) continue;

      const actions = Array.isArray(m.supportedActions) ? m.supportedActions : [];
      if (actions.length > 0 && !actions.includes('generateContent')) continue;

      discovered.push({
        id: rawName,
        label: rawName,
      });
    }

    return discovered;
  } catch (err) {
    throw classifyGeminiError(err, apiKey);
  }
}

export async function analyzeOcrPages(
  payload: AnalyzeOcrRequest,
  apiKey: string
): Promise<AnalyzeOcrResponse> {
  const selectedModel = (payload.model || '').trim();
  if (!selectedModel || selectedModel.length > 120) {
    throw new OcrApiError('請提供有效的模型名稱。', 'INVALID_INPUT', 400);
  }
  if (!payload.prompt || typeof payload.prompt !== 'string' || payload.prompt.length > 20000) {
    throw new OcrApiError('Prompt 內容無效或過長。', 'INVALID_INPUT', 400);
  }
  if (!Array.isArray(payload.pages) || payload.pages.length === 0 || payload.pages.length > 100) {
    throw new OcrApiError('單次分析請提供 1 至 100 頁圖片或檔案。', 'INVALID_INPUT', 400);
  }

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  for (let i = 0; i < payload.pages.length; i++) {
    const p = payload.pages[i];
    const mime = p.mimeType === 'image/jpg' ? 'image/jpeg' : p.mimeType;
    if (!ALLOWED_MIME_TYPES.has(mime) || typeof p.data !== 'string' || p.data.length === 0) {
      throw new OcrApiError(
        `第 ${i + 1} 頁檔案格式不支援或資料毀損。`,
        'INVALID_INPUT',
        400
      );
    }
    parts.push({ text: `--- 以下為第 ${p.pageIndex} 號頁面 (pageIndex=${p.pageIndex}) ---` });
    parts.push({
      inlineData: {
        mimeType: mime,
        data: p.data,
      },
    });
  }

  parts.push({ text: payload.prompt });

  try {
    const ai = createUserGeminiClient(apiKey);

    if (payload.extractFigures && supportsStructuredJsonSchema(selectedModel)) {
      try {
        const response = await ai.models.generateContent({
          model: selectedModel,
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                text: {
                  type: Type.STRING,
                  description:
                    '完整擷取後的純文字內容（除表格請使用標準 | 欄位1 | 欄位2 | 與 |---|---| 格式以便轉為 Word 原生表格外，嚴禁使用其他 Markdown 語法）。所有 LaTeX 指令的反斜線在 JSON 字串內必須雙重跳脫（例如 \\\\frac、\\\\lim、\\\\sqrt、\\\\overline、\\\\alpha、\\\\beta、\\\\theta、\\\\tan、\\\\times、\\\\neq、\\\\right），切勿遺漏反斜線。僅在出現真實繪製圖形（幾何圖、座標函數圖、統計圖表、示意插圖）的位置獨立成行放入標記 [[FIG:f1]]、[[FIG:f2]]，前後各空一行；純文字段落、選項表或算式嚴禁標記為圖片。',
                },
                figures: {
                  type: Type.ARRAY,
                  description:
                    '僅列出真實繪製的視覺附圖（幾何圖形、座標系函數圖、統計圖表、示意插圖）的精確座標。嚴禁將純文字題幹、選項列、文字表格或數學方程式列為附圖；若頁面沒有真實繪製圖形，必須回傳空陣列 []。',
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: {
                        type: Type.STRING,
                        description: '與 text 中 [[FIG:id]] 完全一致的編號，例如 f1、f2。',
                      },
                      pageIndex: {
                        type: Type.INTEGER,
                        description: '此附圖所在的頁面編號（對應輸入標記的 pageIndex 整數）。',
                      },
                      figureType: {
                        type: Type.STRING,
                        description: '圖形類型，僅允許：geometry（幾何圖）、graph（函數或座標圖）、chart（統計圖表）、diagram（示意插圖）。',
                        enum: ['geometry', 'graph', 'chart', 'diagram'],
                      },
                      label: {
                        type: Type.STRING,
                        description: '簡短說明此附圖內容，例如：第2題三角形幾何圖。',
                      },
                      ymin: {
                        type: Type.INTEGER,
                        description: '繪製圖形本體的緊貼上邊界座標（0 至 1000 整數，包含頂點字母與刻度，不可框入上方題目文字）。',
                      },
                      xmin: {
                        type: Type.INTEGER,
                        description: '繪製圖形本體的緊貼左邊界座標（0 至 1000 整數，包含頂點字母與刻度，不可框入左側題目文字）。',
                      },
                      ymax: {
                        type: Type.INTEGER,
                        description: '繪製圖形本體的緊貼下邊界座標（0 至 1000 整數，包含頂點字母與刻度，不可框入下方文字）。',
                      },
                      xmax: {
                        type: Type.INTEGER,
                        description: '繪製圖形本體的緊貼右邊界座標（0 至 1000 整數，包含頂點字母與刻度，不可框入右側文字）。',
                      },
                    },
                    required: ['id', 'pageIndex', 'figureType', 'label', 'ymin', 'xmin', 'ymax', 'xmax'],
                  },
                },
              },
              required: ['text', 'figures'],
            },
          },
        });

        const rawJson = (response.text ?? '').trim();
        const parsed = parseOcrJsonResponse<{ text?: string; figures?: DetectedFigure[] }>(rawJson);
        if (!parsed) {
          return {
            text: repairCorruptedLatexEscapes(rawJson),
            figures: [],
          };
        }

        return {
          text:
            typeof parsed.text === 'string'
              ? repairCorruptedLatexEscapes(parsed.text)
              : '',
          figures: Array.isArray(parsed.figures) ? parsed.figures : [],
        };
      } catch (schemaErr) {
        const msg = (schemaErr instanceof Error ? schemaErr.message : String(schemaErr)).toLowerCase();
        if (!msg.includes('json mode is not enabled') && !msg.includes('response_schema')) {
          throw schemaErr;
        }
        // Gracefully fall back to plain text OCR if a model rejects JSON schema mode
      }
    }

    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: { parts },
    });

    return {
      text: repairCorruptedLatexEscapes((response.text ?? '').trim()),
      figures: [],
    };
  } catch (err) {
    throw classifyGeminiError(err, apiKey);
  }
}

export async function quickAnalyzeImage(
  payload: {
    model: string;
    prompt: string;
    mimeType: string;
    data: string;
  },
  apiKey: string
): Promise<{ text: string }> {
  const selectedModel = (payload.model || '').trim();
  const normalizedMime = payload.mimeType === 'image/jpg' ? 'image/jpeg' : payload.mimeType || '';

  if (!selectedModel || selectedModel.length > 120) {
    throw new OcrApiError('請提供有效的模型名稱。', 'INVALID_INPUT', 400);
  }
  if (!payload.prompt || typeof payload.prompt !== 'string' || payload.prompt.length > 20000) {
    throw new OcrApiError('Prompt 內容無效。', 'INVALID_INPUT', 400);
  }
  if (!ALLOWED_MIME_TYPES.has(normalizedMime) || !payload.data) {
    throw new OcrApiError('圖片格式不支援或內容為空。', 'INVALID_INPUT', 400);
  }

  try {
    const ai = createUserGeminiClient(apiKey);
    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: payload.data,
            },
          },
          { text: payload.prompt },
        ],
      },
    });

    return {
      text: repairCorruptedLatexEscapes((response.text ?? '').trim()),
    };
  } catch (err) {
    throw classifyGeminiError(err, apiKey);
  }
}
