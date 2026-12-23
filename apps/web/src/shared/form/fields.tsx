import { Button } from "@clyra/ui/components/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@clyra/ui/components/field";
import { Input } from "@clyra/ui/components/input";
import { PasswordInput } from "@clyra/ui/components/password-input";
import { Spinner } from "@clyra/ui/components/spinner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import type { ComponentProps, ReactNode } from "react";
import { useFieldContext, useFormContext } from "./context.ts";
import { toErrors } from "./errors.ts";

type TextFieldProps = Omit<
  ComponentProps<"input">,
  "value" | "onChange" | "onBlur" | "id" | "name" | "prefix"
> & {
  label: string;
  description?: ReactNode;
  /** Fixed text shown inside the input, before the value (e.g. a URL host). */
  prefix?: string;
  /** Extra status line under the input (e.g. availability). Hidden while an error shows. */
  status?: ReactNode;
  labelAside?: ReactNode;
  /** Transform each keystroke (e.g. uppercase). */
  normalize?: (v: string) => string;
};

export function TextField({
  label,
  description,
  prefix,
  status,
  labelAside,
  normalize,
  type,
  className,
  ...props
}: TextFieldProps) {
  const field = useFieldContext<string>();
  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
  const inputProps = {
    id: field.name,
    name: field.name,
    value: field.state.value,
    onBlur: field.handleBlur,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      field.handleChange(normalize ? normalize(e.target.value) : e.target.value),
    "aria-invalid": invalid,
    ...props,
  };
  return (
    <Field data-invalid={invalid}>
      <div className="flex items-center justify-between">
        <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
        {labelAside}
      </div>
      {type === "password" ? (
        <PasswordInput className={className} {...inputProps} />
      ) : prefix ? (
        <div
          className={cn(
            "flex h-9 items-center rounded-md border border-input shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
            invalid && "border-destructive focus-within:ring-destructive/20",
          )}
        >
          <span className="pl-3 text-sm text-muted-foreground select-none">{prefix}</span>
          <input
            type={type}
            className={cn(
              "h-full min-w-0 flex-1 bg-transparent pr-3 text-sm outline-none",
              className,
            )}
            {...inputProps}
          />
        </div>
      ) : (
        <Input type={type} className={className} {...inputProps} />
      )}
      {invalid ? (
        <FieldError errors={toErrors(field.state.meta.errors)} />
      ) : (
        (status ?? (description && <FieldDescription>{description}</FieldDescription>))
      )}
    </Field>
  );
}

export function SwitchField({ label, description }: { label: string; description?: string }) {
  const field = useFieldContext<boolean>();
  return (
    <Field orientation="horizontal" className="rounded-lg border p-4">
      <FieldContent>
        <FieldLabel htmlFor={field.name}>{label}</FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
      </FieldContent>
      <Switch
        id={field.name}
        checked={field.state.value}
        onCheckedChange={(v) => field.handleChange(v)}
      />
    </Field>
  );
}

export function SubmitButton({ children, className, ...props }: ComponentProps<typeof Button>) {
  const form = useFormContext();
  return (
    <form.Subscribe selector={(s) => s.isSubmitting}>
      {(submitting) => (
        <Button
          type="submit"
          size="lg"
          className={cn("w-full", className)}
          disabled={submitting}
          {...props}
        >
          {submitting && <Spinner />}
          {children}
        </Button>
      )}
    </form.Subscribe>
  );
}

export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
    </p>
  );
}
