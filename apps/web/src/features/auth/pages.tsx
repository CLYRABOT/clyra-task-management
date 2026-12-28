import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { configQuery } from "#/shared/lib/queries.ts";
import { AuthError } from "./components/auth-error.tsx";
import { AuthLayout, TermsNote } from "./components/auth-layout.tsx";
import { AuthMethods } from "./components/auth-methods.tsx";
import { ForgotPasswordForm } from "./components/forgot-password-form.tsx";
import { LoginCode } from "./components/login-code.tsx";
import { ResetPasswordForm } from "./components/reset-password-form.tsx";

export type AuthSearch = {
  redirect?: string | undefined;
  email?: string | undefined;
  error?: string | undefined;
};

function SwitchLink({
  to,
  search,
  children,
}: {
  to: "/login" | "/signup";
  search: AuthSearch;
  children: string;
}) {
  return (
    <Link
      to={to}
      search={{ redirect: search.redirect, email: search.email }}
      className="font-medium text-foreground hover:underline"
    >
      {children}
    </Link>
  );
}

export function LoginPage({ search }: { search: AuthSearch }) {
  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to plan, track and ship with your team."
      footer={<TermsNote />}
    >
      {search.error && <AuthError code={search.error} />}
      <AuthMethods mode="signin" redirect={search.redirect} initialEmail={search.email} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to Clyra?{" "}
        <SwitchLink to="/signup" search={{ redirect: search.redirect, email: search.email }}>
          Create an account
        </SwitchLink>
      </p>
    </AuthLayout>
  );
}

export function SignupPage({ search }: { search: AuthSearch }) {
  return (
    <AuthLayout
      title="Create your account"
      description="The fast, self-hostable issue tracker for software teams."
      footer={<TermsNote />}
    >
      {search.error && <AuthError code={search.error} />}
      <AuthMethods mode="signup" redirect={search.redirect} initialEmail={search.email} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <SwitchLink to="/login" search={{ redirect: search.redirect, email: search.email }}>
          Sign in
        </SwitchLink>
      </p>
    </AuthLayout>
  );
}

/** Landing page of the link in a sign-in code email: signs in with the code it carries. */
export function LoginCodePage({
  email,
  code,
  redirect,
}: {
  email?: string | undefined;
  code?: string | undefined;
  redirect?: string | undefined;
}) {
  return (
    <AuthLayout title="Signing you in" description="One moment while we check your sign-in link.">
      <LoginCode email={email} code={code} redirect={redirect} />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className="font-medium text-foreground hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const accountEmails = useQuery(configQuery).data?.accountEmails ?? true;
  return (
    <AuthLayout
      title="Reset your password"
      description={
        accountEmails
          ? "Enter your email and we'll send you a link to choose a new password."
          : "This server doesn't email reset links. Enter your email, then ask the person who runs it for your link."
      }
    >
      <ForgotPasswordForm />
      <p className="mt-6 text-center text-sm text-muted-foreground">
        <Link to="/login" className="font-medium text-foreground hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage({
  token,
  error,
}: {
  token?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <AuthLayout title="Choose a new password" description="You'll be signed out on other devices.">
      <ResetPasswordForm token={token} error={error} />
    </AuthLayout>
  );
}
