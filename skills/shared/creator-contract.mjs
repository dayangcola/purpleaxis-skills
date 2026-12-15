// Local preview only. No draft can grant access, verify a claim or establish a payee.
import { CliError, digest } from "./workspace.mjs";
import { shape } from "./journal-schema.mjs";
import { text, id, tags, tag, sample, list } from "./specialty-schema.mjs";

export const money = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 100000000;
export function creatorPreview(draft) {
  if (
    !shape(draft, {
      name: text,
      domain: tag,
      tasks: tags,
      languages: tags,
      regions: tags,
      limits: text,
      samples: list((s) => sample(s) && s.public),
      example_question: text,
      refuse_question: text,
      summary_refs: list(id),
      price_units: money,
    }) ||
    new Set(draft.summary_refs).size !== draft.summary_refs.length ||
    draft.samples.some((s) => !draft.tasks.includes(s.task)) ||
    draft.example_question.trim() === draft.refuse_question.trim()
  )
    throw new CliError(
      "INVALID_DRAFT",
      "请核对专长、公开样例、允许归纳的资料编号及模拟价格。不要传入私有原文或凭证。",
    );
  const { summary_refs, example_question, refuse_question, price_units, ...fields } = structuredClone(draft);
  return {
    visitor: { ...fields, pricing: price_units === 0 ? "free" : "paid" },
    questioner: { price_units, currency: "DEMO", follow_ups: 0, failed_seat_units: 0 },
    creator_only: { summary_refs, example_question, refuse_question },
    model_access: "approved_summaries_only",
    fingerprint: digest(JSON.stringify(draft)),
    published: false,
    charged: false,
  };
}
