import { useId, type ComponentProps } from "react";
import { Field, FieldLabel, FieldDescription, FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type TextFieldProps = Omit<ComponentProps<typeof Input>, "aria-invalid" | "aria-describedby"> & {
  label: string;
  description?: string;
  error?: string;
};

export function TextField({ id, label, description, error, disabled, ...input }: TextFieldProps) {
  const generated = useId();
  const control = id ?? generated;
  const hintId = control + "-hint";
  const errorId = control + "-error";
  return (
    <Field data-invalid={Boolean(error)} data-disabled={disabled}>
      <FieldLabel htmlFor={control}>{label}</FieldLabel>
      <Input
        {...input}
        id={control}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : description ? hintId : undefined}
      />
      {error ? (
        <FieldError id={errorId} role={undefined}>
          {error}
        </FieldError>
      ) : description ? (
        <FieldDescription id={hintId}>{description}</FieldDescription>
      ) : null}
    </Field>
  );
}
