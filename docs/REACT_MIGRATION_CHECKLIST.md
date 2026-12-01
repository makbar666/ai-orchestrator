# React dashboard migration checklist

The legacy dashboard remains the authenticated fallback until the listed flows have parity verification.

## Existing routes and interactions

- [x] Login code request, login, session restore, and logout (mock API)
- [x] Overview metrics and recent activity
- [x] Allowed repositories and GitHub issue list
- [x] Ticket create/edit, confirmation, scheduling, and backlog actions
- [x] Content research idea create/edit/delete, schedule/backlog/run, results, and review decisions
- [x] Content production idea create/edit/delete, schedule/backlog/run, results, and review decisions
- [x] Image generation, multiple image variations, carousel navigation, and image review decisions
- [x] Master visual references, private uploads, Vision model test, and reference analysis
- [x] AI commands, model selection, pause/resume/stop, and status responses
- [x] Git review, diff, commit, push, pull request, close, save, and revision flows (mock API)
- [x] Execution logs and latest result
- [x] Telegram settings and save/apply
- [x] Responsive sidebar and Indonesian labels

## Migration and verification

- [x] React + Vite + TypeScript frontend in `frontend/`
- [x] Reuse same-origin Bun API, session cookie, and CSRF token
- [x] Serve production assets from Bun; retain authenticated legacy fallback at `/legacy`
- [x] Typecheck frontend and backend
- [x] Build Vite production bundle
- [x] Manually verify authentication, protected routes, API, scheduling, approvals, private uploads, image previews, and carousel navigation with mock API responses
- [x] Switch `/` to React after feature parity was confirmed

## Baseline

Migration source is synchronized with `origin/main` at `c2cee29d52d955f7e05e1aa3684acefbcd4e1a62`, the head SHA of the latest successful production workflow run inspected on 2026-12-01.
