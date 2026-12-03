import { describe, it, expect } from 'vitest';
import { difficultyForLevel } from '../quizDifficulty';

describe('difficultyForLevel', () => {
  it('standaardmoeilijkheid volgt het leerniveau', () => {
    expect(difficultyForLevel(null)).toBe('easy');
    expect(difficultyForLevel(1)).toBe('easy');
    expect(difficultyForLevel(3)).toBe('medium');
    expect(difficultyForLevel(5)).toBe('hard');
  });
});
