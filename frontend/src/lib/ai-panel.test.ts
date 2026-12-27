import { describe, expect, it } from 'vitest';
import { AI_PANEL_LABEL, aiPanelUrl } from './ai-panel';

describe('AI store panel link', () => {
  it('is named as the user sees it', () => {
    expect(AI_PANEL_LABEL).toBe('AI Mağaza Yönetim Paneli');
  });

  it('returns a valid http(s) address', () => {
    expect(aiPanelUrl('http://localhost:3001/')).toBe('http://localhost:3001/');
    expect(aiPanelUrl(' https://panel.example.com ')).toBe('https://panel.example.com/');
  });

  it('hides the link when the address is missing or unsafe', () => {
    for (const raw of [undefined, '', '   ', 'localhost:3001', '/panel', 'javascript:alert(1)'])
      expect(aiPanelUrl(raw)).toBeNull();
  });
});
