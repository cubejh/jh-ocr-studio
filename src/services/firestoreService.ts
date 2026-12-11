import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  CloudApiKeyVaultRecord,
  CustomPromptItem,
  DEFAULT_USER_SETTINGS,
  PromptCategory,
  UserSettingsData,
} from '../types';
import { EncryptedVaultPayload } from '../utils/keyCrypto';

const COLOR_HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;
const VALID_CATEGORIES = new Set<PromptCategory>(['append', 'full', 'quick']);

function sanitizeSettingsPayload(input: UserSettingsData): UserSettingsData {
  const rawModel = (input.defaultModel || DEFAULT_USER_SETTINGS.defaultModel).trim().slice(0, 100);
  const safeModel =
    !rawModel || rawModel === 'gemini-2.5-flash'
      ? DEFAULT_USER_SETTINGS.defaultModel
      : rawModel;

  return {
    defaultModel: safeModel,
    useCustomModel: Boolean(input.useCustomModel),
    customModelName: (input.customModelName || '').trim().slice(0, 120),
    defaultFontColor: COLOR_HEX_REGEX.test(input.defaultFontColor)
      ? input.defaultFontColor.toUpperCase()
      : '#FF0000',
    defaultFontSizePt: Math.max(6, Math.min(36, Number(input.defaultFontSizePt) || 12)),
    defaultItalicMath: Boolean(input.defaultItalicMath),
    defaultExtractFigures: Boolean(input.defaultExtractFigures),
    defaultMarkedOnly: Boolean(input.defaultMarkedOnly),
    defaultGenerateSolutions: Boolean(input.defaultGenerateSolutions),
    defaultMergeQA: Boolean(input.defaultMergeQA),
    defaultIgnoreHandwriting: Boolean(input.defaultIgnoreHandwriting),
    defaultAppendPrompt: (input.defaultAppendPrompt || '').slice(0, 2000),
    defaultFilenamePrefix: (input.defaultFilenamePrefix || '').slice(0, 50),
  };
}

