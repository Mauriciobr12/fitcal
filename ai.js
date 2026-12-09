// IA (Gemini) y base de datos de productos (Open Food Facts)
export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const FALLBACK_MODEL = 'gemini-3.5-flash-lite';

const FOOD_SCHEMA = `Responde SOLO con JSON válido con esta forma exacta:
{"nombre": "nombre corto del plato en español", "confianza": "alta|media|baja", "nota": "una frase corta con supuestos (ej. aceite estimado)", "items": [{"nombre": "ingrediente", "gramos": 0, "kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0}]}
Los macros van en gramos. Los valores de cada item son para los gramos indicados (no por 100 g).`;

const CONTEXT = `Eres un nutricionista experto en comida colombiana y latinoamericana. Estima porciones con realismo (platos caseros colombianos: arroz, fríjoles, arepa, plátano, patacón, carne, pollo, huevo, etc.). Incluye aceites y salsas probables como items separados si se ven o son típicos de la preparación.`;

export class AIError extends Error {}

async function call(settings, parts, retry = true) {
  if (!settings.apiKey) throw new AIError('Falta la clave de Gemini. Agrégala en Ajustes → Inteligencia artificial.');
  const model = settings.model || DEFAULT_MODEL;
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey.trim() },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }),
    });
  } catch (e) {
    throw new AIError('Sin conexión. Revisa tu internet e inténtalo otra vez.');
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error?.message || ''; } catch {}
    if ((res.status === 404 || /not found|not supported/i.test(msg)) && retry && model !== FALLBACK_MODEL) {
      return call({ ...settings, model: FALLBACK_MODEL }, parts, false);
    }
    if (res.status === 429) throw new AIError('Llegaste al límite gratuito de Gemini por ahora. Espera un minuto (o hasta mañana) e inténtalo de nuevo.');
    if (res.status === 400 && /api key/i.test(msg)) throw new AIError('La clave de Gemini no es válida. Revísala en Ajustes.');
    if (res.status === 403) throw new AIError('La clave de Gemini no tiene permiso. Revísala en Ajustes.');
    throw new AIError(`Gemini respondió con un error (${res.status}). ${msg.slice(0, 140)}`);
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
  if (!text) throw new AIError('La IA no devolvió resultado. Prueba con otra foto.');
  return parseJSON(text);
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  throw new AIError('No pude leer la respuesta de la IA. Inténtalo otra vez.');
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
  }));
  return { name: String(j.nombre || j.name || 'Comida'), confidence: j.confianza || 'media', note: j.nota || '', items };
}

export async function analyzePhoto(settings, base64, hint = '') {
  const j = await call(settings, [
    { text: `${CONTEXT}\nAnaliza la comida de la foto y estima su contenido nutricional.${hint ? `\nDetalle del usuario: ${hint}` : ''}\nSi no hay comida en la foto, devuelve items vacío y nombre "Sin comida".\n${FOOD_SCHEMA}` },
    { inline_data: { mime_type: 'image/jpeg', data: base64 } },
  ]);
  return normalizeFood(j);
}

export async function analyzeText(settings, description) {
  const j = await call(settings, [{ text: `${CONTEXT}\nEl usuario comió: "${description}". Estima el contenido nutricional.\n${FOOD_SCHEMA}` }]);
  return normalizeFood(j);
}

export async function readLabel(settings, base64) {
  const j = await call(settings, [
    { text: `Lee la tabla nutricional del empaque (producto colombiano probablemente). Convierte los valores a POR 100 g (o 100 ml). Si la tabla da por porción, calcula por 100 g usando el tamaño de porción.
Responde SOLO con JSON: {"nombre": "nombre del producto", "marca": "", "porcion_g": 0, "por100": {"kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0}}` },
    { inline_data: { mime_type: 'image/jpeg', data: base64 } },
  ]);
  const p = j.por100 || {};
  return {
    name: String(j.nombre || 'Producto'), brand: String(j.marca || ''), serving: num(j.porcion_g) || null,
    per100: { kcal: num(p.kcal), p: num(p.proteina), c: num(p.carbohidratos), f: num(p.grasa) },
  };
}

export async function swaps(settings, food, goalMode) {
  const j = await call(settings, [{ text: `${CONTEXT}
El usuario quiere alternativas para: "${food.name}" (${Math.round(food.grams || 0)} g aprox, ${Math.round(food.kcal)} kcal, P ${Math.round(food.p)} g, C ${Math.round(food.c)} g, G ${Math.round(food.f)} g). Su objetivo es ${goalMode === 'perder' ? 'perder grasa' : goalMode === 'ganar' ? 'ganar masa' : 'mantener su peso'}.
Sugiere 4 alternativas fáciles de conseguir en Colombia que cumplan la misma función en la comida (ej. si es un carbohidrato, otros carbohidratos), con una porción que sacie parecido. Prioriza más proteína/fibra y menos calorías si el objetivo es perder grasa.
Responde SOLO con JSON: {"alternativas": [{"nombre": "", "porcion": "texto ej. 150 g / 1 taza", "gramos": 0, "kcal": 0, "proteina": 0, "carbohidratos": 0, "grasa": 0, "por_que": "frase corta"}]}` }]);
  return (j.alternativas || []).map((a) => ({
    name: String(a.nombre || ''), portion: String(a.porcion || ''), grams: num(a.gramos),
    kcal: num(a.kcal), p: num(a.proteina), c: num(a.carbohidratos), f: num(a.grasa), why: String(a.por_que || ''),
  }));
}

export async function testKey(settings) {
  await call(settings, [{ text: 'Responde solo con JSON: {"ok": true}' }]);
  return true;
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
