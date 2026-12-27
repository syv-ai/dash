import type { Answer, CutText, Question } from '@shared/conversation/transcript';
import { Markdown } from '@renderer/ui/blocks';
import { Cut } from './CallText';
import { LINKED } from './LinkedText';

/** What Claude asked the person, each question with its answer and what they added. */
export function Answered({
  questions,
  answers,
}: {
  questions: readonly Question[];
  answers: readonly Answer[];
}) {
  return (
    <dl className="flex flex-col gap-3">
      {questions.map(({ text }, i) => {
        const answer = answers.find(({ question }) => question === text);
        return (
          <div key={i}>
            <dt className="type-caption whitespace-pre-wrap wrap-anywhere">{text}</dt>
            {answer && (
              <dd className="type-body whitespace-pre-wrap wrap-anywhere">
                {answer.text}
                {answer.note && <span className="type-caption block">{answer.note}</span>}
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

/** The plan Claude asked leave for. */
export function Plan({ text }: { text: CutText }) {
  return (
    <div className="type-prose">
      <Markdown text={text.text} size="prose" parts={LINKED} />
      <Cut text={text} />
    </div>
  );
}
