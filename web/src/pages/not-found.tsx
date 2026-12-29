import { CopyCommand } from "@/components/copy-command";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { navigate } from "@/lib/router";

export function NotFoundPage() {
  return (
    <div className="flex flex-col items-start gap-3 py-16">
      <h1 className="text-xl font-semibold">This page doesn't exist</h1>
      <p className="text-sm text-muted-foreground">
        The link may be from an older version of BarnDog.
      </p>
      <Button variant="outline" onClick={() => navigate("/")}>
        Go to the overview
      </Button>
    </div>
  );
}

/** Opened without the run's token: an old tab, or a link typed by hand. */
export function SessionEndedPage() {
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <div className="w-full max-w-sm space-y-4 text-center">
        <Logo className="mx-auto size-10" />
        <h1 className="text-lg font-semibold">
          Open BarnDog from your terminal
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          This page only works with the link{" "}
          <span className="font-medium text-foreground">barndog ui</span>{" "}
          prints, which carries a key for this session. Run it again to get a
          fresh link.
        </p>
        <CopyCommand command="barndog ui" className="text-left" />
      </div>
    </main>
  );
}
