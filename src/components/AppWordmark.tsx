import logoUrl from "../../public/logo.svg?url";

/**
 * The MondayQuest wordmark: "Monday" + logo + "uest", with the logo taking
 * the place of the Q. Rendered as a page-title heading child.
 *
 * Sizing: the logo is h-7 w-7 (28px) — exactly the text-xl line height — so
 * the title row keeps the same height as a plain text title and stays
 * top-aligned with the header action buttons (also 28px tall). The icon
 * carries ~15% internal padding in its viewBox, so the small gap-0.5 still
 * reads as letter spacing and the wordmark holds together as one word.
 *
 * Accessibility: the wrapper is a single img-named unit ("MondayQuest") and
 * the visual pieces are hidden, so the heading's accessible name is the full
 * wordmark, not "Monday uest".
 */
export function AppWordmark() {
  return (
    <span role="img" aria-label="MondayQuest" className="flex items-center gap-0.5">
      <span aria-hidden="true">Monday</span>
      <img
        src={logoUrl}
        alt=""
        width={28}
        height={28}
        aria-hidden="true"
        className="h-7 w-7 shrink-0"
      />
      <span aria-hidden="true">uest</span>
    </span>
  );
}
