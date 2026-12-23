// JSON shapes the model must return, plus a small validator (server-side check; the CLI schema is only a hint).
const S = { type: 'string' };
const SA = { type: 'array', items: S };
/** What could be done with an answer: nothing more, or keep it. */
export const DESTS = ['understood', 'note'];
export const KINDS = ['formula', 'circuit', 'plot', 'table', 'block-diagram', 'text', 'mixed', 'other'];

/** `layers`: where a point can come from, in the language the model is spoken to, see words.mjs. */
export const explainSchema = layers => ({
  type: 'object',
  properties: {
    read: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: KINDS },
        legible: { type: 'boolean' },
        latex: SA,
        labels: SA,
        values: { type: 'array', items: { type: 'object', properties: { name: S, value: S, unit: S }, required: ['name', 'value', 'unit'] } },
        axes: { type: 'array', items: { type: 'object', properties: { axis: S, label: S, unit: S, range: S }, required: ['axis', 'label', 'unit', 'range'] } },
        connections: SA,
        text: S,
      },
      required: ['kind', 'legible', 'latex', 'labels', 'values', 'axes', 'connections', 'text'],
    },
    explain: { type: 'array', items: { type: 'object', properties: { text: S, layer: { type: 'string', enum: layers } }, required: ['text', 'layer'] } },
    uncertain: SA,
    basis: { type: 'array', items: { type: 'object', properties: { layer: { type: 'string', enum: layers }, ref: S }, required: ['layer', 'ref'] } },
    suggest: { type: 'object', properties: { dest: { type: 'string', enum: DESTS }, reason: S }, required: ['dest', 'reason'] },
  },
  required: ['read', 'explain', 'uncertain', 'basis', 'suggest'],
});


/** A small change to a lesson: statements of the knowledge sheet, and paragraphs of the edition that is open. */
export const lessonSchema = {
  type: 'object',
  properties: {
    facts: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: ['add', 'change'] }, id: S, t: { type: 'string', enum: ['claim', 'eq'] }, zh: S, en: S, tex: S }, required: ['op', 'id', 't', 'zh', 'en', 'tex'] } },
    blocks: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: ['after', 'replace'] }, at: S, t: { type: 'string', enum: ['p', 'eq'] }, zh: S, en: S, use: SA }, required: ['op', 'at', 't', 'zh', 'en', 'use'] } },
    note: S,
  },
  required: ['facts', 'blocks', 'note'],
};

/** The points of a mind map, each naming the one it is under. */
export const mapSchema = {
  type: 'object',
  properties: { nodes: { type: 'array', items: { type: 'object', properties: { id: S, parent: S, title: S, note: S, page: { type: 'integer' }, quote: S }, required: ['id', 'parent', 'title', 'note', 'page', 'quote'] } } },
  required: ['nodes'],
};

// Minimal JSON-schema subset validator: type, enum, required, properties, items.
export function validate(schema, v, p = '$') {
  const errs = [];
  const t = schema.type;
  const ok = t === 'array' ? Array.isArray(v) : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : t === 'integer' ? Number.isInteger(v) : typeof v === t;
  if (!ok) { errs.push(`${p} is not ${t}`); return errs; }
  if (schema.enum && !schema.enum.includes(v)) errs.push(`${p} has another value`);
  if (t === 'object') {
    for (const k of schema.required || []) if (!(k in v)) errs.push(`${p}.${k} is missing`);
    for (const [k, s] of Object.entries(schema.properties || {})) if (k in v) errs.push(...validate(s, v[k], `${p}.${k}`));
  }
  if (t === 'array' && schema.items) v.forEach((x, i) => errs.push(...validate(schema.items, x, `${p}[${i}]`)));
  return errs;
}
