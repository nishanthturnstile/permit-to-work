import { Link } from "@tanstack/react-router";
import type { ReadSetup200Account } from "@ptw/api-client";
import { ChevronDown, LogOut, Settings, Smartphone, UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function AccountMenu({
  account,
  role,
  companyName,
  canManageCompany,
  signingOut,
  onPhoneAlerts,
  onSignOut,
}: {
  account?: ReadSetup200Account;
  role?: string;
  companyName?: string;
  canManageCompany?: boolean;
  signingOut: boolean;
  onPhoneAlerts?: () => void;
  onSignOut: () => void;
}) {
  const name = account?.name.trim();
  const identity = name || account?.email;
  const initials = name
    ?.split(/\s+/, 2)
    .map((word) => [...word][0])
    .join("")
    .toLocaleUpperCase();
  const context = [role, companyName].filter(Boolean).join(" · ");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={identity ? `Account menu for ${identity}` : "Account menu"}
        aria-busy={signingOut || undefined}
        className={buttonVariants({
          variant: "ghost",
          className: "shrink-0 gap-1.5 px-1.5 py-1 text-foreground data-popup-open:bg-accent",
        })}
      >
        <Avatar aria-hidden="true">
          <AvatarFallback className="bg-accent font-semibold text-primary">
            {initials || <UserRound className="size-4" />}
          </AvatarFallback>
        </Avatar>
        <span className="hidden max-w-48 truncate sm:block">
          {signingOut ? "Signing out…" : identity || "Account"}
        </span>
        <ChevronDown aria-hidden="true" className="hidden size-4! text-muted-foreground sm:block" />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label="Account" align="end" sideOffset={8} className="w-72">
        {account && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="grid gap-0.5 px-2.5 py-2 text-sm leading-snug">
                {name && <span className="text-base font-semibold text-foreground">{name}</span>}
                <span>{account.email}</span>
                {context && <span className="mt-1">{context}</span>}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {onPhoneAlerts && (
          <DropdownMenuItem
            className="min-h-(--control-size) gap-2.5 px-2.5"
            onClick={onPhoneAlerts}
          >
            <Smartphone aria-hidden="true" /> Phone alerts
          </DropdownMenuItem>
        )}
        {canManageCompany && (
          <DropdownMenuItem
            className="min-h-(--control-size) cursor-pointer gap-2.5 px-2.5"
            render={<Link to="/onboarding" search={{}} hash="" />}
          >
            <Settings aria-hidden="true" />
            Company settings
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          className="min-h-(--control-size) cursor-pointer gap-2.5 px-2.5"
          disabled={signingOut}
          onClick={onSignOut}
        >
          <LogOut aria-hidden="true" />
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
