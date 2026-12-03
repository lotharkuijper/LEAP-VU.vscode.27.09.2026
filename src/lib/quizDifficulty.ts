// Standaardmoeilijkheid van de quiz bij het leerniveau van de student.

/** Standaardmoeilijkheid bij een leerniveau (1–5): de student kan altijd zelf kiezen. */
export function difficultyForLevel(level: number | null | undefined): 'easy' | 'medium' | 'hard' {
  if (!level || level <= 2) return 'easy';
  if (level === 3) return 'medium';
  return 'hard';
}
