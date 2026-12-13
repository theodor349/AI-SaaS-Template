import type { ComponentProps } from "react";
import { Link as NavigationLink } from "@/components/navigation/link";
import { cn } from "@/lib/utils";

export function Link({ className, ...props }: ComponentProps<typeof NavigationLink>) {
  return (
    <NavigationLink
      className={cn(
        "font-medium text-primary underline underline-offset-4 hover:no-underline cursor-pointer",
        className
      )}
      {...props}
    />
  );
}
