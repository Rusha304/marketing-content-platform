import type { DesiredAction, FactAttributeName, Objective } from "@/lib/campaigns/model";
import type { ChecklistField } from "@/lib/facts/placeholders";

/**
 * Which details a campaign needs, by objective and desired action. A
 * requirement is met by any one of its alternatives; when none is available
 * its field is missing and must be confirmed by a person.
 */
interface Requirement {
  field: ChecklistField;
  anyOf: (FactAttributeName | "target_link")[];
}

const BY_OBJECTIVE: Record<Objective, Requirement[]> = {
  promotion: [
    { field: "price", anyOf: ["price", "discount"] },
    { field: "promo_end_date", anyOf: ["promo_end_date"] },
    { field: "terms", anyOf: ["terms"] },
  ],
  launch: [{ field: "feature", anyOf: ["feature"] }],
  event: [
    { field: "promo_start_date", anyOf: ["promo_start_date"] },
    { field: "location", anyOf: ["location"] },
  ],
  awareness: [],
};

const BY_ACTION: Record<DesiredAction, Requirement[]> = {
  // A way to buy: a link, contact details or a shop to visit. A price alone is not one.
  buy: [{ field: "link", anyOf: ["target_link", "contact", "location"] }],
  book: [{ field: "contact", anyOf: ["target_link", "contact"] }],
  quote: [{ field: "contact", anyOf: ["target_link", "contact"] }],
  contact: [{ field: "contact", anyOf: ["target_link", "contact"] }],
  visit: [
    { field: "location", anyOf: ["location"] },
    { field: "hours", anyOf: ["hours"] },
  ],
  learn_more: [{ field: "link", anyOf: ["target_link"] }],
  sign_up: [{ field: "link", anyOf: ["target_link"] }],
};

/** The fact attributes that can give a required detail ("price" is given by a price or a discount). */
export function alternatives(objective: Objective, action: DesiredAction, field: ChecklistField): FactAttributeName[] {
  return (requirements(objective, action).find((requirement) => requirement.field === field)?.anyOf ?? []).filter(
    (option): option is FactAttributeName => option !== "target_link",
  );
}

export function requirements(objective: Objective, action: DesiredAction): Requirement[] {
  const all = [...BY_OBJECTIVE[objective], ...BY_ACTION[action]];
  return all.filter((requirement, i) => all.findIndex((other) => other.field === requirement.field) === i);
}

/** The required details that neither the facts nor the campaign form provide. */
export function missingFields(
  objective: Objective,
  action: DesiredAction,
  facts: { attribute: FactAttributeName }[],
  targetLink: string | null,
): ChecklistField[] {
  const have = new Set<FactAttributeName | "target_link">(facts.map((fact) => fact.attribute));
  if (targetLink) have.add("target_link");
  return requirements(objective, action)
    .filter((requirement) => !requirement.anyOf.some((option) => have.has(option)))
    .map((requirement) => requirement.field);
}
