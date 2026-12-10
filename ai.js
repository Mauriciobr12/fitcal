// IA para analizar comidas: varios proveedores y modelos con respaldo automático.
// Si un modelo está saturado (503), sin cupo (429) o no existe, se pasa al siguiente.
export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
export const GROQ_MODELS = ['qwen/qwen3.8-27b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'qwen/qwen3.6-27b'];
export const OPENROUTER_MODELS = ['openrouter/free'];
export const CLAUDE_MODELS = ['claude-haiku-5-5'];
export const PROVIDERS = {
  gemini: { name: 'Gemini (Google)', keyField: 'apiKey', url: 'https://aistudio.google.com/apikey', hint: 'AIza…', free: true },
  groq: { name: 'Groq', keyField: 'groqKey', url: 'https://console.groq.com/keys', hint: 'gsk_…', free: true },
  openrouter: { name: 'OpenRouter', keyField: 'openrouterKey', url: 'https://openrouter.ai/keys', hint: 'sk-or-…', free: true },
  claude: { name: 'Claude (Anthropic)', keyField: 'claudeKey', url: 'https://console.anthropic.com/settings/keys', hint: 'sk-ant-…', free: false },
};

const FOOD_SCHEMA = `Responde SOLO con JSON válido con esta forma exacta:
{"nombre": "nombre corto del plato en español", "confianza": "alta|media|baja", "nota": "una frase corta con supuestos (ej. aceite estimado)", "items": [{"nombre": "ingrediente", "gramos": 0, "kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0, "agua_ml": 0}]}
Los macros van en gramos. Los valores de cada item son para los gramos indicados (no por 100 g).
"agua_ml" = mililitros de agua que aporta el item SOLO si es una bebida o un líquido (agua, café, té, aromática, jugo, leche, gaseosa, bebida vegetal, caldo o sopa): aproximadamente su volumen por su % de agua. Para alimentos sólidos pon 0. Las bebidas van como items separados con sus ml como "gramos".`;

const CONTEXT = `Eres un nutricionista experto en comida colombiana y latinoamericana. Estima porciones con realismo (platos caseros colombianos: arroz, fríjoles, arepa, plátano, patacón, carne, pollo, huevo, etc.). Incluye aceites y salsas probables como items separados si se ven o son típicos de la preparación.`;

export class AIError extends Error {}
class ProviderError extends Error {
  constructor(msg, { auth = false } = {}) { super(msg); this.auth = auth; }
}

// Último modelo que funcionó: se intenta primero la próxima vez (solo en memoria).
let lastOk = null;
export let lastUsed = null;

function chain(settings) {
  const list = [];
  const k = (f) => (settings[f] || '').trim();
  if (k('apiKey')) for (const m of GEMINI_MODELS) list.push({ id: 'gemini:' + m, label: m, run: (p, img) => gemini(k('apiKey'), m, p, img) });
  if (k('groqKey')) for (const m of GROQ_MODELS) list.push({ id: 'groq:' + m, label: 'Groq · ' + m.split('/').pop(), run: (p, img) => openaiCompat('https://api.groq.com/openai/v1/chat/completions', k('groqKey'), m, p, img) });
  if (k('openrouterKey')) for (const m of OPENROUTER_MODELS) list.push({ id: 'or:' + m, label: 'OpenRouter (gratis)', run: (p, img) => openaiCompat('https://openrouter.ai/api/v1/chat/completions', k('openrouterKey'), m, p, img, { 'X-Title': 'FitCal' }) });
  if (k('claudeKey')) for (const m of CLAUDE_MODELS) list.push({ id: 'claude:' + m, label: 'Claude Haiku', run: (p, img) => claude(k('claudeKey'), m, p, img) });
  if (lastOk) { const i = list.findIndex((x) => x.id === lastOk); if (i > 0) list.unshift(...list.splice(i, 1)); }
  return list;
}

async function withTimeout(fn, ms = 45000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fn(ctl.signal); } finally { clearTimeout(t); }
}

async function post(url, headers, body, signal) {
  let res;
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal }); }
  catch (e) { throw new ProviderError(e.name === 'AbortError' ? 'tardó demasiado' : 'sin conexión'); }
  if (!res.ok) {
    let msg = '';
    try { const j = await res.json(); msg = j.error?.message || j.error?.type || j.message || ''; } catch {}
    const auth = res.status === 401 || res.status === 403 || (res.status === 400 && /api.?key|invalid.*key|authentication/i.test(msg));
    throw new ProviderError(auth ? 'clave no válida' : res.status === 429 ? 'sin cupo por ahora' : res.status === 503 ? 'saturado (alta demanda)' : `error ${res.status}`, { auth });
  }
  return res.json();
}

