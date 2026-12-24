/** Title with the searched words marked (S4). */
export function Highlight({ text, words }: { text: string; words: string[] }) {
  const parts = words
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!parts.length) return <>{text}</>;
  const re = new RegExp(`(${parts.join("|")})`, "gi");
  return (
    <>
      {text.split(re).map((piece, n) =>
        n % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one string, never reordered
          <mark key={n} className="rounded-sm bg-yellow-200/70 text-inherit dark:bg-yellow-500/30">
            {piece}
          </mark>
        ) : (
          piece
        ),
      )}
    </>
  );
}
