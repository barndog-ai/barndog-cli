import { Button } from "@/components/ui/button";
import { kinds, type AssetKind } from "@/lib/labels";
import { navigate } from "@/lib/router";

/** The other way to get an asset into BarnDog: Adopt, showing just this kind. */
export function AdoptLink({
  kind,
  onLeave,
  disabled,
}: {
  kind: AssetKind;
  onLeave: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="link"
      className="px-0 sm:mr-auto"
      disabled={disabled}
      onClick={() => {
        onLeave();
        navigate(`/adopt?kind=${kind}`);
      }}
    >
      Take over {kinds[kind].many} your tools already have
    </Button>
  );
}
