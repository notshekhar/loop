import { cn } from "../../lib/utils";

/** A row of mutually exclusive choices, all visible at once. */
export function Segmented<T extends string>(props: {
  readonly options: ReadonlyArray<{ value: T; label: string }>;
  readonly value: T;
  readonly onChange: (value: T) => void;
}) {
  return (
    <div className="flex gap-0.5 rounded-lg bg-muted/60 p-0.5">
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => props.onChange(option.value)}
          className={cn(
            "flex-1 whitespace-nowrap cursor-pointer rounded-md px-2 py-0.5 text-xs",
            props.value === option.value
              ? "bg-background font-medium text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
