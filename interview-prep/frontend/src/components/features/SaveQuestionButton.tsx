'use client';

import { Button } from '@/components/ui/Button';
import { useSavedQuestions, SavableQuestion } from '@/components/providers/SavedQuestionsProvider';

/** Toggle button that shows whether the question is already saved. */
export function SaveQuestionButton({
  question,
  size = 'sm',
  className = '',
}: {
  question: SavableQuestion;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const { isSaved, isBusy, toggleSaved } = useSavedQuestions();
  const saved = isSaved(question);
  const busy = isBusy(question.question);

  return (
    <Button
      type="button"
      size={size}
      variant={saved ? 'primary' : 'secondary'}
      className={className}
      disabled={busy}
      aria-pressed={saved}
      title={saved ? 'Saved. Click to remove from Saved Questions.' : 'Save this question to Saved Questions'}
      onClick={async (event) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          await toggleSaved(question);
        } catch {
          // The provider stores the error message for the page to show.
        }
      }}
    >
      <svg className="h-3.5 w-3.5" fill={saved ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
      </svg>
      {saved ? 'Saved' : 'Save'}
    </Button>
  );
}

export default SaveQuestionButton;
