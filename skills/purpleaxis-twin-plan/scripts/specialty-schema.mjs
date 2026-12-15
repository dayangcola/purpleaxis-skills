import { validDate } from "./workspace.mjs";
import { shape } from "./journal-schema.mjs";

const text = (v) => typeof v === "string" && v.trim().length > 0 && v.length <= 600;
const id = (v) => text(v) && /^[A-Za-z0-9_-]{1,96}$/.test(v);
const positive = (v) => Number.isSafeInteger(v) && v > 0;
const list = (fn) => (v) => Array.isArray(v) && v.every(fn);
const tag = (v) => text(v) && v.length <= 48 && /^[\p{L}\p{N} _+.-]+$/u.test(v);
const tags = (v) => list(tag)(v) && v.length > 0 && v.length <= 12;
const sample = (s) =>
  shape(s, {
    source_id: id,
    title: text,
    date: validDate,
    task: tag,
    kind: tag,
    public: (v) => typeof v === "boolean",
  });
const entry = (s) =>
  shape(s, {
    twin_id: id,
    specialty_id: id,
    version: positive,
    operator_id: id,
    name: text,
    domain: tag,
    tasks: tags,
    languages: tags,
    regions: tags,
    limits: text,
    status: (v) => ["published", "paused", "unpublished"].includes(v),
    pricing: (v) => ["free", "paid"].includes(v),
    samples: list(sample),
  });
export { text, id, positive, list, tag, tags, sample, entry };
