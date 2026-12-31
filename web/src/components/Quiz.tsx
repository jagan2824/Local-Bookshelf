import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Lightbulb,
  ListChecks,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import type { Chapter, Quiz, QuizProgress, QuizQuestion, QuizRecord } from '../types';
import {
  FULL_XP,
  HINT_XP,
  formatCorrectAnswer,
  formatUserAnswer,
  isBadgeEarned,
  isResponseComplete,
  isResponseCorrect,
  nextRecord,
  shuffleForOrder,
  summarizeQuizProgress,
} from '../lib/quiz';
import type { QuizResponse } from '../lib/quiz';

export interface QuizAttempt {
  score: number;
  total: number;
  xp: number;
  badgeEarned: boolean;
  missedConcepts: string[];
}

const TYPE_LABEL: Record<string, string> = {
  single: 'Multiple choice',
  tf: 'True or false',
  multi: 'Select all that apply',
  order: 'Put in order',
  match: 'Match each item',
};

const PRAISE = ['Nailed it!', 'Exactly right!', 'Sharp thinking!', 'You got it!', 'Textbook answer!', 'Brilliant!'];
const CONFetti_COLORS = ['#e6a15a', '#f3b877', '#86c9a2', '#86b0ea', '#e78b7c', '#c79bf2'];

interface ResultEntry {
  correct: boolean;
  xp: number;
  value: QuizResponse;
}

interface QuizSectionProps {
  chapter: Chapter;
  quiz?: Quiz;
  record?: QuizRecord;
  onFinish: (chapterId: string, attempt: QuizAttempt) => void;
}

/** End-of-chapter interactive quiz. Renders nothing when the chapter has no quiz file yet. */
export function QuizSection({ chapter, quiz, record, onFinish }: QuizSectionProps) {
  if (!quiz || !quiz.questions.length) return null;
  return <QuizCard key={`${chapter.id}:${quiz.chapterId}`} chapter={chapter} quiz={quiz} record={record} onFinish={onFinish} />;
}

