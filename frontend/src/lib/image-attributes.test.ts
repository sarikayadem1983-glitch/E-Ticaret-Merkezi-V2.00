import { describe, expect, it } from 'vitest';
import { applyBody, draftFrom, type ImageAttributes } from './image-attributes';

const result: ImageAttributes = {
  color: { value: 'Kırmızı', confidence: 0.91, lowConfidence: false },
  material: { value: 'Pamuk', confidence: 0.4, lowConfidence: true },
  category: { suggestedName: 'Tişört', matchedCategoryId: 'c1', confidence: 0.8, lowConfidence: false },
  warnings: [],
};

describe('image attribute suggestions', () => {
  it('preselects only confident values', () => {
    const draft = draftFrom(result);
    expect([draft.color.use, draft.material.use, draft.useCategory]).toEqual([true, false, true]);
  });

  it('sends only the selected fields, with confirm', () => {
    expect(applyBody('p1', draftFrom(result))).toEqual({
      productId: 'p1',
      confirm: true,
      categoryId: 'c1',
      color: 'Kırmızı',
      appendToDescription: true,
    });
  });

  it('is null when nothing is selected or the values are blank', () => {
    const draft = draftFrom(result);
    expect(applyBody('p1', { ...draft, useCategory: false, color: { use: true, value: '  ' } })).toBeNull();
  });

  it('never selects a category that matches no existing one', () => {
    const draft = draftFrom({ ...result, category: { ...result.category, matchedCategoryId: null } });
    expect(draft.useCategory).toBe(false);
    expect(applyBody('p1', { ...draft, useCategory: true })).not.toHaveProperty('categoryId');
  });
});
