/** Public surface of the onboarding feature. Routes import from here, not from internal files. */
export { OnboardingLayout } from "./components/onboarding-layout.tsx";
export { InviteStep } from "./steps/invite-step.tsx";
export { ProfileStep } from "./steps/profile-step.tsx";
export { TeamStep } from "./steps/team-step.tsx";
export { WorkspaceStep } from "./steps/workspace-step.tsx";
export { guardStep, type StepId } from "./steps.ts";
