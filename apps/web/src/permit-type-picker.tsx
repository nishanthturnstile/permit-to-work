import { useState } from "react";
import { FilePenLine, Plus, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function PermitTypePicker({
  disabled,
  work,
  vehicle,
}: {
  disabled: boolean;
  work: () => void;
  vehicle: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button id="permit-create-draft" className="permit-new-request" disabled={disabled} />
        }
      >
        <Plus data-icon="inline-start" /> New Permit
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Permit</DialogTitle>
          <DialogDescription>Choose the permit you need.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              work();
            }}
          >
            <FilePenLine data-icon="inline-start" /> Daily Work Permit
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setOpen(false);
              vehicle();
            }}
          >
            <Truck data-icon="inline-start" /> Vehicle Entry Permit
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
