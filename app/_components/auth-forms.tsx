"use client";

import { SignIn, SignUp } from "@clerk/nextjs";
import { signUpMetadata } from "@/lib/sign-up-source";

// Clerk's forms, which pass along the source a new account came from. Signing in with a
// provider such as Google can create an account too.
export function SignUpForm() {
  return <SignUp unsafeMetadata={signUpMetadata()} />;
}

export function SignInForm() {
  return <SignIn unsafeMetadata={signUpMetadata()} />;
}
