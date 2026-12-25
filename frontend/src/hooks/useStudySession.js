import { useEffect, useRef, useState } from 'react'
import {
  fetchCards,
  fetchCourses,
  getCardsByCourse,
  getCourse,
  rateCard,
} from '../store'
import { buildStudyQueue } from '../logic/scheduling'

export function useStudySession(id, limit) {
  const [course, setCourse] = useState(null)
  const [queue, setQueue] = useState([])
  const [index, setIndex] = useState(0)
  const [done, setDone] = useState(false)
  const [studied, setStudied] = useState(0)
  const [againCount, setAgainCount] = useState(0)
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const inFlight = useRef(false)

  useEffect(() => {
    let active = true

    async function loadSession() {
      try {
        await fetchCourses()
        await fetchCards(id)
        if (!active) return

        const loadedCourse = getCourse(id)
        if (!loadedCourse) {
          setError('Course not found')
          return
        }

        const cards = buildStudyQueue(getCardsByCourse(id), limit)
        setCourse(loadedCourse)
        setQueue(cards)
        setIndex(0)
        setStudied(0)
        setAgainCount(0)
        setDone(cards.length === 0)
      } catch (err) {
        if (active) {
          console.error(err)
          setError(err?.message || 'Failed to load study session')
        }
      }
    }

    loadSession()
    return () => {
      active = false
    }
  }, [id, limit])

  async function rate(rating) {
    const card = queue[index]
    if (!course || !card || inFlight.current) return false

    inFlight.current = true
    setSubmitting(true)
    setError(null)

    try {
      const result = rateCard(course.id, card.id, rating)
      if (result && typeof result.then === 'function') {
        await result
      }

      setStudied((count) => count + 1)
      if (rating === 0) setAgainCount((count) => count + 1)

      const next = index + 1
      if (next >= queue.length) {
        setDone(true)
      } else {
        setIndex(next)
      }
      return true
    } catch (err) {
      setError(err?.message || 'Failed to save review')
      return false
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
  }

  return {
    course,
    queue,
    index,
    done,
    studied,
    againCount,
    rate,
    error,
    submitting,
  }
}
