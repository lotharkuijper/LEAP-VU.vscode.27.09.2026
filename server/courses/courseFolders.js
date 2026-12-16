// Welke mappen horen bij één cursus? Gedeeld door cursus verwijderen
// (courseRemoval.js), cursusmateriaal leegmaken (courseReset.js) en restanten
// opruimen (courseLeftovers.js).
//
// Een cursusmap staat NIET in course_folder_assignments (alleen de submappen),
// en sommige mappen hebben geen ouder ("Gedeeld met studenten", "RAG - <naam>").
// Alleen op de mapnaam zoeken liet daarom mappen en bestanden achter.

import { computeTeacherFolderScope } from '../rag/documentScope.js';

function indexFolders(folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const children = new Map();
  for (const f of folders) {
    if (!f.parent_folder_id) continue;
    if (!children.has(f.parent_folder_id)) children.set(f.parent_folder_id, []);
    children.get(f.parent_folder_id).push(f.id);
  }
  return { byId, children };
}

/** Deze mappen met alles eronder; mappen in `stop` (en wat daaronder zit) niet. */
function withDescendants(startIds, { byId, children }, stop = new Set()) {
  const out = new Set();
  const stack = [...startIds].filter((id) => byId.has(id));
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id) || stop.has(id)) continue;
    out.add(id);
    stack.push(...(children.get(id) || []));
  }
  return out;
}

/**
 * Gekoppelde mappen met alles eronder én alles erboven: een bovenliggende map
 * verwijderen neemt de submappen mee (ON DELETE CASCADE).
 */
function protectedBy(folderIds, index) {
  const out = withDescendants(folderIds, index);
  for (const id of folderIds) {
    let parent = index.byId.get(id)?.parent_folder_id;
    while (parent && !out.has(parent)) {
      out.add(parent);
      parent = index.byId.get(parent)?.parent_folder_id;
    }
  }
  return out;
}

const isShellNamed = (f, name, index) =>
  f.name === name && !!index.byId.get(f.parent_folder_id)?.is_root;

/**
 * Pure: alle mappen die van deze cursus zijn en van geen enkele andere.
 * `courses` = alle cursussen (id, name). Een cursusmap is van een andere cursus
 * als zij die naam draagt, of als er mappen van een andere cursus in staan en zij
 * niet de naam van deze cursus draagt. Uit zo'n map telt alleen mee wat
 * rechtstreeks aan deze cursus is gekoppeld; bij twijfel blijft een map staan.
 */
export function ownedCourseFolderIds({ course, courses, folders, assignments }) {
  const index = indexFolders(folders);
  const own = assignments.filter((a) => a.course_id === course.id).map((a) => a.folder_id);
  const foreign = assignments.filter((a) => a.course_id !== course.id).map((a) => a.folder_id);
  const otherNames = new Set(courses.filter((c) => c.id !== course.id).map((c) => c.name));
  const isOwnShell = (f) => f.folder_type === 'course' && isShellNamed(f, course.name, index);
  const foreignParents = new Set(foreign.map((id) => index.byId.get(id)?.parent_folder_id));
  const foreignShells = new Set(folders
    .filter((f) => f.folder_type === 'course' && !isOwnShell(f) && (otherNames.has(f.name) || foreignParents.has(f.id)))
    .map((f) => f.id));

  const all = withDescendants([
    ...own,
    ...[...computeTeacherFolderScope(own, folders)].filter((id) => index.byId.get(id).folder_type === 'course'),
    ...folders.filter(isOwnShell).map((f) => f.id),
  ], index, foreignShells);
  // Een map weghalen neemt de submappen mee: ook alles boven iets van een ander blijft.
  const keep = protectedBy(foreign, index);
  for (const id of foreignShells) for (let f = index.byId.get(id); f; f = index.byId.get(f.parent_folder_id)) keep.add(f.id);
  return [...all].filter((id) => !keep.has(id) && !index.byId.get(id).is_root);
}

/**
 * Pure: mappen die een eerder verwijderde cursus met deze naam achterliet.
 * Alleen mappen waar geen enkele cursus aan hangt. `blockedBy` = een map met
 * deze naam die in gebruik is; daar blijft LEAP van af.
 */
export function leftoverCourseFolders({ name, folders, assignments }) {
  const index = indexFolders(folders);
  const inUse = protectedBy(assignments.map((a) => a.folder_id), index);
  const shell = folders.find((f) => isShellNamed(f, name, index)) || null;
  if (shell && inUse.has(shell.id)) return { ids: [], shell, blockedBy: shell };
  const rag = folders.filter((f) => f.folder_type === 'rag_sources' && f.name === `RAG - ${name}` && !inUse.has(f.id));
  return { ids: [...withDescendants([shell?.id, ...rag.map((f) => f.id)], index)], shell, blockedBy: null };
}

/**
 * Pure: mappen van cursussen die niet meer bestaan, per boom (map met alles
 * eronder). Alleen cursusmappen zonder cursus met die naam, en losse mappen die
 * LEAP zelf voor een cursus maakte; nooit iets waar nog een cursus aan hangt.
 */
export function orphanCourseFolders({ folders, assignments, courses }) {
  const index = indexFolders(folders);
  const inUse = protectedBy(assignments.map((a) => a.folder_id), index);
  const names = new Set(courses.map((c) => c.name));
  const isOrphan = (f) => {
    if (f.is_root) return false;
    if (f.folder_type === 'course') return !!index.byId.get(f.parent_folder_id)?.is_root && !names.has(f.name);
    if (f.parent_folder_id) return false;
    if (f.folder_type === 'rag_sources') return f.name.startsWith('RAG - ') && !names.has(f.name.slice('RAG - '.length));
    return (f.description || '').includes('purpose:');
  };
  return folders
    .filter(isOrphan)
    .map((f) => [...withDescendants([f.id], index)])
    .filter((ids) => !ids.some((id) => inUse.has(id)));
}

export async function loadFolderTree(client) {
  const folders = await client.query('SELECT id, name, description, parent_folder_id, folder_type, is_root FROM document_folders');
  const assignments = await client.query('SELECT course_id, folder_id FROM course_folder_assignments');
  const courses = await client.query('SELECT id, name FROM courses');
  return { folders: folders.rows, assignments: assignments.rows, courses: courses.rows };
}
