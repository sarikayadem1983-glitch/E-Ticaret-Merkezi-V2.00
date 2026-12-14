import { describe, expect, it } from 'vitest';
import { type ChannelAttribute, valueEntries } from './trendyol-listing';

const attribute = (id: string, values: string[] = []): ChannelAttribute => ({
  id,
  name: id,
  required: true,
  variesByVariant: false,
  allowCustom: values.length === 0,
  allowedValues: values.map((v) => ({ externalId: v, name: v })),
  mappedAttributeId: null,
});

describe('valueEntries', () => {
  it('sends listed values by id, free text as text, and drops empty fields', () => {
    const current = (a: ChannelAttribute) => ({ color: '10', note: ' pamuk ', empty: '  ' })[a.id] ?? '';
    expect(
      valueEntries([attribute('color', ['10']), attribute('note'), attribute('empty')], current),
    ).toEqual([
      { channelAttributeId: 'color', valueExternalId: '10' },
      { channelAttributeId: 'note', value: 'pamuk' },
    ]);
  });
});
