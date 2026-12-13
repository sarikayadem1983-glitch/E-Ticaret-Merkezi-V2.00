/** AIU-02: the reviewable form of an image attribute suggestion. */

interface Scored {
  value: string | null;
  confidence: number;
  lowConfidence: boolean;
}

export interface ImageAttributes {
  color: Scored;
  material: Scored;
  category: {
    suggestedName: string | null;
    matchedCategoryId: string | null;
    confidence: number;
    lowConfidence: boolean;
  };
  warnings: string[];
}

export interface AttributeDraft {
  color: { use: boolean; value: string };
  material: { use: boolean; value: string };
  categoryId: string | null;
  useCategory: boolean;
}

const field = (s: Scored) => ({ use: !!s.value && !s.lowConfidence, value: s.value ?? '' });

export function draftFrom(r: ImageAttributes): AttributeDraft {
  return {
    color: field(r.color),
    material: field(r.material),
    categoryId: r.category.matchedCategoryId,
    useCategory: !!r.category.matchedCategoryId && !r.category.lowConfidence,
  };
}

/** Body of the apply call, or null when the user selected nothing usable. */
export function applyBody(productId: string, d: AttributeDraft) {
  const color = d.color.use ? d.color.value.trim() : '';
  const material = d.material.use ? d.material.value.trim() : '';
  const categoryId = d.useCategory ? d.categoryId : null;
  if (!color && !material && !categoryId) return null;
  return {
    productId,
    confirm: true,
    ...(categoryId ? { categoryId } : {}),
    ...(color ? { color } : {}),
    ...(material ? { material } : {}),
    ...(color || material ? { appendToDescription: true } : {}),
  };
}
