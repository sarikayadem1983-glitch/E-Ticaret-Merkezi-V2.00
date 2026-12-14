/** INT-TY-01b-2: shapes of the channel mapping API used by the listing card. */
export interface ChannelAttribute {
  id: string;
  name: string;
  required: boolean;
  variesByVariant: boolean;
  allowCustom: boolean;
  allowedValues: { externalId: string; name: string }[];
  mappedAttributeId: string | null;
}

export interface Readiness {
  ready: boolean;
  channelCategory: { externalId: string; name: string } | null;
  missing: { code: string; message: string }[];
  values: { channelAttributeId: string; valueExternalId: string | null; value: string }[];
}

export type ValueEntry = { channelAttributeId: string; valueExternalId?: string; value?: string };

/**
 * The full list the backend stores (it replaces the previous one): a listed
 * value goes by id, anything else as free text; empty fields are left out.
 */
export function valueEntries(
  attributes: readonly ChannelAttribute[],
  current: (a: ChannelAttribute) => string,
): ValueEntry[] {
  return attributes.flatMap((a): ValueEntry[] => {
    const text = current(a).trim();
    if (!text) return [];
    return a.allowedValues.some((v) => v.externalId === text)
      ? [{ channelAttributeId: a.id, valueExternalId: text }]
      : [{ channelAttributeId: a.id, value: text }];
  });
}