export async function loadUserSettings(uid: string): Promise<UserSettingsData | null> {
  const path = `userSettings/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userSettings', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    return sanitizeSettingsPayload({
      defaultModel: String(d.defaultModel ?? DEFAULT_USER_SETTINGS.defaultModel),
      useCustomModel: Boolean(d.useCustomModel ?? false),
      customModelName: String(d.customModelName ?? ''),
      defaultFontColor: String(d.defaultFontColor ?? '#FF0000'),
      defaultFontSizePt: Number(d.defaultFontSizePt ?? 12),
      defaultItalicMath: Boolean(d.defaultItalicMath ?? true),
      defaultExtractFigures: Boolean(d.defaultExtractFigures ?? true),
      defaultMarkedOnly: Boolean(d.defaultMarkedOnly ?? false),
      defaultGenerateSolutions: Boolean(d.defaultGenerateSolutions ?? false),
      defaultMergeQA: Boolean(d.defaultMergeQA ?? false),
      defaultIgnoreHandwriting: Boolean(d.defaultIgnoreHandwriting ?? false),
      defaultAppendPrompt: String(d.defaultAppendPrompt ?? ''),
      defaultFilenamePrefix: String(d.defaultFilenamePrefix ?? ''),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserSettings(uid: string, settings: UserSettingsData): Promise<void> {
  const path = `userSettings/${uid}`;
  const clean = sanitizeSettingsPayload(settings);
  const docRef = doc(db, 'userSettings', uid);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      // Gracefully migrate legacy schema documents that stored defaultFilenameSuffix
      if ('defaultFilenameSuffix' in existingData) {
        await deleteDoc(docRef);
        await setDoc(docRef, {
          ownerId: uid,
          ...clean,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(docRef, {
          ...clean,
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      await setDoc(docRef, {
        ownerId: uid,
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadCustomPrompts(uid: string): Promise<CustomPromptItem[]> {
  const path = 'customPrompts';
  try {
    const q = query(
      collection(db, 'customPrompts'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    const list: CustomPromptItem[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      const ts = d.updatedAt?.toDate ? d.updatedAt.toDate() : null;
      list.push({
        id: docSnap.id,
        ownerId: String(d.ownerId || uid),
        title: String(d.title || '未命名 Prompt'),
        content: String(d.content || ''),
        category: VALID_CATEGORIES.has(d.category) ? d.category : 'append',
        updatedAtLabel: ts ? ts.toLocaleDateString('zh-TW') : undefined,
      });
    });
    return list;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCustomPrompt(
  uid: string,
  payload: { title: string; content: string; category: PromptCategory }
): Promise<CustomPromptItem> {
  const promptId = `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `customPrompts/${promptId}`;
  const cleanTitle = payload.title.trim().slice(0, 100);
  const cleanContent = payload.content.trim().slice(0, 4000);
  const cleanCategory: PromptCategory = VALID_CATEGORIES.has(payload.category)
    ? payload.category
    : 'append';

  if (!cleanTitle || !cleanContent) {
    throw new Error('Prompt 名稱與內容不可為空白。');
  }

  try {
    await setDoc(doc(db, 'customPrompts', promptId), {
      ownerId: uid,
      title: cleanTitle,
      content: cleanContent,
      category: cleanCategory,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: promptId,
      ownerId: uid,
      title: cleanTitle,
      content: cleanContent,
      category: cleanCategory,
      updatedAtLabel: new Date().toLocaleDateString('zh-TW'),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomPrompt(
  promptId: string,
  payload: { title: string; content: string; category: PromptCategory }
): Promise<void> {
  const path = `customPrompts/${promptId}`;
  const cleanTitle = payload.title.trim().slice(0, 100);
  const cleanContent = payload.content.trim().slice(0, 4000);
  const cleanCategory: PromptCategory = VALID_CATEGORIES.has(payload.category)
    ? payload.category
    : 'append';

  if (!cleanTitle || !cleanContent) {
    throw new Error('Prompt 名稱與內容不可為空白。');
  }

  try {
    await updateDoc(doc(db, 'customPrompts', promptId), {
      title: cleanTitle,
      content: cleanContent,
      category: cleanCategory,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomPrompt(promptId: string): Promise<void> {
  const path = `customPrompts/${promptId}`;
  try {
    await deleteDoc(doc(db, 'customPrompts', promptId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export class VaultPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultPermissionError';
  }
}

function isFirestorePermissionDenied(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  return code === 'permission-denied' || msg.toLowerCase().includes('permission');
}

export async function loadEncryptedApiKeyVault(
  uid: string
): Promise<CloudApiKeyVaultRecord | null> {
  const path = `userSecrets/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userSecrets', uid));
    if (!snap.exists()) return null;
    const d = snap.data();
    const ts = d.updatedAt?.toDate ? d.updatedAt.toDate() : null;
    return {
      ownerId: String(d.ownerId || uid),
      version: Number(d.version || 1),
      ciphertext: String(d.ciphertext || ''),
      iv: String(d.iv || ''),
      salt: String(d.salt || ''),
      kdfIterations: Number(d.kdfIterations || 0),
      keyHint: String(d.keyHint || '••••'),
      updatedAtLabel: ts ? ts.toLocaleDateString('zh-TW') : undefined,
    };
  } catch (error) {
    if (isFirestorePermissionDenied(error)) {
      throw new VaultPermissionError(
        'Firestore 尚未部署最新的 userSecrets 安全規則，暫時無法存取雲端加密金鑰（本機輸入金鑰仍可正常使用）。'
      );
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveEncryptedApiKeyVault(
  uid: string,
  encrypted: EncryptedVaultPayload
): Promise<CloudApiKeyVaultRecord> {
  const path = `userSecrets/${uid}`;
  const docRef = doc(db, 'userSecrets', uid);

  const payload = {
    version: encrypted.version,
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    salt: encrypted.salt,
    kdfIterations: encrypted.kdfIterations,
    keyHint: encrypted.keyHint.slice(0, 16),
  };

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return {
      ownerId: uid,
      ...payload,
      updatedAtLabel: new Date().toLocaleDateString('zh-TW'),
    };
  } catch (error) {
    if (isFirestorePermissionDenied(error)) {
      throw new VaultPermissionError(
        '無法寫入雲端加密金鑰：請先將更新後的 firestore.rules 部署至 Firebase 專案（firebase deploy --only firestore:rules）。'
      );
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEncryptedApiKeyVault(uid: string): Promise<void> {
  const path = `userSecrets/${uid}`;
  try {
    await deleteDoc(doc(db, 'userSecrets', uid));
  } catch (error) {
    if (isFirestorePermissionDenied(error)) {
      throw new VaultPermissionError(
        '無法刪除雲端加密金鑰：請確認已部署最新的 firestore.rules 安全規則。'
      );
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
