"use client";

import { useQuery } from "convex/react";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { billingEnabled } from "@/convex/billing/plans";
import { hasErrorCode } from "@/convex/lib/errors";
import { AuthBoundary, AuthPending } from "@/components/auth/auth-boundary";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, ButtonLabel } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ContentSkeleton, TextSkeleton } from "@/components/loading/content-skeleton";
import { useMutation } from "@/lib/convex";
import { dismissErrorToast, showErrorToast } from "@/lib/error-toast";

const deletionDescription = billingEnabled
  ? "Requesting deletion cancels subscription renewal. You have seven days to undo it. At the deadline, paid access ends and your account and application data are deleted. Unused paid time is not automatically refunded."
  : "You have seven days to undo the request. At the deadline, your account and application data are deleted.";
// Only an app that sells plans has billing records to mention.
const retentionDescription = billingEnabled
  ? "Lifetime access ends when deletion completes. Required billing records may be retained by the payment provider."
  : null;
const confirmationDescription = billingEnabled
  ? "We will stop renewal and schedule permanent deletion in seven days. You can undo the request during that window. Deletion ends any remaining paid access and does not automatically refund payments."
  : "We will schedule permanent deletion in seven days. You can undo the request during that window.";

export function AccountDeletion() {
  return (
    <AuthBoundary pending={<AccountDeletionSkeleton />}>
      <AccountDeletionContent />
    </AuthBoundary>
  );
}

function AccountDeletionSkeleton() {
  return (
    <Card aria-busy="true" aria-label="Account deletion">
      <CardHeader>
        <CardTitle>Account deletion</CardTitle>
      </CardHeader>
      <CardContent>
        <p role="status" className="sr-only">
          Loading account deletion…
        </p>
        <div className="flex flex-col gap-4">
          <TextSkeleton>{deletionDescription}</TextSkeleton>
          {retentionDescription && <TextSkeleton>{retentionDescription}</TextSkeleton>}
          <div>
            <div className="w-fit">
              <ContentSkeleton>
                <Button disabled variant="destructive">
                  <ButtonLabel loading={false} loadingText="Requesting...">
                    Delete account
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

function AccountDeletionContent() {
  const current = useQuery(api.account.users.current);
  const canLoadDeletion =
    current?.status === "ready" || current?.status === "deleting";
  const deletion = useQuery(
    api.account.lifecycle.current,
    canLoadDeletion ? {} : "skip",
  );
  const requestDeletion = useMutation(api.account.lifecycle.requestDeletion);
  const recoverAccount = useMutation(api.account.lifecycle.recover);
  const [busyAction, setBusyAction] = useState<"request" | "recover" | null>(null);
  const isBusy = busyAction !== null;

  async function runDeletionOperation(operation: "request" | "recover") {
    if (isBusy) {
      return;
    }

    setBusyAction(operation);
    dismissErrorToast("account-deletion");

    try {
      if (operation === "request") {
        await requestDeletion({});
      } else {
        await recoverAccount({});
      }
    } catch (error) {
      let description = "We couldn’t complete the request. Try again in a moment.";

      if (hasErrorCode(error, "RECOVERY_UNAVAILABLE")) {
        description =
          "The recovery window has closed. Deletion can no longer be undone.";
      }

      const title =
        operation === "request"
          ? "Couldn’t request account deletion"
          : "Couldn’t undo account deletion";

      showErrorToast("account-deletion", title, { description });
    } finally {
      setBusyAction(null);
    }
  }

  function handleRequestDeletion() {
    void runDeletionOperation("request");
  }

  function handleUndoDeletion() {
    void runDeletionOperation("recover");
  }

  if (!current || current.status === "provisioning") {
    return <AuthPending fallback={<AccountDeletionSkeleton />} />;
  }

  if (deletion === undefined) {
    return <AuthPending fallback={<AccountDeletionSkeleton />} />;
  }

  const isFinalizing =
    current.status === "deleting" || deletion?.finalizing === true;
  let deletionContent;

  if (deletion?.status === "pending" || isFinalizing) {
    let deletionMessage =
      "Deletion is scheduled. You can undo deletion before the deadline.";

    if (deletion?.status === "completed") {
      deletionMessage = "Your account and application data have been deleted.";
    } else if (isFinalizing) {
      deletionMessage =
        "Deletion is being completed. Recovery is no longer available.";
    } else if (deletion?.deleteAfter != null) {
      const deadline = new Date(deletion.deleteAfter).toLocaleString();
      deletionMessage = `Deletion scheduled for ${deadline}. You can undo deletion before then.`;
    }

    deletionContent = (
      <>
        <p>{deletionMessage}</p>
        {!isFinalizing && (
          <div>
            <Button
              disabled={isBusy}
              variant="destructive"
              onClick={handleUndoDeletion}
              aria-busy={busyAction === "recover"}
              aria-live="polite"
            >
              <ButtonLabel
                loading={busyAction === "recover"}
                loadingText="Undoing..."
              >
                Undo deletion
              </ButtonLabel>
            </Button>
          </div>
        )}
      </>
    );
  } else {
    deletionContent = (
      <>
        <p>{deletionDescription}</p>
        {retentionDescription && <p>{retentionDescription}</p>}
        <div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="destructive"
                disabled={isBusy}
                aria-busy={busyAction === "request"}
                aria-live="polite"
              >
                <ButtonLabel
                  loading={busyAction === "request"}
                  loadingText="Requesting..."
                >
                  Delete account
                </ButtonLabel>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Request account deletion?</AlertDialogTitle>
                <AlertDialogDescription>{confirmationDescription}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep account</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={handleRequestDeletion}
                >
                  Request deletion
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </>
    );
  }

  return (
    <Card aria-label="Account deletion">
      <CardHeader>
        <CardTitle>Account deletion</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          {deletion?.failure && (
            <Alert variant="destructive">
              <AlertCircleIcon />
              <AlertTitle>Account cleanup needs another attempt</AlertTitle>
              <AlertDescription>
                We are retrying. Your account has not been fully deleted.
              </AlertDescription>
            </Alert>
          )}
          {deletionContent}
        </div>
      </CardContent>
    </Card>
  );
}
