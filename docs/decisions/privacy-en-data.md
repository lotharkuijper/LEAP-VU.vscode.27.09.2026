# Privacy, leerdata en analytics

Besluiten en werking van LEAP op dit gebied, zoals ze in de oude CLAUDE.md stonden. Geen instructies die altijd gelden, maar naslag: lees dit als je aan dit onderdeel werkt, en werk het bij als een besluit verandert.

## Privacy, learning-data integrity and own data

Why: students who know the teacher reads along ask different questions. Privacy is a condition for learning, and a medal must mean what it seems to mean.

### Privacy: what teachers may see (decided 2026-10-08)
- A teacher may ONLY see:
  - who is in their own course(s);
  - who is in which project group within those courses (`/api/projects/:id/groups-overview`; names only).
- No teacher access to:
  - learning journals (also not the learning overview: only the student makes and shares it, see `docs/decisions/leren-met-ai.md`);
  - quiz attempts, scores and answers;
  - "Ik leg uit" explanations;
  - project sessions;
  - group chats and persona conversations;
  - feedback, badges and relationship (verstandhouding);
  - files uploaded by groups;
  - profiles outside their own courses;
  - the individual learning level of a student (only the distribution).
- The exceptions are things a student deliberately shares: Studiecafé posts and submitted project products.
- Group content is for group members and LEAP admins only. In the server use `isLeapAdmin(profile)` plus membership (`server/lib/auth.js`, `isGroupMember` in `server/projects/access.js`), never `isStaffForCourse` for group content. In the database: migration `20261008100000_teacher_privacy` (rollback in `supabase/rollback/`).
- `server/__tests__/teacherPrivacy.test.js` guards this.
- Image exercises (2026-11-21): a student's attempts (`image_exercise_attempts`: answers, LEAP's feedback, found features, hints) are server-only (RLS on, no policies, REVOKE from anon/authenticated). The play routes only ever act on the logged-in user's own attempt; no teacher route reads attempts. They are in the student's own export (My data) and disappear with the photo, the course or the account (ON DELETE CASCADE). Totals for the teacher, if added later, follow the analytics rules (aggregates, k ≥ 5).
- Roles can only be changed by an admin or the server (trigger `pr_guard_profile_role`). The e-mail address in `profiles` can only be changed by an admin or the server (migration `20261030100000_security_hardening`).
- Analytics are aggregates only (k ≥ 5); see `docs/decisions/privacy-en-data.md`.