function QuizCard({
  chapter,
  quiz,
  record,
  onFinish,
}: {
  chapter: Chapter;
  quiz: Quiz;
  record?: QuizRecord;
  onFinish: (chapterId: string, attempt: QuizAttempt) => void;
}) {
  const questions = quiz.questions;
  const total = questions.length;

  const [phase, setPhase] = useState<'intro' | 'playing' | 'result'>('intro');
  const [attempt, setAttempt] = useState(0);
  const [qi, setQi] = useState(0);
  const [value, setValue] = useState<QuizResponse>(null);
  const [hintShown, setHintShown] = useState(false);
  const [results, setResults] = useState<Record<string, ResultEntry>>({});
  const [streak, setStreak] = useState(0);
  const [maxStreak, setMaxStreak] = useState(0);
  const [xpEarned, setXpEarned] = useState(0);
  const [reviewOpen, setReviewOpen] = useState(false);

  const q: QuizQuestion = questions[Math.min(qi, total - 1)];
  const entry = results[q.id];
  const submitted = !!entry;
  const correct = !!entry?.correct;

  const shuffledOrder = useMemo(() => {
    if (q.type !== 'order' || !q.items) return [];
    const answer = Array.isArray(q.answer) ? (q.answer as string[]) : [];
    return shuffleForOrder(
      q.items.map((it) => it.id),
      `${q.id}:${attempt}`,
      answer,
    );
  }, [q, attempt]);

  const score = questions.filter((qq) => results[qq.id]?.correct).length;
  const xp = questions.reduce((s, qq) => s + (results[qq.id]?.xp || 0), 0);
  const pctScore = total ? Math.round((score / total) * 100) : 0;

  const conceptStats = useMemo(() => {
    const seen = new Set<string>();
    const out: { concept: string; correct: number; total: number }[] = [];
    const add = (concept: string) => {
      if (seen.has(concept)) return;
      seen.add(concept);
      const qs = questions.filter((qq) => qq.concept === concept);
      if (!qs.length) return;
      out.push({ concept, correct: qs.filter((qq) => results[qq.id]?.correct).length, total: qs.length });
    };
    quiz.concepts.forEach(add);
    questions.forEach((qq) => add(qq.concept));
    return out;
  }, [quiz, questions, results]);

  const confetti = useMemo(() => {
    if (phase !== 'result' || pctScore < 80) return [];
    const out: { left: number; delay: number; dur: number; color: string; size: number; rot: number }[] = [];
    for (let i = 0; i < 34; i++) {
      const r1 = (Math.sin(i * 12.9898 + attempt * 78.233) * 43758.5453) % 1;
      const r2 = (Math.sin(i * 4.1414 + 1.7) * 9632.771) % 1;
      const r3 = (Math.sin(i * 7.777 + 3.3) * 1984.137) % 1;
      out.push({
        left: Math.abs((r1 * 100) % 100),
        delay: Math.abs(r2) * 0.9,
        dur: 2.1 + Math.abs(r3) * 1.6,
        color: CONFetti_COLORS[i % CONFetti_COLORS.length],
        size: 6 + Math.abs(r2) * 7,
        rot: Math.abs(r3) * 360,
      });
    }
    return out;
  }, [phase, pctScore, attempt]);

  const start = () => {
    setAttempt((a) => a + 1);
    setPhase('playing');
    setQi(0);
    setValue(null);
    setHintShown(false);
    setResults({});
    setStreak(0);
    setMaxStreak(0);
    setXpEarned(0);
    setReviewOpen(false);
  };

  const submit = () => {
    if (submitted || !isResponseComplete(q, value)) return;
    const ok = isResponseCorrect(q, value);
    const gained = ok ? (hintShown ? HINT_XP : FULL_XP) : 0;
    setResults((prev) => ({ ...prev, [q.id]: { correct: ok, xp: gained, value } }));
    if (ok) {
      const ns = streak + 1;
      setStreak(ns);
      setMaxStreak((m) => Math.max(m, ns));
      setXpEarned((x) => x + gained);
    } else {
      setStreak(0);
    }
  };

  const next = () => {
    if (qi < total - 1) {
      setQi((i) => i + 1);
      setValue(null);
      setHintShown(false);
      return;
    }
    // finish the attempt from the (already committed) results map
    const finalScore = questions.filter((qq) => results[qq.id]?.correct).length;
    const finalXp = questions.reduce((s, qq) => s + (results[qq.id]?.xp || 0), 0);
    const missed = Array.from(
      new Set(questions.filter((qq) => !results[qq.id]?.correct).map((qq) => qq.concept)),
    );
    const earned = isBadgeEarned(finalScore, total);
    setPhase('result');
    setReviewOpen(false);
    onFinish(quiz.chapterId, {
      score: finalScore,
      total,
      xp: finalXp,
      badgeEarned: earned,
      missedConcepts: missed,
    });
  };

  /* ---------- response handlers ---------- */
  const canSubmit = isResponseComplete(q, value);

  const toggleOption = (id: string) => {
    if (submitted) return;
    if (q.type === 'single') {
      setValue(id);
      return;
    }
    setValue((prev) => {
      const arr = Array.isArray(prev) ? (prev as string[]) : [];
      return arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
    });
  };

  const placedOrder = Array.isArray(value) && q.type === 'order' ? (value as string[]) : [];

  const addOrder = (id: string) => {
    if (submitted) return;
    setValue((prev) => {
      const arr = Array.isArray(prev) ? (prev as string[]) : [];
      return arr.includes(id) ? arr : [...arr, id];
    });
  };
  const removeOrder = (id: string) => {
    if (submitted) return;
    setValue((prev) => (Array.isArray(prev) ? prev.filter((x) => x !== id) : []));
  };
  const moveOrder = (id: string, dir: -1 | 1) => {
    if (submitted) return;
    setValue((prev) => {
      const arr = Array.isArray(prev) ? prev.slice() : [];
      const i = arr.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= arr.length) return arr;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return arr;
    });
  };
  const setMatch = (itemId: string, catId: string) => {
    if (submitted) return;
    setValue((prev) => {
      const base = prev && typeof prev === 'object' && !Array.isArray(prev) ? { ...(prev as Record<string, string>) } : {};
      base[itemId] = catId;
      return base;
    });
  };

  /* ------------------------------------------------------------------ intro */
  if (phase === 'intro') {
    const hasBest = !!record && record.completed;
    return (
      <section className="quiz-section" id="chapter-quiz" aria-label={`Chapter ${chapter.number} quiz`}>
        <div className="quiz-card quiz-intro">
          <div className="qz-intro-head">
            <div className="qz-ico">
              <BookOpenCheck size={22} />
            </div>
            <div className="qz-intro-text">
              <div className="qz-kicker">End-of-chapter quiz · Chapter {chapter.number}</div>
              <div className="qz-title">Lock in Chapter {chapter.number} — earn the {quiz.badge} badge</div>
              <div className="qz-sub">
                {total} questions · about {quiz.minutes || 4} min · hints, instant feedback and explanations after every answer
              </div>
            </div>
            {hasBest && (
              <div className="qz-best">
                <div className="qz-best-score">
                  {record!.bestScore}/{record!.total}
                </div>
                <div className="qz-best-label">personal best</div>
                {record!.badgeEarned && (
                  <div className="qz-best-badge">
                    <Award size={12} /> {quiz.badge}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="qz-concepts">
            {quiz.concepts.map((c) => (
              <span className="qz-concept" key={c}>
                {c}
              </span>
            ))}
          </div>

          {hasBest && record!.missedConcepts && record!.missedConcepts.length > 0 && (
            <div className="qz-revisit">
              <span className="qz-revisit-label">Worth revisiting:</span>
              {record!.missedConcepts.map((c) => (
                <span className="qz-revisit-chip" key={c}>
                  {c}
                </span>
              ))}
            </div>
          )}

          <div className="qz-intro-foot">
            <button type="button" className="btn-primary" onClick={start}>
              <Sparkles size={16} />
              {hasBest ? 'Retake quiz' : 'Start quiz'}
            </button>
            <span className="qz-types">
              Multiple choice · True/False · Select all · Ordering · Matching
            </span>
          </div>
        </div>
      </section>
    );
  }

  /* ------------------------------------------------------------------ result */
  if (phase === 'result') {
    const earned = isBadgeEarned(score, total);
    const perfect = score === total;
    const headline = perfect
      ? 'Perfect score — flawless run!'
      : earned
        ? `Badge unlocked: ${quiz.badge}`
        : pctScore >= 50
          ? 'Solid effort — you’re close!'
          : 'Good start — let’s close the gaps';
    const sub = perfect
      ? `Every answer on Chapter ${chapter.number} was right. That is mastery.`
      : earned
        ? `You scored ${pctScore}% — enough to earn the ${quiz.badge} badge. Review anything you missed below to make it stick.`
        : pctScore >= 50
          ? `Score ${Math.ceil(total * 0.8)}/${total} (80%) to earn the ${quiz.badge} badge. Read the explanations, then retake.`
          : `Review the explanations below, then retake the quiz to earn the ${quiz.badge} badge.`;

    return (
      <section className="quiz-section" id="chapter-quiz" aria-label={`Chapter ${chapter.number} quiz results`}>
        <div className={`quiz-card quiz-result ${earned ? 'passed' : ''}`}>
          {confetti.length > 0 && (
            <div className="qz-confetti" aria-hidden="true">
              {confetti.map((c, i) => (
                <span
                  key={i}
                  style={{
                    left: `${c.left}%`,
                    width: c.size,
                    height: c.size * (i % 3 === 0 ? 1.9 : 1),
                    background: c.color,
                    animationDelay: `${c.delay}s`,
                    animationDuration: `${c.dur}s`,
                    transform: `rotate(${c.rot}deg)`,
                  }}
                />
              ))}
            </div>
          )}

          <div className="qres-top">
            <div className="qres-ring-wrap" aria-hidden="true">
              <svg width="128" height="128" viewBox="0 0 128 128" className="qres-ring">
                <circle cx="64" cy="64" r="52" className="qres-ring-bg" fill="none" strokeWidth="9" />
                <circle
                  cx="64"
                  cy="64"
                  r="52"
                  className="qres-ring-fg"
                  fill="none"
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 52}
                  strokeDashoffset={2 * Math.PI * 52 * (1 - pctScore / 100)}
                  transform="rotate(-90 64 64)"
                />
              </svg>
              <div className="qres-ring-center">
                <div className="qres-ring-score">{score}</div>
                <div className="qres-ring-of">of {total}</div>
              </div>
            </div>

            <div className="qres-main">
              <div className="qz-kicker">Quiz complete · Chapter {chapter.number}</div>
              <div className="qres-title">{headline}</div>
              <div className="qres-sub">{sub}</div>
              <div className="qres-stats">
                <div className="qres-stat">
                  <b>{pctScore}%</b>
                  <span>accuracy</span>
                </div>
                <div className="qres-stat">
                  <b>+{xp} XP</b>
                  <span>this attempt</span>
                </div>
                <div className="qres-stat">
                  <b>{maxStreak}</b>
                  <span>best streak</span>
                </div>
                <div className="qres-stat">
                  <b>{conceptStats.filter((c) => c.correct === c.total).length}/{conceptStats.length}</b>
                  <span>concepts mastered</span>
                </div>
              </div>
            </div>

            <div className={`qz-badge-card ${earned ? 'earned' : 'locked'}`}>
              <div className="qbc-medal">
                {earned ? <Award size={26} /> : <Target size={24} />}
              </div>
              <div className="qbc-label">{earned ? 'Badge earned' : 'Badge locked'}</div>
              <div className="qbc-name">{quiz.badge}</div>
              {!earned && <div className="qbc-note">Score 80%+ to unlock</div>}
            </div>
          </div>

          <div className="qres-concepts">
            {conceptStats.map((c) => {
              const okAll = c.correct === c.total;
              return (
                <div key={c.concept} className={`qres-concept ${okAll ? 'ok' : 'miss'}`}>
                  {okAll ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                  <span className="qrc-name">{c.concept}</span>
                  <span className="qrc-score">
                    {c.correct}/{c.total}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="qres-actions">
            <button type="button" className="btn-primary" onClick={start}>
              <RotateCcw size={15} /> Retake quiz
            </button>
            <button type="button" className="btn-ghost" onClick={() => setReviewOpen((v) => !v)} aria-expanded={reviewOpen}>
              <ListChecks size={15} /> {reviewOpen ? 'Hide review' : 'Review all answers'}
            </button>
            <span className="qres-saved">
              Personal best: {Math.max(record?.bestScore ?? 0, score)}/{total}
            </span>
          </div>

          {reviewOpen && (
            <div className="qz-review">
              {questions.map((qq, i) => {
                const r = results[qq.id];
                const ok = !!r?.correct;
                return (
                  <div key={qq.id} className={`qz-review-item ${ok ? 'ok' : 'bad'}`}>
                    <div className="qz-review-head">
                      {ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                      <span className="qz-review-num">Q{i + 1}</span>
                      <span className="qz-review-concept">{qq.concept}</span>
                    </div>
                    <div className="qz-review-prompt">{qq.prompt}</div>
                    <div className="qz-review-line">
                      <span className="qrl-label">Your answer</span>
                      <span className={`qrl-val ${ok ? 'ok' : 'bad'}`}>{formatUserAnswer(qq, r?.value ?? null)}</span>
                    </div>
                    {!ok && (
                      <div className="qz-review-line">
                        <span className="qrl-label">Correct answer</span>
                        <span className="qrl-val ok">{formatCorrectAnswer(qq)}</span>
                      </div>
                    )}
                    <div className="qz-review-exp">{qq.explanation}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    );
  }

  /* ------------------------------------------------------------------ playing */
  const selectedIds =
    q.type === 'single'
      ? typeof value === 'string'
        ? [value]
        : []
      : Array.isArray(value)
        ? (value as string[])
        : [];
  const correctIds =
    q.type === 'single'
      ? [String(q.answer)]
      : Array.isArray(q.answer)
        ? (q.answer as string[])
        : [];
  const matchValue =
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
  const itemById: Record<string, string> = {};
  (q.items || []).forEach((it) => {
    itemById[it.id] = it.text;
  });
  const praise = PRAISE[Math.abs(q.id.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0)) % PRAISE.length];

  return (
    <section className="quiz-section" id="chapter-quiz" aria-label={`Chapter ${chapter.number} quiz`}>
      <div className="quiz-card quiz-play">
        <div className="qz-play-head">
          <div className="qz-dots" aria-hidden="true">
            {questions.map((qq, i) => {
              const r = results[qq.id];
              return (
                <span
                  key={qq.id}
                  className={`qz-dot ${r ? (r.correct ? 'ok' : 'bad') : ''} ${i === qi ? 'current' : ''}`}
                />
              );
            })}
          </div>
          <div className="qz-play-meta">
            {streak >= 2 && (
              <span className="qz-streak">
                <Flame size={13} /> {streak} in a row
              </span>
            )}
            <span className="qz-xp">+{xpEarned} XP</span>
            <span className="qz-count">
              Question {qi + 1} / {total}
            </span>
          </div>
        </div>
        <div className="qz-bar" aria-hidden="true">
          <span style={{ width: `${((qi + (submitted ? 1 : 0)) / total) * 100}%` }} />
        </div>

        <div className="qz-body">
          <div className="qz-qhead">
            <span className="qz-qtype">{TYPE_LABEL[q.type] || q.type}</span>
            <span className="qz-qconcept">
              <Target size={11} /> {q.concept}
            </span>
          </div>
          <div className="qz-prompt">{q.prompt}</div>

          {(q.type === 'single' || q.type === 'multi') && (
            <div className="qz-options" role="group" aria-label="Answer options">
              {q.options?.map((o) => {
                const selected = selectedIds.includes(o.id);
                const isAnswer = correctIds.includes(o.id);
                const cls = submitted
                  ? isAnswer
                    ? 'correct'
                    : selected
                      ? 'wrong'
                      : 'dim'
                  : selected
                    ? 'selected'
                    : '';
                return (
                  <button
                    key={o.id}
                    type="button"
                    className={`qz-opt ${cls}`}
                    onClick={() => toggleOption(o.id)}
                    disabled={submitted}
                    aria-pressed={selected}
                  >
                    <span className={`qz-mark ${q.type === 'multi' ? 'box' : 'circle'}`}>
                      {selected && (q.type === 'multi' ? <Check size={13} strokeWidth={3.2} /> : <i />)}
                    </span>
                    <span className="qz-opt-text">{o.text}</span>
                    {submitted && isAnswer && <CheckCircle2 size={18} className="qz-opt-ico ok" />}
                    {submitted && selected && !isAnswer && <XCircle size={18} className="qz-opt-ico bad" />}
                  </button>
                );
              })}
            </div>
          )}

          {q.type === 'tf' && (
            <div className="qz-tf" role="group" aria-label="True or false">
              {[true, false].map((v) => {
                const selected = value === v;
                const isAnswer = q.answer === v;
                const cls = submitted ? (isAnswer ? 'correct' : selected ? 'wrong' : 'dim') : selected ? 'selected' : '';
                return (
                  <button
                    key={String(v)}
                    type="button"
                    className={`qz-tf-btn ${cls}`}
                    onClick={() => !submitted && setValue(v)}
                    disabled={submitted}
                    aria-pressed={selected}
                  >
                    {v ? <CheckCircle2 size={19} /> : <XCircle size={19} />}
                    <span>{v ? 'True' : 'False'}</span>
                  </button>
                );
              })}
            </div>
          )}

          {q.type === 'order' && (
            <div className="qz-order">
              <div className="qz-order-tip">Tap the steps in the correct order (first at the top), or use the arrows to rearrange.</div>
              <div className="qz-order-placed">
                {placedOrder.length === 0 && (
                  <div className="qz-order-empty">Nothing placed yet — pick the first step from the list below.</div>
                )}
                {placedOrder.map((id, idx) => {
                  const state = submitted ? (correctIds[idx] === id ? 'correct' : 'wrong') : '';
                  return (
                    <div key={id} className={`qz-placed ${state}`}>
                      <span className="qz-pos">{idx + 1}</span>
                      <span className="qz-placed-text">{itemById[id] || id}</span>
                      {!submitted && (
                        <span className="qz-move">
                          <button type="button" aria-label="Move up" disabled={idx === 0} onClick={() => moveOrder(id, -1)}>
                            <ChevronUp size={14} />
                          </button>
                          <button
                            type="button"
                            aria-label="Move down"
                            disabled={idx === placedOrder.length - 1}
                            onClick={() => moveOrder(id, 1)}
                          >
                            <ChevronDown size={14} />
                          </button>
                          <button type="button" aria-label="Remove from order" onClick={() => removeOrder(id)}>
                            <X size={14} />
                          </button>
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {!submitted && (
                <div className="qz-pool">
                  {shuffledOrder
                    .filter((id) => !placedOrder.includes(id))
                    .map((id) => (
                      <button key={id} type="button" className="qz-pool-item" onClick={() => addOrder(id)}>
                        <span className="qz-plus">+</span>
                        <span>{itemById[id]}</span>
                      </button>
                    ))}
                </div>
              )}
              {submitted && !correct && (
                <div className="qz-correct-order">
                  <div className="qz-co-label">Correct order</div>
                  {correctIds.map((id, i) => (
                    <div key={id} className="qz-co-item">
                      <span className="qz-pos">{i + 1}</span>
                      <span>{itemById[id] || id}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {q.type === 'match' && (
            <div className="qz-match">
              {q.items?.map((it) => {
                const chosen = matchValue[it.id];
                const right = chosen === it.category;
                const rowState = submitted ? (right ? 'correct' : 'wrong') : '';
                return (
                  <div key={it.id} className={`qz-mrow ${rowState}`}>
                    <div className="qz-mtext">{it.text}</div>
                    <div className="qz-mcats">
                      {q.categories?.map((cat) => {
                        const picked = chosen === cat.id;
                        const isAnswer = cat.id === it.category;
                        const cls = submitted
                          ? isAnswer
                            ? 'correct'
                            : picked
                              ? 'wrong'
                              : 'dim'
                          : picked
                            ? 'picked'
                            : '';
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            className={`qz-mcat ${cls}`}
                            onClick={() => setMatch(it.id, cat.id)}
                            disabled={submitted}
                            aria-pressed={picked}
                          >
                            {picked && <Check size={12} strokeWidth={3.2} />}
                            {cat.label}
                          </button>
                        );
                      })}
                    </div>
                    {submitted && !right && (
                      <div className="qz-mfix">
                        <Check size={12} strokeWidth={3} /> Correct:{' '}
                        {q.categories?.find((c) => c.id === it.category)?.label}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {hintShown && !submitted && (
            <div className="qz-hint" role="note">
              <Lightbulb size={15} />
              <span>{q.hint}</span>
            </div>
          )}

          {!submitted && (
            <div className="qz-actions">
              <button
                type="button"
                className="btn-ghost small"
                onClick={() => setHintShown(true)}
                disabled={hintShown}
                title={hintShown ? 'Hint already shown' : `A nudge without spoiling it — a correct answer with a hint earns ${HINT_XP} XP instead of ${FULL_XP}`}
              >
                <Lightbulb size={14} /> {hintShown ? 'Hint shown' : 'Show hint'}
              </button>
              <button type="button" className="btn-primary small" onClick={submit} disabled={!canSubmit}>
                Check answer <ArrowRight size={15} />
              </button>
            </div>
          )}

          {submitted && entry && (
            <div className={`qz-feedback ${correct ? 'ok' : 'bad'}`} role="status" aria-live="polite">
              <div className="qz-fb-head">
                {correct ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                <span className="qz-fb-title">{correct ? praise : 'Not quite — here’s why'}</span>
                {correct && <span className="qz-fb-xp">+{entry.xp} XP</span>}
              </div>
              <div className="qz-fb-exp">{q.explanation}</div>
              <div className="qz-fb-foot">
                <span className="qz-fb-concept">
                  <Target size={12} /> {q.concept}
                </span>
                <button type="button" className="btn-primary small" onClick={next}>
                  {qi < total - 1 ? 'Next question' : 'See results'} <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ========================================================================== */
/* Learning dashboard                                                          */
/* ========================================================================== */

interface QuizDashboardProps {
  open: boolean;
  onClose: () => void;
  chapters: Chapter[];
  quizzes: Record<string, Quiz>;
  progress: QuizProgress;
  onOpenQuiz: (chapterId: string) => void;
}

export function QuizDashboard({ open, onClose, chapters, quizzes, progress, onOpenQuiz }: QuizDashboardProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const summary = summarizeQuizProgress(quizzes, progress);
  const lvl = summary.level;

  return (
    <div className="qz-dash-scrim" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label="Learning dashboard">
      <div className="qz-dash" onMouseDown={(e) => e.stopPropagation()}>
        <div className="qzd-head">
          <div>
            <div className="qzd-kicker">
              <Trophy size={12} /> Learning dashboard
            </div>
            <div className="qzd-title">
              Level {lvl.level} · {lvl.title}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close learning dashboard">
            <X size={17} />
          </button>
        </div>

        <div className="qzd-level">
          <div className="qzd-level-bar">
            <span style={{ width: `${Math.min(100, (lvl.into / lvl.span) * 100)}%` }} />
          </div>
          <div className="qzd-level-txt">
            <span>{lvl.xp} XP earned</span>
            <span>{Math.max(0, lvl.nextAt - lvl.xp)} XP to Level {lvl.level + 1}</span>
          </div>
        </div>

        <div className="qzd-stats">
          <div>
            <b>{summary.xp}</b>
            <span>Total XP</span>
          </div>
          <div>
            <b>
              {summary.badges}/{summary.available}
            </b>
            <span>Badges</span>
          </div>
          <div>
            <b>
              {summary.completed}/{summary.available}
            </b>
            <span>Quizzes done</span>
          </div>
          <div>
            <b>{summary.averagePct}%</b>
            <span>Avg. best score</span>
          </div>
        </div>

        <div className="qzd-list">
          {chapters.map((ch) => {
            const quiz = quizzes[ch.id];
            const rec = progress[ch.id];
            if (!quiz) {
              return (
                <div className="qzd-row muted" key={ch.id}>
                  <span className="qzd-num">{String(ch.number).padStart(2, '0')}</span>
                  <div className="qzd-row-body">
                    <div className="qzd-row-title">{ch.title}</div>
                    <div className="qzd-row-sub">Quiz coming soon</div>
                  </div>
                </div>
              );
            }
            const done = !!rec?.completed;
            const earned = !!rec?.badgeEarned;
            return (
              <div className={`qzd-row ${earned ? 'earned' : ''}`} key={ch.id}>
                <span className="qzd-num">{String(ch.number).padStart(2, '0')}</span>
                <div className="qzd-row-body">
                  <div className="qzd-row-title">
                    {ch.title}
                    {earned && (
                      <span className="qzd-badge-chip" title={`Badge earned: ${quiz.badge}`}>
                        <Award size={11} /> {quiz.badge}
                      </span>
                    )}
                  </div>
                  <div className="qzd-row-sub">
                    {done ? (
                      <>
                        Best score <b>{rec!.bestScore}/{rec!.total}</b> · {rec!.attempts} {rec!.attempts === 1 ? 'attempt' : 'attempts'} · {quiz.badge}
                      </>
                    ) : (
                      <>
                        {quiz.questions.length} questions · badge: {quiz.badge}
                      </>
                    )}
                  </div>
                  {done && rec!.missedConcepts && rec!.missedConcepts.length > 0 && (
                    <div className="qzd-row-missed">
                      {rec!.missedConcepts.map((c) => (
                        <span key={c}>{c}</span>
                      ))}
                    </div>
                  )}
                </div>
                <button type="button" className={`btn-ghost small ${earned ? '' : 'btn-mini-accent'}`} onClick={() => onOpenQuiz(ch.id)}>
                  {done ? 'Retake' : 'Take quiz'}
                </button>
              </div>
            );
          })}
        </div>

        <div className="qzd-foot">
          Every quiz is grounded in its chapter. Scores, XP and badges are saved locally in data/quiz_progress.json.
        </div>
      </div>
    </div>
  );
}
