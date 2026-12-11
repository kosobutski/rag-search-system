import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import './App.css'

type Phase = 'idle' | 'searching' | 'answering' | 'done' | 'notFound' | 'error'
type Source = { number: number; docId: string; title: string; clause: string | null; page: number; url: string; score: number }
type AnswerResult =
  | { status: 'notFound'; bestScore: number | null; retrievalMs: number }
  | { status: 'answered'; answer: string; sources: Source[]; warnings: string[]; retrievalMs: number; generationMs: number }

const examples = [
  'Что будет, если не сдать сессию?',
  'Как взять академический отпуск?',
  'Сколько раз можно пересдать экзамен?',
  'Как восстановиться после отчисления?',
]

function renderCitations(value: string) {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of value.matchAll(/\[(\d+)\]/g)) {
    const index = match.index ?? 0
    if (index > last) parts.push(value.slice(last, index))
    parts.push(<a className="citation" href={'#source-' + match[1]} key={index}>[{match[1]}]</a>)
    last = index + match[0].length
  }
  if (last < value.length) parts.push(value.slice(last))
  return parts
}

function parseEvent(block: string): { event: string; data: unknown } {
  let event = 'message'
  let data = ''
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) event = line.slice(7)
    if (line.startsWith('data: ')) data += line.slice(6)
  }
  return { event, data: data ? JSON.parse(data) : null }
}

function App() {
  const [question, setQuestion] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [segments, setSegments] = useState<string[]>([])
  const [result, setResult] = useState<AnswerResult | null>(null)
  const [error, setError] = useState('')
  const pending = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const busyRef = useRef(false)

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const flush = () => {
    if (!pending.current) return
    const text = pending.current
    pending.current = ''
    setSegments((items) => [...items, text])
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  const appendToken = (token: string) => {
    setPhase('answering')
    pending.current += token
    if (pending.current.length >= 48 || pending.current.includes('\n')) flush()
    else if (!timer.current) timer.current = setTimeout(flush, 160)
  }

  const ask = async (value: string) => {
    const nextQuestion = value.trim()
    if (!nextQuestion || busyRef.current) return
    busyRef.current = true
    setQuestion(nextQuestion)
    setResult(null)
    setSegments([])
    setError('')
    setPhase('searching')
    pending.current = ''
    if (timer.current) clearTimeout(timer.current)
    timer.current = null

    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: nextQuestion }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string }
        throw new Error(body.error ?? 'Ошибка сервера (' + response.status + ')')
      }
      if (!response.body) throw new Error('Сервер не вернул поток ответа')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let complete = false
      const handleBlock = (block: string) => {
        if (!block.trim()) return
        const { event, data } = parseEvent(block)
        if (event === 'token' && typeof data === 'string') appendToken(data)
        else if (event === 'done') {
          flush()
          const answer = data as AnswerResult
          setResult(answer)
          setPhase(answer.status === 'notFound' ? 'notFound' : 'done')
          complete = true
        } else if (event === 'error') {
          throw new Error((data as { message?: string })?.message ?? 'Не удалось получить ответ')
        }
      }
      while (true) {
        const { value: bytes, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(bytes, { stream: true }).replace(/\r\n/g, '\n')
        const blocks = buffer.split('\n\n')
        buffer = blocks.pop() ?? ''
        blocks.forEach(handleBlock)
      }
      buffer += decoder.decode()
      if (buffer.trim()) handleBlock(buffer)
      if (!complete) throw new Error('Соединение прервалось до завершения ответа')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось получить ответ')
      setPhase('error')
    } finally {
      busyRef.current = false
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void ask(question) }
  const handleKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }
  const loading = phase === 'searching' || phase === 'answering'

  return <main className="page">
    <header className="page-header">
      <h1>Справочная система ГУАП</h1>
      <p>Задайте вопрос по документам университета и получите ответ со ссылками на источники.</p>
    </header>

    <form className="ask-form" onSubmit={submit}>
      <label className="sr-only" htmlFor="question">Вопрос по документам ГУАП</label>
      <textarea id="question" value={question} onChange={(event) => setQuestion(event.target.value)} onKeyDown={handleKey} placeholder="Например: что будет, если не сдать сессию?" maxLength={1000} rows={3} disabled={loading} />
      <div className="form-footer">
        <span><kbd>Enter</kbd> — спросить · <kbd>Shift + Enter</kbd> — новая строка</span>
        <button type="submit" disabled={!question.trim() || loading}>{loading ? 'Подождите…' : 'Спросить'} <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6" /></svg></button>
      </div>
    </form>

    <section className="examples" aria-labelledby="examples-title">
      <h2 id="examples-title">Попробуйте спросить</h2>
      <div className="example-list">{examples.map((item) => <button type="button" className="example" key={item} disabled={loading} onClick={() => void ask(item)}>{item}</button>)}</div>
    </section>

    <section className="result" aria-label="Ответ" aria-live="polite" aria-busy={loading}>
      {phase === 'idle' && <p className="result-placeholder">Здесь появится ответ.</p>}
      {phase === 'searching' && <div className="searching"><span className="search-spinner" aria-hidden="true" /><div><strong>Ищем в документах</strong><p>Подбираем подходящие фрагменты…</p></div></div>}
      {phase === 'answering' && <><p className="result-label">Формируем ответ</p><div className="streamed-answer">{segments.map((segment, index) => <span className="answer-fragment" key={index}>{segment}</span>)}{segments.length === 0 && <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>}</div></>}
      {phase === 'done' && result?.status === 'answered' && <><div className="final-answer">{result.answer.split(/\n+/).filter(Boolean).map((paragraph, index) => <p key={index} style={{ animationDelay: Math.min(index * 70, 350) + 'ms' }}>{renderCitations(paragraph)}</p>)}</div>{result.warnings.length > 0 && <div className="warnings">{result.warnings.map((warning) => <p key={warning}>{warning}</p>)}</div>}{result.sources.length > 0 && <div className="sources"><h2>Источники</h2><ol>{result.sources.map((source) => <li id={'source-' + source.number} key={source.number + '-' + source.docId}><span className="source-number">{source.number}</span><div><a href={source.url + '#page=' + source.page} target="_blank" rel="noopener noreferrer">{source.title}</a><span>{source.clause ? 'Пункт ' + source.clause + ' · ' : ''}Страница {source.page}</span></div></li>)}</ol></div>}</>}
      {phase === 'notFound' && <p className="result-message">В загруженных документах ответ не найден. Попробуйте уточнить вопрос.</p>}
      {phase === 'error' && <p className="result-message error-message">Не удалось получить ответ: {error}</p>}
    </section>
  </main>
}

export default App
