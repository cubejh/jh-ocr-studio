/**
 * Client-side Web Crypto utilities for zero-knowledge encryption of a user's
 * Gemini API key before storing it in Firestore, plus secret sanitization helpers.
 *
 * Cipher suite:
 * - KDF: PBKDF2-HMAC-SHA256 (310,000 iterations, 128-bit random salt)
 * - AEAD: AES-256-GCM (96-bit random IV, AAD bound to ownerId + version)
 */

export const VAULT_CIPHER_VERSION = 1;
export const VAULT_KDF_ITERATIONS = 310_000;
const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

export interface EncryptedVaultPayload {
  version: number;
  ciphertext: string;
  iv: string;
  salt: string;
  kdfIterations: number;
  keyHint: string;
}

export function isWebCryptoAvailable(): boolean {
  return typeof globalThis !== 'undefined' && Boolean(globalThis.crypto?.subtle);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildAad(ownerId: string, version: number): Uint8Array {
  return new TextEncoder().encode(`mathocr-vault-v${version}:${ownerId}`);
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  if (!isWebCryptoAvailable()) {
    throw new Error(
      '目前瀏覽器環境不支援 Web Crypto 加密（請使用 HTTPS 或 localhost 存取）。'
    );
  }
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function buildApiKeyHint(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length <= 4) {
    return '••••';
  }
  return `••••${trimmed.slice(-4)}`;
}

export function validateApiKeyFormat(raw: string): {
  valid: boolean;
  cleaned: string;
  error?: string;
  warning?: string;
} {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { valid: false, cleaned, error: '請輸入您的 Gemini API 金鑰。' };
  }
  if (/[\s\u0000-\u001F\u007F]/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: 'API 金鑰不可包含空白或換行字元，請重新複製完整金鑰。',
    };
  }
  if (cleaned.length < 16 || cleaned.length > 256) {
    return {
      valid: false,
      cleaned,
      error: 'API 金鑰長度不符，請確認是否已完整複製 Gemini API 金鑰。',
    };
  }
  if (!cleaned.startsWith('AIza')) {
    return {
      valid: true,
      cleaned,
      warning: '一般 Google Gemini API 金鑰以 AIza 開頭，請確認您貼上的金鑰來源正確。',
    };
  }
  return { valid: true, cleaned };
}

export function validateVaultPassphrase(passphrase: string): string | null {
  if (passphrase.length < 8) {
    return '為了確保雲端加密安全，保護密碼至少需 8 個字元。';
  }
  if (passphrase.length > 128) {
    return '保護密碼長度不可超過 128 個字元。';
  }
  return null;
}

export async function encryptApiKeyForCloud(
  apiKey: string,
  passphrase: string,
  ownerId: string
): Promise<EncryptedVaultPayload> {
  const keyCheck = validateApiKeyFormat(apiKey);
  if (!keyCheck.valid) {
    throw new Error(keyCheck.error || 'API 金鑰格式無效。');
  }
  const passErr = validateVaultPassphrase(passphrase);
  if (passErr) {
    throw new Error(passErr);
  }
  if (!ownerId.trim()) {
    throw new Error('缺少使用者身分識別，無法執行加密。');
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const aesKey = await deriveAesKey(passphrase, salt, VAULT_KDF_ITERATIONS);

  const plaintextBytes = new TextEncoder().encode(keyCheck.cleaned);
  const encryptedBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: buildAad(ownerId, VAULT_CIPHER_VERSION) as BufferSource,
    },
    aesKey,
    plaintextBytes
  );

  return {
    version: VAULT_CIPHER_VERSION,
    ciphertext: uint8ToBase64(new Uint8Array(encryptedBuffer)),
    iv: uint8ToBase64(iv),
    salt: uint8ToBase64(salt),
    kdfIterations: VAULT_KDF_ITERATIONS,
    keyHint: buildApiKeyHint(keyCheck.cleaned),
  };
}

export async function decryptApiKeyFromCloud(
  payload: EncryptedVaultPayload,
  passphrase: string,
  ownerId: string
): Promise<string> {
  if (!passphrase) {
    throw new Error('請輸入雲端金鑰解鎖密碼。');
  }
  if (payload.version !== VAULT_CIPHER_VERSION) {
    throw new Error('不支援的雲端金鑰加密版本，請重新儲存 API 金鑰。');
  }
  if (
    !Number.isInteger(payload.kdfIterations) ||
    payload.kdfIterations < 100_000 ||
    payload.kdfIterations > 1_000_000
  ) {
    throw new Error('雲端金鑰加密參數異常，已拒絕解密以確保安全。');
  }

  const salt = base64ToUint8(payload.salt);
  const iv = base64ToUint8(payload.iv);
  const ciphertext = base64ToUint8(payload.ciphertext);
  const aesKey = await deriveAesKey(passphrase, salt, payload.kdfIterations);

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: buildAad(ownerId, payload.version) as BufferSource,
      },
      aesKey,
      ciphertext as BufferSource
    );
    const decoded = new TextDecoder().decode(decryptedBuffer).trim();
    if (!decoded) {
      throw new Error('解密後的金鑰為空。');
    }
    return decoded;
  } catch {
    throw new Error(
      '解鎖密碼錯誤或加密資料不相符，無法解密雲端金鑰。若忘記密碼，可重新輸入您的 Gemini API 金鑰並設定新密碼覆寫。'
    );
  }
}

/**
 * Redacts any Gemini API key pattern or exact secret string before showing logs/errors.
 */
export function sanitizeSecretText(text: string, activeSecret?: string): string {
  let out = text;
  if (activeSecret && activeSecret.trim().length >= 8) {
    out = out.split(activeSecret.trim()).join('[REDACTED_API_KEY]');
  }
  return out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]');
}
