/** Originals that BarnDog replaced with a workspace asset, each with a way back. */
import { Button } from "@/components/ui/button";
import { confirm } from "./dialogs";
import { useRun } from "@/lib/actions";
import type { Output } from "@/lib/api";
import { kinds, toolNames } from "@/lib/labels";
import { useRoute } from "@/lib/queries";

type Restorable = Output<"listRestorable">[number];

export function SetAside() {
  const run = useRun();
  const originals = useRoute("listRestorable", {});
  // Adopted ones are listed with the adoption they came in.
  const replaced = originals.data?.filter((item) => item.replacedBy) ?? [];

  if (!replaced.length) {
    return null;
  }

  const restore = async (item: Restorable) => {
    const tools = toolNames(item.harnesses);
    const yes = await confirm({
      title: `Restore your ${item.name}?`,
      description: `It goes back to ${tools}, and the one from ${item.replacedBy} is disabled on this machine.`,
      confirm: "Restore",
    });

    if (yes) {
      await run(
        "restoreOriginal",
        { name: item.key },
        {
          pending: `Restoring ${item.name}…`,
          done: `Your ${item.name} is back in ${tools}`,
          expected: true,
          notes: (output) =>
            output.disabled.map(
              ({ name, origin }) => `${name} from ${origin} is disabled.`,
            ),
        },
      );
    }
  };

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-medium">Replaced by BarnDog's copy</h2>
        <p className="text-sm text-muted-foreground">
          You chose the workspace's over these. BarnDog keeps yours as a backup.
        </p>
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {replaced.map((item) => (
          <li key={item.key} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                {item.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {kinds[item.kind].one} from {toolNames(item.harnesses)},
                replaced by the one from {item.replacedBy}
              </span>
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void restore(item)}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
