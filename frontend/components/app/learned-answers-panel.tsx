"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Loader2, Lock, Pencil, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { ErrorState, Panel, Tag } from "@/components/app/ui-bits";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { timeAgo } from "@/lib/format";
import {
  type LearnedAnswer,
  useDeleteLearned,
  useLearnedAnswers,
  useSetLearning,
  useUpdateLearned,
} from "@/lib/queries";

function Row({ item }: { item: LearnedAnswer }) {
  const update = useUpdateLearned();
  const remove = useDeleteLearned();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.answer);

  const save = () =>
    update.mutate(
      { id: item.id, answer: draft.trim() },
      {
        onSuccess: () => {
          setEditing(false);
          toast.success("Saved answer updated.");
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <li className="px-5 py-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium leading-snug">{item.question}</p>
        {!editing && (
          <div className="flex shrink-0 gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Edit answer"
              onClick={() => setEditing(true)}
            >
              <Pencil />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Delete answer"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(item.id, {
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              <Trash2 />
            </Button>
          </div>
        )}
      </div>
      {editing ? (
        <div className="mt-2 space-y-2">
          <Textarea
            value={draft}
            rows={item.answer.length > 120 ? 5 : 2}
            maxLength={3000}
            onChange={(e) => setDraft(e.target.value)}
          />
          {item.choices.length > 0 && (
            <p className="text-xs text-muted-foreground">
              A choice from a list: Relay picks the option with this text.
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!draft.trim() || update.isPending}
              onClick={save}
            >
              {update.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Check />
              )}{" "}
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft(item.answer);
                setEditing(false);
              }}
            >
              <X /> Cancel
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-1 line-clamp-4 text-[13.5px] whitespace-pre-line text-foreground/80">
          {item.answer}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
        {item.personal && (
          <Tag>
            <Lock className="size-3" /> Personal · encrypted
          </Tag>
        )}
        {item.source_host && <Tag>From {item.source_host}</Tag>}
        {item.updated_at && <Tag>Saved {timeAgo(item.updated_at)}</Tag>}
        {item.use_count > 0 && (
          <Tag tone="success">Reused {item.use_count}×</Tag>
        )}
      </div>
    </li>
  );
}

/** Answers Relay learned from the user's own application forms. */
export function LearnedAnswersPanel() {
  const learned = useLearnedAnswers();
  const setLearning = useSetLearning();
  const remove = useDeleteLearned();
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmPersonalOff, setConfirmPersonalOff] = useState(false);
  const items = learned.data?.items ?? [];
  const enabled = learned.data?.learning_enabled ?? true;
  const personal = learned.data?.personal_enabled ?? false;
  const personalCount = items.filter((i) => i.personal).length;

  const savePersonal = (on: boolean) =>
    setLearning.mutate(
      { personal: on },
      {
        onSuccess: (res) => {
          setConfirmPersonalOff(false);
          toast.success(
            on
              ? "Relay will also save your answers to personal questions."
              : res.deleted
                ? `Deleted ${res.deleted} personal answer${res.deleted === 1 ? "" : "s"}.`
                : "Personal answers won't be saved.",
          );
        },
        onError: (e) => toast.error(e.message),
      },
    );

  return (
    <Panel
      title="Learned answers"
      description="Questions Relay couldn't answer that you filled in on application forms. They're reused when a form asks the same or a very similar question."
      bodyClassName="p-0"
    >
      {learned.isLoading ? (
        <div className="p-5">
          <Skeleton className="h-24" />
        </div>
      ) : learned.isError ? (
        <div className="p-5">
          <ErrorState error={learned.error} retry={() => learned.refetch()} />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-3.5">
            <div className="space-y-3">
              <label className="flex items-start gap-2.5 text-[13px] leading-snug">
                <Checkbox
                  className="mt-0.5"
                  checked={enabled}
                  disabled={setLearning.isPending}
                  onCheckedChange={(v) =>
                    setLearning.mutate(
                      { enabled: Boolean(v) },
                      {
                        onSuccess: () =>
                          toast.success(
                            v
                              ? "Relay will learn your answers."
                              : "Relay won't save new answers.",
                          ),
                        onError: (e) => toast.error(e.message),
                      },
                    )
                  }
                />
                <span>
                  Save my answers when I submit a form in the tab Relay opened
                  <span className="block text-xs text-muted-foreground">
                    Never saved: ID numbers, criminal record questions, consent
                    boxes, files, and details from your resume.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2.5 pl-6 text-[13px] leading-snug">
                <Checkbox
                  className="mt-0.5"
                  checked={enabled && personal}
                  disabled={!enabled || setLearning.isPending}
                  onCheckedChange={(v) => {
                    if (!v && personalCount > 0) setConfirmPersonalOff(true);
                    else savePersonal(Boolean(v));
                  }}
                />
                <span>
                  Also save my answers to personal questions
                  <span className="block max-w-xl text-xs text-muted-foreground">
                    Gender, pronouns, ethnicity, nationality, citizenship,
                    veteran and disability status, and similar
                    self-identification questions. Stored encrypted, used only
                    to fill the same question on your later applications, and
                    never sent to the AI. Turning this off deletes them.{" "}
                    <Link
                      href="/privacy#learned-answers"
                      className="underline underline-offset-2 hover:text-foreground"
                    >
                      Privacy policy
                    </Link>
                  </span>
                </span>
              </label>
            </div>
            {items.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmAll(true)}
              >
                <Trash2 /> Delete all
              </Button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-5 py-6 text-[13px] text-muted-foreground">
              Nothing yet. Answer the questions the extension marks red, then
              submit: your answers show up here.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <Row key={item.id} item={item} />
              ))}
            </ul>
          )}
        </>
      )}

      <AlertDialog
        open={confirmPersonalOff}
        onOpenChange={setConfirmPersonalOff}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop saving personal answers?</AlertDialogTitle>
            <AlertDialogDescription>
              Your {personalCount} saved personal answer
              {personalCount === 1 ? "" : "s"} will be deleted and can&apos;t be
              recovered. Relay will leave those questions for you to answer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep saving</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={setLearning.isPending}
              onClick={() => savePersonal(false)}
            >
              {setLearning.isPending && <Loader2 className="animate-spin" />}
              Turn off and delete
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmAll} onOpenChange={setConfirmAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete all {items.length} learned answers?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They can&apos;t be recovered. Relay starts learning again from
              your next form.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate("all", {
                  onSuccess: () => {
                    setConfirmAll(false);
                    toast.success("Deleted.");
                  },
                  onError: (e) => toast.error(e.message),
                })
              }
            >
              {remove.isPending && <Loader2 className="animate-spin" />}
              Delete all
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Panel>
  );
}
