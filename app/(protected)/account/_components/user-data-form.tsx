"use client";

import { useQuery } from "convex/react";
import { useState, type SubmitEvent } from "react";
import { api } from "@/convex/_generated/api";
import { hasErrorCode } from "@/convex/lib/errors";
import { AuthBoundary, AuthPending } from "@/components/auth/auth-boundary";
import { Button, ButtonLabel } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMutation } from "@/lib/convex";
import { Skeleton } from "@/components/ui/skeleton";
import { ContentSkeleton } from "@/components/loading/content-skeleton";
import { dismissErrorToast, showErrorToast } from "@/lib/error-toast";

export function UserDataForm() {
  return (
    <AuthBoundary pending={<UserDataFormSkeleton />}>
      <UserDataFormContent />
    </AuthBoundary>
  );
}

function UserDataFormSkeleton() {
  return (
    <Card aria-busy="true" aria-label="Profile">
      <CardHeader>
        <CardTitle>Profile</CardTitle>
      </CardHeader>
      <CardContent>
        <p role="status" className="sr-only">
          Loading profile…
        </p>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>Display name</Label>
            <Skeleton size="input" animation="pulse" aria-hidden="true" />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Email</Label>
            <div className="flex flex-col">
              <Skeleton size="input" animation="pulse" aria-hidden="true" />
              <EmailHelp />
            </div>
          </div>
          <div>
            <div className="w-fit">
              <ContentSkeleton>
                <Button disabled>
                  <ButtonLabel loading={false} loadingText="Saving...">
                    Save profile
                  </ButtonLabel>
                </Button>
              </ContentSkeleton>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function EmailHelp() {
  return (
    <div className="flex items-center gap-1 text-muted-foreground">
      <p id="account-email-description">
        * Your email is managed through your sign-in provider.
      </p>
    </div>
  );
}

function UserDataFormContent() {
  const current = useQuery(api.account.users.current);
  const saveProfile = useMutation(api.account.profile.save);
  const [draft, setDraft] = useState<{
    displayName: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!current || current.status === "provisioning") {
    return <AuthPending fallback={<UserDataFormSkeleton />} />;
  }

  if (current.status === "deleting") {
    return null;
  }

  const user = current.user;
  const values = draft ?? {
    displayName: user.displayName ?? "",
  };

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSaving) {
      return;
    }

    void submitProfile();
  }

  async function submitProfile() {
    const submitted = {
      displayName: values.displayName.trim(),
    };

    setIsSaving(true);
    dismissErrorToast("profile-save");

    try {
      await saveProfile(submitted);
      setDraft(submitted);
    } catch (error) {
      let description = "We couldn’t complete the request. Try again in a moment.";

      if (hasErrorCode(error, "INVALID_NAME")) {
        description = "Use a display name up to 100 characters without control characters.";
      }

      showErrorToast("profile-save", "Couldn’t save your profile", { description });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Card aria-label="Profile">
      <CardHeader>
        <CardTitle>Profile</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="display-name">Display name</Label>
            <Input
              id="display-name"
              maxLength={100}
              value={values.displayName}
              onChange={(event) =>
                setDraft({ ...values, displayName: event.target.value })
              }
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="account-email">Email</Label>
            <div className="flex flex-col">
              <Input
                id="account-email"
                type="email"
                value={user.email}
                disabled
                aria-describedby="account-email-description"
              />
              <EmailHelp />
            </div>
          </div>
          <div>
            <Button
              disabled={isSaving}
              type="submit"
              aria-busy={isSaving}
              aria-live="polite"
            >
              <ButtonLabel loading={isSaving} loadingText="Saving...">
                Save profile
              </ButtonLabel>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
