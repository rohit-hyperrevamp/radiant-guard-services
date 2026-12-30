import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PeoplePicker } from "@/components/office-expenses/OrderDialog";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorText } from "@/lib/form-copy";
import { OFFICE_EXPENSE_QK, setHandler, type ExpenseHandlers, type ExpensePerson } from "@/lib/office-expenses";

const JOBS = [
  { key: "add" as const, title: "Can add expenses", text: "They get Expenses in their menu and on their dashboard, order from vendors and attach the bills.", none: "Nobody can add expenses now." },
  { key: "supervisor" as const, title: "Supervisor", text: "They see everyone's expenses and get a notice for every order and bill. Changing the supervisor also moves the open orders.", none: "Nobody is informed now. Choose at least one person." },
];

/** Who may add expenses and who takes care of them. Each change saves at once; Access Control shows the same switches. */
export function HandlersDialog({ value, onClose, onChanged }: { value: ExpenseHandlers; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (v: { person: ExpensePerson; job: "add" | "supervisor"; on: boolean }) => setHandler(v.person.id, v.job, v.on),
    onSuccess: (fresh, v) => {
      qc.setQueryData([...OFFICE_EXPENSE_QK, "handlers"], fresh);
      toast.success(v.job === "add" ? `${v.person.name} ${v.on ? "can now add expenses" : "can no longer add expenses"}` : `${v.person.name} is ${v.on ? "now" : "no longer"} the supervisor`);
      onChanged();
    },
    onError: (e) => toast.error(errorText(e, "Could not save the change")),
  });
  const change = (job: "add" | "supervisor", before: ExpensePerson[], after: ExpensePerson[]) => {
    const added = after.find((p) => !before.some((b) => b.id === p.id));
    const removed = before.find((p) => !after.some((a) => a.id === p.id));
    if (added) set.mutate({ person: added, job, on: true });
    else if (removed) set.mutate({ person: removed, job, on: false });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !set.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Who handles expenses</DialogTitle>
          <DialogDescription>Changes save at once. Leadership and admins always see everything.</DialogDescription>
        </DialogHeader>
        <div className="space-y-6">
          {JOBS.map((j) => (
            <section key={j.key} aria-label={j.title} className="space-y-2">
              <h3 className="text-sm font-medium">{j.title}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">{j.text}</p>
              <PeoplePicker value={value[j.key]} disabled={set.isPending} onChange={(after) => change(j.key, value[j.key], after)} />
              {!value[j.key].length && <p className="text-xs font-medium text-warning">{j.none}</p>}
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
