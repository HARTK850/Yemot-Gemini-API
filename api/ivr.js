// --- קובץ: api/ivr.js (Vercel Node.js) ---

const { GoogleGenAI } = require('@google/genai');

// אתחול מודל ה-AI - מחפש אוטומטית את משתנה הסביבה GEMINI_API_KEY
const ai = new GoogleGenAI({});

// הגדרות קבועות של המודל
const MODEL_NAME = "gemini-pro";
const CACHE_TIMEOUT_SECONDS = 600; // 10 דקות

// נשתמש ב-Map גלובלי (בסביבת Serverless זה לא מושלם אבל עובד טוב לניסוי)
// הערה: בסביבת Node.js אין CacheService כמו ב-GAS, אבל אפשר להשתמש בזיכרון פנימי.
// לשימוש בפרודקשן כדאי להשתמש ב-Redis או בסיס נתונים.
const conversationHistory = new Map(); 

/**
 * פונקציית העזר לטיפול בשגיאות
 */
function handleApiError(err, context) {
    console.error(`ERROR in ${context}:`, err);
    // תשובת שגיאה שתשמע ב-IVR
    return "t-אירעה שגיאה טכנית. אנא נסה שוב מאוחר יותר.";
}

/**
 * פונקציה לבניית גוף הבקשה לג'מיני
 */
function buildGeminiPayload(history) {
    return {
        contents: history,
        config: {
            temperature: 0.7,
            maxOutputTokens: 2048,
            safetySettings: [
                { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
                { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
                { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
                { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
            ],
        }
    };
}

/**
 * פונקציה לניקוי ועיבוד תשובת ה-AI
 */
function cleanAiResponse(text) {
    if (!text) return "לא קיבלתי תשובה מהבינה המלאכותית.";
    // ניקוי הטקסט עבור TTS
    text = text.replace(/[\*#`]/g, ''); 
    text = text.replace(/\n/g, ', '); 
    return text;
}

/**
 * קריאה ל-API של ג'מיני
 */
async function callGeminiApi(history) {
    try {
        const payload = buildGeminiPayload(history);
        
        // שימוש בספרייה הרשמית של גוגל
        const response = await ai.models.generateContent({
            model: MODEL_NAME,
            contents: payload.contents,
            config: payload.config,
        });

        const text = response.text;
        return cleanAiResponse(text);

    } catch (err) {
        return handleApiError(err, "callGeminiApi");
    }
}


/**
 * הפונקציה הראשית שמטפלת בבקשת ה-IVR
 */
module.exports = async (req, res) => {
    // 1. הגדרת התגובה כטקסט פשוט
    res.setHeader('Content-Type', 'text/plain');

    // 2. קליטת הפרמטרים (ב-Vercel אנו משתמשים ב-req.query)
    const params = req.query;

    const apiCallId = params.ApiCallId; 
    const userQuery = params.user_query;
    const hangup = params.hangup;

    // --- טיפול בניתוק שיחה ---
    if (hangup === 'yes') {
        conversationHistory.delete(apiCallId); // מנקה את ההיסטוריה
        res.end("OK");
        return;
    }

    // 3. שליפת היסטוריה
    let history = conversationHistory.get(apiCallId) || [];

    let ivrResponseText = "";

    // --- לוגיקת השיחה ---
    if (history.length === 0 && !userQuery) {
        // 1. שיחה חדשה לגמרי: הודעת פתיחה
        const welcomeMessage = "שלום, אני עוזר אישי חכם. איך אוכל לסייע לך היום?";
        history.push({ role: "model", parts: [{ text: welcomeMessage }] });
        
        ivrResponseText = `read=t-${welcomeMessage}=user_query,,voice`;
        
    } else if (userQuery) {
        // 2. המשתמש דיבר
        history.push({ role: "user", parts: [{ text: userQuery }] });

        const aiAnswer = await callGeminiApi(history);
        
        history.push({ role: "model", parts: [{ text: aiAnswer }] });

        // 3. שרשור פעולות: משמיעים את התשובה ומיד מבקשים קלט נוסף
        const playMessage = `id_list_message=t-${aiAnswer}`;
        const readNext = `read=t-מה עוד תרצה לשאול?=user_query,,voice`;
        
        ivrResponseText = `${playMessage}&${readNext}`;
    
    } else {
        // 4. מקרה קצה (למשל, שתיקה)
        ivrResponseText = "read=t-לא שמעתי אותך. תוכל לחזור על שאלתך?=user_query,,voice";
    }

    // 4. שמירת היסטוריה מעודכנת ושליחת תגובה
    conversationHistory.set(apiCallId, history);

    res.end(ivrResponseText);
};
