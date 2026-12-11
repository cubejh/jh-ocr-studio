# MathOCR Studio (JH OCR tool)

數學考卷與詳解 OCR 轉 Word (`.docx`) 專業工作台，採用 **BYOK (Bring Your Own Key)** 架構：

- **零開發者金鑰依賴**：本程式完全不讀取伺服器環境變數中的 `GEMINI_API_KEY`，也不消耗網站架設者的 API 額度。
- **瀏覽器直連 Google Gemini API**：使用者在瀏覽器輸入自己的 Gemini API 金鑰後，請求直接由瀏覽器透過 HTTPS 傳送至 Google 官方端點，不經由本機／網站後端中轉或留存。
- **端對端加密雲端同步**：登入 Google 帳號後，使用者可透過自訂加密密碼（Web Crypto `PBKDF2-SHA256` + `AES-256-GCM`）將金鑰加密後同步至個人專屬 Firestore 文件（`userSecrets/{uid}`），跨裝置登入即可解鎖載入。

## 本機執行

**前置需求：** Node.js 20+

1. 安裝相依套件：
   ```bash
   npm install
   ```
2. 啟動開發伺服器：
   ```bash
   npm run dev
   ```
3. 於瀏覽器開啟 `http://localhost:3000`，輸入您自己的 Gemini API 金鑰（可至 [Google AI Studio](https://aistudio.google.com/apikey) 申請）即可開始使用。

## Firebase 安全規則部署

若要啟用 Google 登入後的雲端加密 API 金鑰同步功能，請將專案根目錄的 `firestore.rules` 部署至您的 Firebase 專案：

```bash
firebase deploy --only firestore:rules
```
