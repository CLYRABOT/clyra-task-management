/** Media queries for the Tailwind breakpoints the app's JS layout decisions use. */
export const MEDIA = {
  /** Room for side submenus and two-column popovers. */
  sm: "(min-width: 640px)",
  /** The sidebar sits beside the page instead of over it. */
  md: "(min-width: 768px)",
  /** Room for a comment rail beside a document. */
  xl: "(min-width: 1280px)",
} as const;
