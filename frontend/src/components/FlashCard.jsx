import { useState } from 'react'
import RatingButtons from './RatingButtons'
import { renderText } from '../utils/latex.jsx'

function AnswerForm({ value, onChange, onReveal }) {
  return (
    <div className="answer-area">
      <textarea
        className="answer-input"
        placeholder="Your answer..."
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={4}
      />
      <button type="button" className="btn-reveal" onClick={onReveal}>
        Show Answer
      </button>
    </div>
  )
}

function AnswerReveal({ userAnswer, answer }) {
  return (
    <div className="answer-reveal">
      <div className="flashcard-label">Your answer</div>
      <p className="flashcard-text user-answer-text">
        {userAnswer || <em>(no answer entered)</em>}
      </p>
      <div className="flashcard-divider" />
      <div className="flashcard-label">Correct answer</div>
      <div className="flashcard-text correct-answer-text">{renderText(answer)}</div>
    </div>
  )
}

export default function FlashCard({ card, onRate, disabled = false }) {
  const [showAnswer, setShowAnswer] = useState(false)
  const [userAnswer, setUserAnswer] = useState('')

  async function handleRate(rating) {
    try {
      const result = onRate(rating, userAnswer)
      const ok = result && typeof result.then === 'function' ? await result : result
      if (ok === false) return
      setShowAnswer(false)
      setUserAnswer('')
    } catch {
      return
    }
  }

  return (
    <div className="flashcard-shell">
      <div className="flashcard flashcard-narrow">
        <div className="flashcard-front">
          <div className="flashcard-label">Question</div>
          <div className="flashcard-text">{renderText(card.front)}</div>

          {showAnswer ? (
            <AnswerReveal userAnswer={userAnswer} answer={card.back} />
          ) : (
            <AnswerForm
              value={userAnswer}
              onChange={setUserAnswer}
              onReveal={() => setShowAnswer(true)}
            />
          )}
        </div>

        {showAnswer && <RatingButtons onRate={handleRate} disabled={disabled} />}
      </div>
    </div>
  )
}
