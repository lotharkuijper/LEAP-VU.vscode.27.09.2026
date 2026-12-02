import { useContentTranslation, type ContentTranslationResult, type TranslatableItem } from './useContentTranslation';

// Begrippen staan één keer in de database, in de taal waarin de docent ze heeft
// gedistilleerd. Deze hook toont ze in de taal die de gebruiker zelf koos: de
// naam (en desgewenst de definitie) wordt bij het tonen vertaald als vakterm
// ('term'-formaat), het origineel blijft de bron. Zie
// docs/decisions/techniek-en-werkwijze.md ("Language and translations").

export interface NamedConcept {
  id: string;
  name: string;
  definition?: string | null;
}

export interface ConceptNames extends ContentTranslationResult {
  /** Naam in de gekozen taal (of het origineel zolang er geen vertaling is). */
  nameOf: (c: { id: string; name: string }) => string;
  /** Definitie in de gekozen taal; alleen gevuld als `withDefinitions` aan staat. */
  definitionOf: (c: { id: string; definition?: string | null }) => string;
  /** Zoekt op de getoonde én de originele naam, zodat beide werken. */
  matches: (c: { id: string; name: string }, query: string) => boolean;
}

export function useConceptNames(concepts: NamedConcept[], { withDefinitions = false } = {}): ConceptNames {
  const items: Record<string, TranslatableItem> = {};
  for (const c of concepts) {
    if (!c?.id) continue;
    items[`name:${c.id}`] = { text: c.name, format: 'term' };
    if (withDefinitions && c.definition) items[`def:${c.id}`] = { text: c.definition, format: 'term' };
  }
  const tr = useContentTranslation(items);
  const nameOf = (c: { id: string; name: string }) => tr.values[`name:${c.id}`] || c.name;
  const definitionOf = (c: { id: string; definition?: string | null }) => tr.values[`def:${c.id}`] || c.definition || '';
  const matches = (c: { id: string; name: string }, query: string) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return nameOf(c).toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
  };
  return { ...tr, nameOf, definitionOf, matches };
}
