// Regels over cursusbestanden die stap 1 (Bestanden) en stap 2 (Verwerking) delen.
import type { CourseFile, Purpose } from '../services/course-files.service';

/** Leerstof of cursusinformatie: wordt ingelezen tot fragmenten. */
export const isRagFile = (f: CourseFile) => f.purpose === 'course_material' || f.purpose === 'course_info';

const nameKey = (name: string | null) => (name || '').trim().toLowerCase();

/** Het bestand dat al in de cursus staat met dezelfde naam én hetzelfde doel. */
export const findExisting = (files: CourseFile[], name: string, purpose: Purpose) =>
  files.find((f) => !f.isWeb && f.purpose === purpose && nameKey(f.filename) === nameKey(name));

/** Niet bruikbaar voor de AI: mislukt, nog bezig, of klaar zonder fragmenten. */
export const needsAttention = (f: CourseFile, chunks: number) => f.processing_status !== 'completed' || chunks === 0;

/** Een pdf van vóór de paginanummers; opnieuw inlezen voegt ze toe. */
export const missesPages = (f: CourseFile, stat?: { chunks: number; hasPageData: boolean }) =>
  f.processing_status === 'completed' && !!stat && stat.chunks > 0 && !stat.hasPageData && /\.pdf$/i.test(f.filename || '');
