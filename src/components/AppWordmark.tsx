import logoUrl from "../../public/logo.svg?url";

/**
 * The MondayQuest wordmark: "Monday" + logo + "uest", with the logo taking
 * the place of the Q and "uest" tinted violet to match the ring gradient.
 * Rendered as a page-title heading child.
 *
 * Sizing: the logo is h-7 w-7 (28px) — exactly the text-xl line height — so
 * the title row keeps the same height as a plain text title and stays
 * top-aligned with the header action buttons (also 28px tall). The icon
 * carries ~15% internal padding in its viewBox, so the negative margin
 * (-mx-0.5) pulls the neighboring letters in to normal letter spacing —
 * the wordmark reads as one word, not three tokens.
 *
 * Accessibility: the wrapper is a single img-named unit ("MondayQuest") and
 * the visual pieces are hidden, so the heading's accessible name is the full
 * wordmark, not "Monday uest".
 */
export function AppWordmark() {
  return (
    <span role="img" aria-label="MondayQuest" className="flex items-center">
      <span aria-hidden="true">Monday</span>
      <img
        src={logoUrl}
        alt=""
        width={28}
        height={28}
        aria-hidden="true"
        className="-mx-0.5 h-7 w-7 shrink-0"
      />
      <span aria-hidden="true" className="text-violet-400">
        uest
      </span>
    </span>
  );
}
