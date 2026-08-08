const MAX_BODY_BYTES = 12000;
const MAX_HISTORY_ITEMS = 8;
const MAX_HISTORY_ITEM_LENGTH = 120;
const REQUEST_TIMEOUT_MS = 12000;
const ALLOWED_MODES = new Set(['locations', 'phrases', 'situations']);
const ALLOWED_DIFFICULTIES = new Set(['easy', 'normal', 'hard']);
const ALLOWED_CARD_MODES = new Set(['spy-only', 'different-card']);
const ALLOWED_GROUPS = new Set(['city', 'country', 'forest', 'mountain', 'field', 'desert', 'water', 'cave', 'swamp', 'island', 'volcano', 'building', 'object', 'place']);
const ALLOWED_CATEGORIES = new Set(['history_people', 'scientists', 'actors', 'games', 'internet', 'animals', 'food', 'space', 'businessmen', 'footballers', 'musicians', 'professions', 'transport', 'nature', 'buildings', 'people', 'objects', 'clothing', 'bloggers', 'politicians', 'philosophers', 'history_events', 'cartoon_chars', 'geo']);

let windowStart = Date.now();
let requestCount = 0;

function rateLimited() {
    const now = Date.now();
    if (now - windowStart >= 60_000) {
        windowStart = now;
        requestCount = 0;
    }
    requestCount += 1;
    return requestCount > 30;
}

function json(res, status, body) {
    res.status(status).setHeader('Content-Type', 'application/json').send(JSON.stringify(body));
}

function validText(value, maxLength = 120) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function validateInput(body) {
    if (!body || typeof body !== 'object') throw new Error('Invalid body');
    const { mode, playerCount, difficulty, spyCardMode, history } = body;
    if (!ALLOWED_MODES.has(mode) || !ALLOWED_DIFFICULTIES.has(difficulty) || !ALLOWED_CARD_MODES.has(spyCardMode)) throw new Error('Invalid generation options');
    if (!Number.isInteger(playerCount) || playerCount < 3 || playerCount > 10) throw new Error('Invalid player count');
    if (!Array.isArray(history) || history.length > MAX_HISTORY_ITEMS || history.some(item => !validText(item, MAX_HISTORY_ITEM_LENGTH))) throw new Error('Invalid history');
    return { mode, playerCount, difficulty, spyCardMode, history: history.map(item => item.trim()) };
}

function buildPrompt(input) {
    const recent = input.history.length ? input.history.join('; ') : 'нет';
    const common = `Ты генерируешь данные для игры «КТО ШПИОН?» на естественном русском языке. Верни только JSON без Markdown, комментариев и пояснений.\nGAME MODE: ${input.mode}\nDIFFICULTY: ${input.difficulty}\nSPY CARD MODE: ${input.spyCardMode}\nRECENTLY USED: ${recent}\nnormal и spy должны быть разными, связанными и пригодными для обсуждения. Не используй мусор, неологизмы, очевидно несвязанные значения или запрещённый текст.`;
    if (input.mode === 'locations') return `${common}\nВерни {"type":"location","group":"...","normal":"...","spy":"..."}. group только city, country, forest, mountain, field, desert, water, cave, swamp, island, volcano, building, object или place. normal и spy должны быть реальными локациями одной группы.`;
    if (input.mode === 'phrases') return `${common}\nВерни {"type":"phrase","category":"...","noun":"...","gender":"m|f|n","normalModifier":"...","spyModifier":"..."}. category только из существующих категорий. Подбери правильное согласование рода.`;
    return `${common}\nВерни {"type":"situation","category":"...","normal":"...","spy":"..."}. category только из существующих категорий. Сделай две естественные ситуации одной категории с близким действием или объектом.`;
}

function parseModelResponse(body) {
    const content = body && body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
    if (typeof content !== 'string') throw new Error('Missing model content');
    return JSON.parse(content.replace(/^```json\s*|\s*```$/g, '').trim());
}

function validateContent(content, mode) {
    if (!content || typeof content !== 'object') return false;
    const text = value => validText(value, 180);
    if (mode === 'locations') return content.type === 'location' && ALLOWED_GROUPS.has(content.group) && text(content.normal) && text(content.spy) && content.normal.trim().toLowerCase() !== content.spy.trim().toLowerCase();
    if (mode === 'phrases') return content.type === 'phrase' && ALLOWED_CATEGORIES.has(content.category) && ['m', 'f', 'n'].includes(content.gender) && validText(content.noun, 60) && validText(content.normalModifier, 60) && validText(content.spyModifier, 60) && content.normalModifier.trim().toLowerCase() !== content.spyModifier.trim().toLowerCase();
    return content.type === 'situation' && ALLOWED_CATEGORIES.has(content.category) && text(content.normal) && text(content.spy) && content.normal.trim() !== content.spy.trim();
}

async function callProvider(endpoint, apiKey, model, prompt, mode) {
    if (!apiKey) throw new Error('Provider is not configured');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(endpoint, {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ model, messages: [{ role: 'system', content: prompt }], temperature: 0.8, response_format: { type: 'json_object' } })
        });
        if (!response.ok) throw new Error(`Provider status ${response.status}`);
        const content = parseModelResponse(await response.json());
        if (!validateContent(content, mode)) throw new Error('Invalid provider content');
        return content;
    } finally {
        clearTimeout(timeout);
    }
}

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
    if (rateLimited()) return json(res, 429, { error: 'Rate limit exceeded' });
    const rawLength = Number(req.headers['content-length'] || 0);
    if (rawLength > MAX_BODY_BYTES) return json(res, 413, { error: 'Request too large' });
    try {
        const input = validateInput(req.body);
        const prompt = buildPrompt(input);
        let content;
        try {
            content = await callProvider('https://api.groq.com/openai/v1/chat/completions', process.env.GROQ_API_KEY, 'llama-3.1-8b-instant', prompt, input.mode);
        } catch (groqError) {
            console.warn('Groq generation failed:', groqError.message);
            try {
                content = await callProvider('https://openrouter.ai/api/v1/chat/completions', process.env.OPENROUTER_API_KEY, 'openai/gpt-4o-mini', prompt, input.mode);
            } catch (openRouterError) {
                console.warn('OpenRouter generation failed:', openRouterError.message);
                return json(res, 200, { fallback: true });
            }
        }
        return json(res, 200, { content });
    } catch (error) {
        console.warn('Generation request rejected:', error.message);
        return json(res, 400, { error: 'Invalid generation request' });
    }
};
