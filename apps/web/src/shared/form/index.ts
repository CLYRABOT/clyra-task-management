/**
 * App-wide form kit (TanStack Form `createFormHook`). Use `useAppForm` and the bound
 * field components (`<form.AppField name>{(f) => <f.TextField … />}</form.AppField>`).
 */
import { createFormHook } from "@tanstack/react-form";
import { fieldContext, formContext } from "./context.ts";
import { SubmitButton, SwitchField, TextField } from "./fields.tsx";

export const { useAppForm, withForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, SwitchField },
  formComponents: { SubmitButton },
});

export { applyServerError, toErrors } from "./errors.ts";
export { FormAlert } from "./fields.tsx";
