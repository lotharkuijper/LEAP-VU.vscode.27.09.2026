// Hoe groot een casus is (gedeeld met de frontend: src/pages/QuizPage.tsx).

/** Meer begrippen passen niet geloofwaardig in één verhaal. */
export const MAX_CASE_CONCEPTS = 5;
export const MIN_CASE_STEPS = 2;
const SINGLE_CONCEPT_STEPS = 3;

/** Eén vraag per begrip; bij één begrip drie vragen vanuit verschillende invalshoeken. */
export const caseStepCount = (conceptCount) => (conceptCount === 1 ? SINGLE_CONCEPT_STEPS : conceptCount);
