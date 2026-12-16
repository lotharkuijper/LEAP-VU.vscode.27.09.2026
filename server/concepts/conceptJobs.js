// Lopende en pas afgeronde begrippenzoektochten (server/concepts/routes.js).
// Ze leven in het geheugen van dit proces en verdwijnen bij een herstart.
export const conceptJobs = new Map();

/** Loopt er nu een begrippenzoektocht voor deze cursus? (Eén taak per cursus.) */
export const conceptSearchRunning = (courseId) =>
  [...conceptJobs.values()].some((j) => j.courseId === courseId && j.status === 'running');
