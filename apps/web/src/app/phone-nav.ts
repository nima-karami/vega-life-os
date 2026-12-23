import type { IconName } from "@/core/lib/icon-names";

export interface PhonePlace {
  label: string;
  to: string;
  icon: IconName;
  matches: (pathname: string) => boolean;
}

export interface MorePlace extends PhonePlace {
  description: string;
}

function matchSegments(...roots: string[]): PhonePlace["matches"] {
  return (pathname) =>
    roots.some((root) => pathname === root || (root !== "/" && pathname.startsWith(`${root}/`)));
}

export const PRIMARY_PLACES: PhonePlace[] = [
  {
    label: "Today",
    to: "/today",
    icon: "home",
    matches: matchSegments("/", "/today"),
  },
  { label: "Calendar", to: "/calendar", icon: "calendar", matches: matchSegments("/calendar") },
  { label: "Values", to: "/values", icon: "compass", matches: matchSegments("/values", "/goals") },
  { label: "BrainWrite", to: "/brainwrite", icon: "brain", matches: matchSegments("/brainwrite") },
];

const ANALYTICS: MorePlace = {
  label: "Analytics",
  to: "/analytics",
  icon: "chart",
  description: "Patterns and review",
  matches: matchSegments("/analytics"),
};

const WEEKLY_REVIEW: MorePlace = {
  ...ANALYTICS,
  label: "Weekly review",
  to: "/analytics?tab=review",
  icon: "calendar-check",
  description: "Reflect on the week",
};

export function listMorePlaces(isQuiet: boolean): MorePlace[] {
  return [
    {
      label: "Habits",
      to: "/habits",
      icon: "repeat",
      description: "What repeats, and when",
      matches: matchSegments("/habits"),
    },
    isQuiet ? WEEKLY_REVIEW : ANALYTICS,
    {
      label: "Finance",
      to: "/finance",
      icon: "wallet",
      description: "Money, month by month",
      matches: matchSegments("/finance"),
    },
    {
      label: "Cards",
      to: "/cards",
      icon: "layers",
      description: "Everything in your deck",
      matches: matchSegments("/cards"),
    },
    {
      label: "Entries",
      to: "/entries",
      icon: "notebook-pen",
      description: "Journal and gratitude",
      matches: matchSegments("/entries", "/journal"),
    },
    {
      label: "Settings",
      to: "/settings",
      icon: "sliders",
      description: "Account, sync, quiet mode",
      matches: matchSegments("/settings"),
    },
  ];
}

export function isMorePlace(pathname: string): boolean {
  return listMorePlaces(false).some((place) => place.matches(pathname));
}