### Learning data integrity (2026-10-09)
- The browser writes journal entries and learning levels directly, so the database guards them (migration `20261009120000_learning_data_integrity`, with rollback). Quiz attempts are written by the server since 2026-11-12 (`20261112200000_quiz_sessions` removed the students' insert rule; see `docs/decisions/leren-met-ai.md`); the guards below stay:
  - The course must be usable by the user (`leap_can_use_course`).
  - Quiz scores are recomputed by the trigger `quiz_attempt_rescore`: multiple choice against the answer key, open answers clamped to 0–100.
  - Attempts cannot be updated afterwards; students may delete their own.
  - Students cannot update journal entries. Never add a browser-side `.update()` on these tables; `server/__tests__/learningIntegrity.test.js` checks this.
- "Ready for a higher level?" only counts tutor turns the server signed (`turnSignature` / `countVerifiedPriorStudentMessages` in `server/chat/readiness.js`; HMAC in `server/lib/turnSigning.js` with `LEAP_TURN_SECRET` or a key derived from the service-role key). The client keeps the signature on the assistant message (`sig`, stored in `retrieved_context.turnSig`). It is stripped before messages go to the model.
- Teacher analytics average per student first (`perStudentAverage`, `server/analytics/aggregate.js`), so many attempts by one student cannot dominate.
- Achievements are written only by the server (see `docs/decisions/leren-met-ai.md`).

### Deleting a course leaves no traces (2026-12-16, product owner)
- Only a LEAP admin deletes a course (`server/courses/courseRemoval.js`). Everything goes in one transaction: folders and files, concepts, projects, members, and also the students' chats, quiz attempts and journal entries of that course. The dialog shows the numbers first. Storage files are removed after the commit; a path still used by another document stays.
- Tables with `course_id … ON DELETE SET NULL` (concepts, conversations, quiz_attempts, learning_journal_entries, projects) do not disappear by themselves and must be deleted in `purgeCourse`. Loose concepts also blocked deleting a second course with the same concept names (unique name without a course). `server/__tests__/courseCleanup.test.js` fails when a migration adds such a table and `purgeCourse` does not handle it. Prefer `ON DELETE CASCADE` for new tables.
- Which folders belong to a course is decided by `ownedCourseFolderIds` (`server/courses/courseFolders.js`), through the assignments and not only the folder name; a folder that another course also uses stays, and so does a course folder that carries another course's name or holds its folders. When in doubt a folder stays.
- Creating a course first clears what an older deletion left under the same name (`clearLeftoversOfName`). It only exists for courses deleted before 2026-12-16 and can go once those leftovers are cleaned up. A folder in use, or a folder someone made by hand that holds files, is never removed: the admin gets a message instead.
- Admins clean up older leftovers in Beheer → Cursussen (`CourseLeftoversPanel`, `server/courses/courseLeftovers.js`): LEAP counts first, the admin chooses per kind. Only numbers are shown, plus folder and concept names. Journal entries without a course are only counted, never removed: a student may have written them outside a course. Concepts without a course marker are shared by all courses and are only counted too. Remove this panel once production is clean.

### Auth and profile cache
- Every `callerClient.auth.getUser()` goes through `userCache.getUser(authHeader, …)`, and every `profiles.select('role, email')` by id goes through `profileCache.get(id, loadProfileRoleEmail)` (instances in `server/lib/auth.js`, cache in `server/lib/authCache.js`).
  - TTL is 30 s and never runs past the token's `exp`.
  - Failures are not cached, and the cache is off in tests.
  - After deleting a user, call `userCache.forgetUser(id)` and `profileCache.invalidate(id)`.
  - `server/__tests__/authCache.test.js` fails on a new uncached copy.

### My data (own data)
- My data (`/my-data`, `server/account/myData.js`, routes `/api/me/export` and `/api/me/delete-account`): download everything as JSON, a printable learning record (`src/lib/learningDossier.ts`), and self-service account deletion (confirm with own email; not for admins).
  - New tables with a user column must be listed in `EXPORT_SOURCES` or `NOT_EXPORTED`; `server/__tests__/myData.test.js` checks this.

### Opinion about LEAP (2026-12-21, product owner)
- On the Dashboard (bottom left) students and teachers can give one smiley per calendar month (not good / okay / good). Only after that click, and only if they want, a short questionnaire follows: four statements on a 1–5 scale, which parts they use, and an open comment. The window never opens by itself.
- Table `leap_feedback` (server only: RLS on, no policies, revoked for anon/authenticated). `user_id` is kept only to allow one vote per month, to let users complete their own vote, for My data and for deleting with the account. No course is stored.
- Only the LEAP administrator sees the overview (Beheer → Feedback), without names or user ids. Teachers never see it; they have their own analytics. A comment may be used outside LEAP (for example to convince boards) only when its writer ticked "may be quoted".
- Not research data: research goes through focus groups with consent. Code: `server/feedback/leapFeedback.js`, tests `server/__tests__/leapFeedback.test.js`.

## Analytics and token budget

### Analytics (tab "Analytics", since 2026-10-09)
- A deliberately LOOSE module, so it can be removed as one piece. Server code lives in `server/analytics/`, frontend in `src/features/analytics/`. The header of `server/analytics/index.js` lists every touchpoint elsewhere: one import and one `installAnalytics(…)` call in `server/index.js`, `purpose: 'tutor_chat'` in `sendChatMessage` (`src/services/llm.service.ts`), the tab in `AdminPage`, `ADMIN_SECTIONS`, the help ids and the locale keys. Do not call analytics code from other modules; `server/__tests__/analytics.test.js` checks that `server/index.js` touches it only through that one import and call, and that no other server module touches it.
- Only aggregates, never people:
  - The table `analytics_counters` holds counters per (week, course, kind, key) with no user ids, no timestamps and no question text. Migration `20261009100000_analytics_counters`, rollback in `supabase/rollback/`.
  - Quiz figures are computed live from `quiz_attempts` and hidden below `K_MIN` = 5 distinct students (per concept, per course and per week) (`server/analytics/aggregate.js`).
  - Teacher analytics average per student first (`perStudentAverage`), so many attempts by one student cannot dominate.
- Measuring happens in one middleware (requests, duration, 5xx errors) and a wrapper around global `fetch` (Azure OpenAI `usage` tokens, attributed to the running request via AsyncLocalStorage). Tutor-chat questions are matched against concept names and aliases in memory, and only the concept name is counted. Measuring must never break a request: every hook is wrapped in try/catch, and a missing table pauses writing.
- Teachers see the concept thermometer for their own course (`isStaffForCourse`). Platform health and costs are for LEAP admins only.
- Per day (2026-11-25, product owner): table `analytics_daily` (migration `20261125100000_analytics_daily`, rollback in `supabase/rollback/`), the same counters per Amsterdam calendar day, still without user ids. Only tokens and active users/students go there; the weekly table keeps the weekly counters.
  - "Active" = did something (a non-GET request that succeeded); opening a page does not count. Who was active is deduplicated only in server memory (`bumpOnce`), never stored; after a restart someone can be counted twice that day.
  - Only users whose login the server verified (`authUser`) are counted, never an id read from an unverified token; otherwise someone could fake activity and difference out one student.
  - The role comes from `course_members.member_role` (fallback course: `profiles.last_active_course_id`), cached in memory for 10 minutes. Only `student` counts as a student.
- What teachers see (`/api/analytics/courses/:id/usage` and the thermometer): active students per day and per week (also as a share of enrolled students), students per part per week, the share of actions per part, Ik leg uit per concept, achievements per kind and per week, active project groups per week (only if the course has ≥ k groups). Every number about students is hidden below `K_MIN` AND when it is within `K_MIN` of the total ("everyone" or "all but 2" also reveals individuals). Ik leg uit and quiz averages (also in the thermometer) are rounded to 10 points, so switching the period cannot recover one student's score.
- What the admin sees (cost view): tokens per day (whole LEAP or one course), grouped as students / teacher preparation / background / other, a euro estimate with a price kept only in the browser, tokens per course, and active users per day. In the one-course view the number of active students per day is also hidden below `K_MIN`.
- The tab also shows the learning-level distribution (`LearningLevelsAdminTab`, since 2026-10-26). It does not belong to the module: `AdminPage` passes it in as the `levels` prop; when the module is removed, render it directly in `AdminPage`. Cursus-info (Dashboard block: text, banner, downloads) is no admin tab: it opens from Openstellen → Cursus for the active course (`CourseInfoDialog`); old `?tab=course_info` / `?tab=learning_levels` links are redirected.

### Token budget for open registration (2026-10-28)
- Only accounts that came in through open registration (`open_accounts`, marked by `onOpenRegistration` → `markOpenAccount` after signUp; backfill in the migration) have a budget. VU, Canvas and invited accounts are never limited. Code: `server/account/tokenBudget.js` (one `installTokenBudget` call in `server/index.js`, after analytics), migration `20261028100000_token_budget` (+ rollback).
- Estimate: one hour of intensive work ≈ 180,000 tokens (`TOKENS_PER_HOUR`). Default weekly budget = 14 hours (2,520,000), daily limit a third of it (840,000); emergency brake for all open accounts together 100M/week, with an admin mail at 80% and 100%; mail when ≥20 open registrations arrive within an hour. Admin changes these in Beheer → Instellingen (`TokenBudgetPanel`, `__token_budget__` in chatbot_prompts, logged in `leap_setting_changes`); the admin sees totals only, never per person.
- Measured with its own fetch wrapper (Azure OpenAI `usage`, attributed via its own AsyncLocalStorage; analytics stays a separate module) into `token_usage` (per user per Amsterdam day, via `leap_add_token_usage`). Only the AI routes in `AI_PATHS` are blocked (429 `code: 'tokenBudget'`); closing, saving and submitting work is never blocked but is counted. Never block on doubt or a missing table.
- Students see their use in percentages (`TokenBudgetBadge` in the chat toolbar and on the Dashboard, `GET /api/me/token-budget`). Disposable e-mail domains are refused at open registration (`isDisposableEmail`, `server/courses/enrollment.js`), max 10 registrations per IP per hour.
- Tests: `server/__tests__/tokenBudget.test.js`.
- A new AI route must be added to `AI_PATHS`, or open accounts can use it without a budget.