function gemini(key, model, prompt, img) {
  return withTimeout(async (signal) => {
    const parts = [{ text: prompt }];
    if (img) parts.push({ inline_data: { mime_type: 'image/jpeg', data: img } });
    const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key }, { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }, signal);
    return (d.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
  });
}

function openaiCompat(url, key, model, prompt, img, extra = {}) {
  return withTimeout(async (signal) => {
    const content = img
      ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + img } }]
      : prompt;
    const d = await post(url, { Authorization: 'Bearer ' + key, ...extra },
      { model, messages: [{ role: 'user', content }], temperature: 0.2, max_tokens: 1500 }, signal);
    const c = d.choices?.[0]?.message?.content;
    return Array.isArray(c) ? c.map((x) => x.text || '').join('') : c || '';
  });
}

function claude(key, model, prompt, img) {
  return withTimeout(async (signal) => {
    const content = [{ type: 'text', text: prompt }];
    if (img) content.unshift({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img } });
    const d = await post('https://api.anthropic.com/v1/messages',
      { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      { model, max_tokens: 1500, messages: [{ role: 'user', content }] }, signal);
    return (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  });
}

// Prueba cada modelo en orden hasta que uno responda con JSON válido.
async function ask(settings, prompt, img = null, onTry = null) {
  const list = chain(settings);
  if (!list.length) throw new AIError('Falta una clave de IA. Agrégala en Ajustes → Inteligencia artificial.');
  const fails = [];
  for (const m of list) {
    onTry && onTry(m.label);
    try {
      const text = await m.run(prompt, img);
      if (!text) throw new ProviderError('respuesta vacía');
      const j = parseJSON(text);
      lastOk = m.id; lastUsed = m.label;
      return j;
    } catch (e) {
      fails.push({ label: m.label, msg: e.message, auth: !!e.auth });
    }
  }
  const authFail = fails.find((f) => f.auth);
  if (fails.every((f) => f.auth)) throw new AIError('Las claves de IA no son válidas. Revísalas en Ajustes.');
  throw new AIError(`Todos los modelos están ocupados ahora mismo (${fails.length} probados). Inténtalo en un minuto${authFail ? `. Ojo: la clave de ${authFail.label.split(' ')[0]} no es válida` : ''}.`);
}

function parseJSON(text) {
  text = String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  throw new ProviderError('respuesta no legible');
}

const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? Math.max(0, n) : 0; };

function normalizeFood(j) {
  const items = (Array.isArray(j.items) ? j.items : []).map((it) => ({
    name: String(it.nombre || it.name || 'Ingrediente'),
    grams: num(it.gramos ?? it.grams),
    kcal: num(it.kcal ?? it.calorias),
    p: num(it.proteina ?? it.protein),
    c: num(it.carbohidratos ?? it.carbs),
    f: num(it.grasa ?? it.fat),
    w: it.agua_ml != null ? num(it.agua_ml) : undefined,
  }));
  return { name: String(j.nombre || j.name || 'Comida'), confidence: j.confianza || 'media', note: j.nota || '', items };
}

export async function analyzePhoto(settings, base64, hint = '', onTry) {
  const j = await ask(settings, `${CONTEXT}\nAnaliza la comida de la foto y estima su contenido nutricional.${hint ? `\nDetalle del usuario: ${hint}` : ''}\nSi no hay comida en la foto, devuelve items vacío y nombre "Sin comida".\n${FOOD_SCHEMA}`, base64, onTry);
  return normalizeFood(j);
}

export async function analyzeText(settings, description, onTry) {
  const j = await ask(settings, `${CONTEXT}\nEl usuario comió: "${description}". Estima el contenido nutricional.\n${FOOD_SCHEMA}`, null, onTry);
  return normalizeFood(j);
}

