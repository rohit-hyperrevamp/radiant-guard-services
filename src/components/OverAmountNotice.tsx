import { TriangleAlert } from "lucide-react";

const inr = (n: number) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Small amber tag beside a status: more was paid / recovered than was owed. */
export function OverAmountTag({ amount, word }: { amount: number; word: "paid" | "recovered" }) {
  if (!(amount > 0)) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300"
      title={`${inr(amount)} more was ${word} than was owed`}
    >
      <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden /> {inr(amount)} extra {word}
    </span>
  );
}

/** One line above the register, only when some line went over; "Show" opens those lines. */
export function OverAmountNotice({
  count,
  amount,
  word,
  onShow,
}: {
  count: number;
  amount: number;
  word: "paid" | "recovered";
  onShow: () => void;
}) {
  if (!count) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
    >
      <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0">
        {count.toLocaleString("en-IN")} {count === 1 ? "line has" : "lines have"} {inr(amount)} more{" "}
        {word} than owed. Please check.
      </span>
      <button type="button" className="font-semibold underline underline-offset-2" onClick={onShow}>
        Show
      </button>
    </div>
  );
}
