# Plan: 2-Column Compact Quest Cards

**Goal:** Show more games per screen on the Pile of Shame (backlog) page. Currently cards use `aspect-video` covers which are huge on mobile — barely one card visible. Switch to a 2-column grid with compact cards showing less information (voting info lives on the vote page / scoreboard).

**User picked:** 2-column grid, less info per card.

## Design

Current card (`GamesGameCard.tsx`):
- Full-width `aspect-video` cover image
- Title below cover
- Score bar + breakdown badge
- Trailer/RAWG links
- Vote status

New compact card:
- 2-column grid (`grid-cols-2 gap-3`)
- Smaller cover (maybe `aspect-square` or fixed height)
- Title (line-clamp-2)
- Score number + minimal breakdown (just the number, not the full bar)
- Status badge overlaid on cover
- Tap → game detail page for full info

## Tasks

### Task 1: Create compact card variant
- Add `GamesGameCardCompact` or add a `compact` prop to `GamesGameCard`
- 2-column grid layout in `backlog.tsx`
- Smaller cover image (test `aspect-square` vs fixed `h-32`)
- Title + score number only (no score bar, no breakdown badge, no trailer links)
- Status badge overlaid on cover (already exists)

### Task 2: Update backlog page
- Change from single-column `space-y-4` to `grid grid-cols-2 gap-3`
- Use compact card variant
- Keep section headers ("Added this round" / "The older backlog")

### Task 3: Add search/filter
- Add a search input at the top of the backlog page
- Filter games by title (client-side, case-insensitive)
- Show "no results" state when filter matches nothing
- Clear button to reset

### Task 4: Verify
- Build + e2e
- Manual check: 2-column layout looks good on various screen sizes
- Search filters correctly
- Tap card → navigates to detail page

## Files
- `src/components/GamesGameCard.tsx` — add compact variant
- `src/routes/backlog.tsx` — 2-column grid + search input
- Possibly `src/components/GamesSearchFilter.tsx` — new component for search

## Constraints
- Voting info stays on vote page (not duplicated on cards)
- Cards must still be tappable → game detail
- Search is client-side only (no server round-trip)
- Must work with existing `PageHeader` actions area