export async function readLabel(settings, base64, onTry) {
  const j = await ask(settings, `Lee la tabla nutricional del empaque (producto colombiano probablemente). Convierte los valores a POR 100 g (o 100 ml). Si la tabla da por porción, calcula por 100 g usando el tamaño de porción.
Responde SOLO con JSON: {"nombre": "nombre del producto", "marca": "", "porcion_g": 0, "por100": {"kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0}}`, base64, onTry);
  const p = j.por100 || {};
  return {
    name: String(j.nombre || 'Producto'), brand: String(j.marca || ''), serving: num(j.porcion_g) || null,
    per100: { kcal: num(p.kcal), p: num(p.proteina), c: num(p.carbohidratos), f: num(p.grasa) },
  };
}

export async function swaps(settings, food, goalMode, onTry) {
  const j = await ask(settings, `${CONTEXT}
El usuario quiere alternativas para: "${food.name}" (${Math.round(food.grams || 0)} g aprox, ${Math.round(food.kcal)} kcal, P ${Math.round(food.p)} g, C ${Math.round(food.c)} g, G ${Math.round(food.f)} g). Su objetivo es ${goalMode === 'perder' ? 'perder grasa' : goalMode === 'ganar' ? 'ganar masa' : 'mantener su peso'}.
Sugiere 4 alternativas fáciles de conseguir en Colombia que cumplan la misma función en la comida (ej. si es un carbohidrato, otros carbohidratos), con una porción que sacie parecido. Prioriza más proteína/fibra y menos calorías si el objetivo es perder grasa.
Responde SOLO con JSON: {"alternativas": [{"nombre": "", "porcion": "texto ej. 150 g / 1 taza", "gramos": 0, "kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0, "por_que": "frase corta"}]}`, null, onTry);
  return (j.alternativas || []).map((a) => ({
    name: String(a.nombre || ''), portion: String(a.porcion || ''), grams: num(a.gramos),
    kcal: num(a.kcal), p: num(a.proteina), c: num(a.carbohidratos), f: num(a.grasa), why: String(a.por_que || ''),
  }));
}

// Corrige un análisis existente según lo que diga el usuario
export async function correctMeal(settings, current, correction, base64, onTry) {
  const j = await ask(settings, `${CONTEXT}
Este es el análisis actual de una comida (JSON):
${JSON.stringify(current)}
El usuario hace esta corrección: "${correction}".
Aplica la corrección: cambia, quita o añade ingredientes y ajusta cantidades y macros. Mantén igual lo que el usuario no mencione.${base64 ? ' Usa también la foto como referencia.' : ''}
Devuelve el análisis COMPLETO ya corregido.
${FOOD_SCHEMA}`, base64 || null, onTry);
  return normalizeFood(j);
}

// Prueba cada proveedor configurado por separado (para la pantalla de Ajustes)
export async function testProviders(settings) {
  const out = [];
  for (const [id, p] of Object.entries(PROVIDERS)) {
    if (!(settings[p.keyField] || '').trim()) continue;
    const only = { [p.keyField]: settings[p.keyField] };
    const list = chain(only);
    let ok = null, last = '';
    for (const m of list) {
      try { const t = await m.run('Responde solo con JSON: {"ok": true}'); parseJSON(t); ok = m.label; break; }
      catch (e) { last = e.message; if (e.auth) break; }
    }
    out.push({ id, name: p.name, ok, msg: ok ? `Funciona (${ok})` : last || 'sin respuesta' });
  }
  return out;
}

// Open Food Facts
export async function lookupBarcode(code) {
  const fields = 'product_name,product_name_es,generic_name_es,brands,nutriments,serving_quantity,serving_size,image_front_small_url';
  let res;
  try {
    res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`);
  } catch {
    throw new AIError('Sin conexión para buscar el producto.');
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new AIError('La base de datos de productos no respondió. Inténtalo de nuevo.');
  const j = await res.json();
  if (j.status !== 1 || !j.product) return null;
  const p = j.product, n = p.nutriments || {};
  let kcal = n['energy-kcal_100g'];
  if (kcal == null && n['energy_100g'] != null) kcal = n['energy_100g'] / 4.184;
  if (kcal == null) return { partial: true, name: p.product_name_es || p.product_name || '', brand: p.brands || '' };
  return {
    name: p.product_name_es || p.product_name || p.generic_name_es || 'Producto',
    brand: (p.brands || '').split(',')[0].trim(),
    serving: num(p.serving_quantity) || null,
    image: p.image_front_small_url || null,
    per100: { kcal: num(kcal), p: num(n.proteins_100g), c: num(n.carbohydrates_100g), f: num(n.fat_100g) },
  };
}
